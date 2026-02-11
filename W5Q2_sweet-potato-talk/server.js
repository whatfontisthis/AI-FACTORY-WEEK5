require("dotenv").config();
const express = require("express");
const path = require("path");
const { drizzle } = require("drizzle-orm/node-postgres");
const { Pool } = require("pg");
const { eq, and, or, sql, desc, lt, inArray } = require("drizzle-orm");
const { createClient } = require("@supabase/supabase-js");
const multer = require("multer");
const webpush = require("web-push");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const fs = require("fs");

// Helper: trim env vars (Vercel heredoc can add trailing newlines)
const env = (key) => (process.env[key] || "").trim();

// Kakao OAuth config
const KAKAO_REST_API_KEY = env("KAKAO_REST_API_KEY");
const KAKAO_REDIRECT_URI = env("KAKAO_REDIRECT_URI");
const KAKAO_CLIENT_SECRET = env("KAKAO_CLIENT_SECRET");
const JWT_SECRET = env("JWT_SECRET") || "change-me-to-a-random-secret";

const {
  sweetpotatoUsers,
  sweetpotatoConversations,
  sweetpotatoConversationMembers,
  sweetpotatoMessages,
  sweetpotatoPushSubscriptions,
} = require("./schema");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const app = express();
const PORT = process.env.PORT || 4000;

// PostgreSQL connection pool
const pool = new Pool({ connectionString: env("DATABASE_URL") });

// Drizzle ORM instance
const db = drizzle(pool, {
  schema: {
    sweetpotatoUsers,
    sweetpotatoConversations,
    sweetpotatoConversationMembers,
    sweetpotatoMessages,
    sweetpotatoPushSubscriptions,
  },
});

// Supabase clients
// For JWT validation, use anon key (not service key!)
const supabase = createClient(
  env("SUPABASE_URL"),
  env("SUPABASE_ANON_KEY")
);

// Separate admin client for operations that need elevated permissions
const supabaseAdmin = createClient(
  env("SUPABASE_URL"),
  env("SUPABASE_SERVICE_KEY")
);

// ── Database Migration (ensure all columns exist) ────────────────
(async () => {
  try {
    await pool.query(`
      ALTER TABLE sweetpotato_users
      ADD COLUMN IF NOT EXISTS password_hash TEXT;
      ALTER TABLE sweetpotato_users
      ADD COLUMN IF NOT EXISTS kakao_id TEXT;
      ALTER TABLE sweetpotato_users
      ADD COLUMN IF NOT EXISTS auth_provider TEXT DEFAULT 'google';
    `);
    console.log("[Migration] All columns ensured");
  } catch (err) {
    console.warn("[Migration] column check:", err.message);
  }
})();

// Configure Web Push (for push notifications)
if (env("VAPID_PUBLIC_KEY") && env("VAPID_PRIVATE_KEY")) {
  webpush.setVapidDetails(
    "mailto:sweetpotato-talk@example.com",
    env("VAPID_PUBLIC_KEY"),
    env("VAPID_PRIVATE_KEY")
  );
}

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, "."), { index: false }));

// ── Auth Middleware (supports both Supabase JWT and app-level JWT) ───
async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid token" });
  }

  const token = authHeader.split(" ")[1];

  try {
    // Try app-level JWT first (Kakao login flow)
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (_) {
      // Not an app-level JWT -- fall through to Supabase
    }

    if (decoded && decoded.userId) {
      // App-level JWT: look up user by ID directly
      const [dbUser] = await db
        .select()
        .from(sweetpotatoUsers)
        .where(eq(sweetpotatoUsers.id, decoded.userId))
        .limit(1);

      if (!dbUser) {
        return res.status(401).json({ error: "User not found" });
      }

      req.user = dbUser;
      return next();
    }

    // Supabase JWT path (legacy / Google login)
    const userSupabase = createClient(
      env("SUPABASE_URL"),
      env("SUPABASE_ANON_KEY"),
      {
        global: {
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      }
    );

    const { data, error } = await userSupabase.auth.getUser();
    if (error) {
      console.error('Supabase auth error:', error);
      return res.status(401).json({ error: "Invalid or expired token", details: error.message });
    }
    if (!data.user) {
      console.error('No user data from Supabase');
      return res.status(401).json({ error: "Invalid or expired token" });
    }

    // Find or create user in sweetpotato_users (user sync)
    const supaUser = data.user;
    let [dbUser] = await db
      .select()
      .from(sweetpotatoUsers)
      .where(eq(sweetpotatoUsers.email, supaUser.email))
      .limit(1);

    if (!dbUser) {
      [dbUser] = await db
        .insert(sweetpotatoUsers)
        .values({
          email: supaUser.email,
          displayName: supaUser.user_metadata?.full_name || null,
          avatarUrl: supaUser.user_metadata?.avatar_url || null,
        })
        .returning();
    }

    req.user = dbUser;
    next();
  } catch (err) {
    console.error("Auth middleware error:", err.message, err.stack);
    return res.status(500).json({ error: "Auth verification failed", details: err.message });
  }
}

// ── Public Routes ───────────────────────────────────────────────────

// Frontend config (public keys only)
app.get("/api/config", (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL?.trim(),
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY?.trim(),
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim(),
  });
});

// Health check
app.get("/api/health", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");
    res.json({ status: "ok", time: result.rows[0].now });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// ── Kakao OAuth Endpoints ───────────────────────────────────────────

// Return Kakao client ID and redirect URI for frontend
app.get("/api/auth/kakao-client-id", (req, res) => {
  if (!KAKAO_REST_API_KEY) {
    return res.status(500).json({ error: "Kakao REST API key not configured" });
  }
  res.json({
    clientId: KAKAO_REST_API_KEY,
    redirectUri: KAKAO_REDIRECT_URI,
  });
});

// Kakao OAuth callback: code -> token -> user info -> app JWT -> redirect
app.get("/api/auth/kakao/callback", async (req, res) => {
  const { code, error: kakaoError, error_description } = req.query;

  if (kakaoError) {
    console.error("Kakao OAuth error:", kakaoError, error_description);
    return res.redirect(`/?auth_error=${encodeURIComponent(error_description || kakaoError)}`);
  }

  if (!code) {
    return res.redirect("/?auth_error=missing_code");
  }

  try {
    // 1. Exchange authorization code for access token
    const tokenParams = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: KAKAO_REST_API_KEY,
      redirect_uri: KAKAO_REDIRECT_URI,
      code,
    });
    // Include client_secret if configured (required when client secret is activated in Kakao console)
    if (KAKAO_CLIENT_SECRET) {
      tokenParams.append("client_secret", KAKAO_CLIENT_SECRET);
    }

    const tokenRes = await fetch("https://kauth.kakao.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenParams,
    });

    const tokenData = await tokenRes.json();

    if (tokenData.error) {
      console.error("Kakao token exchange error:", tokenData);
      return res.redirect(`/?auth_error=${encodeURIComponent(tokenData.error_description || tokenData.error)}`);
    }

    const accessToken = tokenData.access_token;

    // 2. Get user info from Kakao
    const userRes = await fetch("https://kapi.kakao.com/v2/user/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const userData = await userRes.json();

    if (!userData.id) {
      console.error("Kakao user info error:", userData);
      return res.redirect("/?auth_error=kakao_user_failed");
    }

    const kakaoId = String(userData.id);
    const nickname =
      userData.kakao_account?.profile?.nickname ||
      userData.properties?.nickname ||
      `user_${kakaoId}`;

    // 3. Find or create user in DB by kakao_id
    let [dbUser] = await db
      .select()
      .from(sweetpotatoUsers)
      .where(eq(sweetpotatoUsers.kakaoId, kakaoId))
      .limit(1);

    if (!dbUser) {
      // Create new user with synthetic email (kakao doesn't require email scope)
      const syntheticEmail = `kakao_${kakaoId}@kakao.local`;

      [dbUser] = await db
        .insert(sweetpotatoUsers)
        .values({
          email: syntheticEmail,
          kakaoId: kakaoId,
          authProvider: "kakao",
          displayName: nickname,
        })
        .returning();
    }

    // 4. Issue app-level JWT (7-day expiry)
    const appToken = jwt.sign(
      { userId: dbUser.id, email: dbUser.email, kakaoId },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    // 5. Redirect to frontend with token
    const redirectUrl = `/?token=${encodeURIComponent(appToken)}&email=${encodeURIComponent(dbUser.email)}`;
    return res.redirect(redirectUrl);
  } catch (err) {
    console.error("Kakao callback error:", err);
    return res.redirect("/?auth_error=server_error");
  }
});

// ── Email Auth Endpoints ─────────────────────────────────────────────

const SALT_ROUNDS = 10;

// POST /api/auth/register — email + password signup
app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password, displayName } = req.body;

    // Validate required fields
    if (!email || !password) {
      return res.status(400).json({ error: "이메일과 비밀번호를 입력해주세요." });
    }

    // Validate password length
    if (password.length < 6) {
      return res.status(400).json({ error: "비밀번호는 6자 이상이어야 합니다." });
    }

    // Validate email format (basic check)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: "올바른 이메일 형식이 아닙니다." });
    }

    // Check if email already exists
    const [existingUser] = await db
      .select()
      .from(sweetpotatoUsers)
      .where(eq(sweetpotatoUsers.email, email))
      .limit(1);

    if (existingUser) {
      return res.status(409).json({ error: "이미 사용 중인 이메일입니다." });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    // Create user
    const [newUser] = await db
      .insert(sweetpotatoUsers)
      .values({
        email,
        passwordHash,
        displayName: displayName || null,
        authProvider: "email",
      })
      .returning();

    // Issue JWT (same format as Kakao login)
    const token = jwt.sign(
      { userId: newUser.id, email: newUser.email },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    // Return user without passwordHash
    const { passwordHash: _, ...safeUser } = newUser;
    res.status(201).json({
      message: "회원가입 성공",
      token,
      user: safeUser,
    });
  } catch (err) {
    console.error("Register error:", err);
    res.status(500).json({ error: "회원가입 처리 중 오류가 발생했습니다." });
  }
});

// POST /api/auth/login — email + password login
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate required fields
    if (!email || !password) {
      return res.status(400).json({ error: "이메일과 비밀번호를 입력해주세요." });
    }

    // Find user by email
    const [user] = await db
      .select()
      .from(sweetpotatoUsers)
      .where(eq(sweetpotatoUsers.email, email))
      .limit(1);

    // Anti-enumeration: same error for "not found" and "wrong password"
    if (!user || !user.passwordHash) {
      return res.status(401).json({ error: "이메일 또는 비밀번호가 올바르지 않습니다." });
    }

    // Verify password
    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: "이메일 또는 비밀번호가 올바르지 않습니다." });
    }

    // Issue JWT
    const token = jwt.sign(
      { userId: user.id, email: user.email },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    // Return user without passwordHash
    const { passwordHash: _, ...safeUser } = user;
    res.json({
      message: "로그인 성공",
      token,
      user: safeUser,
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "로그인 처리 중 오류가 발생했습니다." });
  }
});

// ── Protected Routes (Auth & Users) ─────────────────────────────────

// Get current user profile
app.get("/api/me", authMiddleware, async (req, res) => {
  try {
    res.json(req.user);
  } catch (err) {
    res.status(500).json({ error: "Failed to load user profile" });
  }
});

// Update user profile
app.put("/api/me", authMiddleware, async (req, res) => {
  try {
    const { displayName, status, avatarUrl } = req.body;

    const updateData = {};
    if (displayName !== undefined) updateData.displayName = displayName;
    if (status !== undefined) updateData.status = status;
    if (avatarUrl !== undefined) updateData.avatarUrl = avatarUrl;

    const [updatedUser] = await db
      .update(sweetpotatoUsers)
      .set(updateData)
      .where(eq(sweetpotatoUsers.id, req.user.id))
      .returning();

    res.json(updatedUser);
  } catch (err) {
    console.error("Update profile error:", err);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

// Set username (onboarding, one-time)
app.put("/api/me/username", authMiddleware, async (req, res) => {
  try {
    const { username } = req.body;

    if (!username || username.length < 3) {
      return res.status(400).json({ error: "Username must be at least 3 characters" });
    }

    // Check if username is already taken
    const [existing] = await db
      .select()
      .from(sweetpotatoUsers)
      .where(eq(sweetpotatoUsers.username, username))
      .limit(1);

    if (existing) {
      return res.status(409).json({ error: "Username already taken" });
    }

    const [updatedUser] = await db
      .update(sweetpotatoUsers)
      .set({ username })
      .where(eq(sweetpotatoUsers.id, req.user.id))
      .returning();

    res.json(updatedUser);
  } catch (err) {
    console.error("Set username error:", err);
    res.status(500).json({ error: "Failed to set username" });
  }
});

// Search users
app.get("/api/users", authMiddleware, async (req, res) => {
  try {
    await cleanStaleOnline();
    const { search } = req.query;

    let users;
    if (search) {
      // Search by username or displayName
      users = await db
        .select({
          id: sweetpotatoUsers.id,
          username: sweetpotatoUsers.username,
          displayName: sweetpotatoUsers.displayName,
          avatarUrl: sweetpotatoUsers.avatarUrl,
          isOnline: sweetpotatoUsers.isOnline,
          lastSeen: sweetpotatoUsers.lastSeen,
        })
        .from(sweetpotatoUsers)
        .where(
          or(
            sql`${sweetpotatoUsers.username} ILIKE ${`%${search}%`}`,
            sql`${sweetpotatoUsers.displayName} ILIKE ${`%${search}%`}`
          )
        )
        .limit(20);
    } else {
      // Return all users (limit 20)
      users = await db
        .select({
          id: sweetpotatoUsers.id,
          username: sweetpotatoUsers.username,
          displayName: sweetpotatoUsers.displayName,
          avatarUrl: sweetpotatoUsers.avatarUrl,
          isOnline: sweetpotatoUsers.isOnline,
          lastSeen: sweetpotatoUsers.lastSeen,
        })
        .from(sweetpotatoUsers)
        .where(sql`${sweetpotatoUsers.id} != ${req.user.id}`) // Exclude self
        .limit(20);
    }

    res.json(users);
  } catch (err) {
    console.error("Search users error:", err);
    res.status(500).json({ error: "Failed to search users" });
  }
});

// Upload avatar to Supabase Storage
app.post("/api/upload-avatar", authMiddleware, upload.single("avatar"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const fileName = `${req.user.id}/avatar.jpg`;
    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(fileName, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: true,
      });

    if (uploadError) throw uploadError;

    const { data: publicUrlData } = supabase.storage
      .from("avatars")
      .getPublicUrl(fileName);

    const avatarUrl = publicUrlData.publicUrl;

    // Update user's avatarUrl in database
    await db
      .update(sweetpotatoUsers)
      .set({ avatarUrl })
      .where(eq(sweetpotatoUsers.id, req.user.id));

    res.json({ avatarUrl });
  } catch (err) {
    console.error("Upload avatar error:", err);
    res.status(500).json({ error: "Failed to upload avatar" });
  }
});

// ── Protected Routes (Conversations) ────────────────────────────────

// Get user's conversations with metadata
app.get("/api/conversations", authMiddleware, async (req, res) => {
  try {
    await cleanStaleOnline();
    // Get user's conversation IDs
    const memberRecords = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(eq(sweetpotatoConversationMembers.userId, req.user.id));

    const conversationIds = memberRecords.map((m) => m.conversationId);

    if (conversationIds.length === 0) {
      return res.json([]);
    }

    // Get conversations
    const conversations = await db
      .select()
      .from(sweetpotatoConversations)
      .where(inArray(sweetpotatoConversations.id, conversationIds))
      .orderBy(desc(sweetpotatoConversations.updatedAt));

    // For each conversation, get last message, unread count, and other user
    const result = await Promise.all(
      conversations.map(async (conv) => {
        // Get last message
        const [lastMessage] = await db
          .select()
          .from(sweetpotatoMessages)
          .where(eq(sweetpotatoMessages.conversationId, conv.id))
          .orderBy(desc(sweetpotatoMessages.createdAt))
          .limit(1);

        // Get current user's member record (for lastReadAt)
        const [myMember] = memberRecords.filter((m) => m.conversationId === conv.id);

        // Calculate unread count
        let unreadCount = 0;
        if (lastMessage && myMember) {
          const unreadMessages = await db
            .select({ count: sql`count(*)` })
            .from(sweetpotatoMessages)
            .where(
              and(
                eq(sweetpotatoMessages.conversationId, conv.id),
                sql`${sweetpotatoMessages.userId} != ${req.user.id}`,
                sql`${sweetpotatoMessages.createdAt} > ${myMember.lastReadAt}`
              )
            );
          unreadCount = parseInt(unreadMessages[0]?.count || 0);
        }

        // Get other user (for direct chats)
        let otherUser = null;
        if (conv.type === "direct") {
          const allMembers = await db
            .select()
            .from(sweetpotatoConversationMembers)
            .where(eq(sweetpotatoConversationMembers.conversationId, conv.id));

          const otherMember = allMembers.find((m) => m.userId !== req.user.id);
          if (otherMember) {
            const [user] = await db
              .select({
                id: sweetpotatoUsers.id,
                username: sweetpotatoUsers.username,
                displayName: sweetpotatoUsers.displayName,
                avatarUrl: sweetpotatoUsers.avatarUrl,
                isOnline: sweetpotatoUsers.isOnline,
                lastSeen: sweetpotatoUsers.lastSeen,
              })
              .from(sweetpotatoUsers)
              .where(eq(sweetpotatoUsers.id, otherMember.userId))
              .limit(1);
            otherUser = user;
          }
        }

        // Get last message sender info
        let lastMessageData = null;
        if (lastMessage) {
          const [sender] = await db
            .select({
              id: sweetpotatoUsers.id,
              username: sweetpotatoUsers.username,
              displayName: sweetpotatoUsers.displayName,
            })
            .from(sweetpotatoUsers)
            .where(eq(sweetpotatoUsers.id, lastMessage.userId))
            .limit(1);

          lastMessageData = {
            id: lastMessage.id,
            content: lastMessage.content,
            createdAt: lastMessage.createdAt,
            userId: lastMessage.userId,
            userName: sender?.displayName || sender?.username || "Unknown",
          };
        }

        return {
          id: conv.id,
          type: conv.type,
          name: conv.name,
          lastMessage: lastMessageData,
          unreadCount,
          otherUser,
          updatedAt: conv.updatedAt,
        };
      })
    );

    res.json(result);
  } catch (err) {
    console.error("Get conversations error:", err);
    res.status(500).json({ error: "Failed to load conversations" });
  }
});

// Create or get existing 1-on-1 conversation
app.post("/api/conversations", authMiddleware, async (req, res) => {
  try {
    const { otherUserId } = req.body;

    if (!otherUserId) {
      return res.status(400).json({ error: "otherUserId is required" });
    }

    // Check if other user exists
    const [otherUser] = await db
      .select()
      .from(sweetpotatoUsers)
      .where(eq(sweetpotatoUsers.id, otherUserId))
      .limit(1);

    if (!otherUser) {
      return res.status(404).json({ error: "User not found" });
    }

    // Find existing 1-on-1 conversation between these 2 users
    const myConversations = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(eq(sweetpotatoConversationMembers.userId, req.user.id));

    const otherConversations = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(eq(sweetpotatoConversationMembers.userId, otherUserId));

    const myConvIds = myConversations.map((m) => m.conversationId);
    const otherConvIds = otherConversations.map((m) => m.conversationId);

    // Find intersection (shared conversations)
    const sharedConvIds = myConvIds.filter((id) => otherConvIds.includes(id));

    if (sharedConvIds.length > 0) {
      // Existing conversation found
      const [existingConv] = await db
        .select()
        .from(sweetpotatoConversations)
        .where(
          and(
            inArray(sweetpotatoConversations.id, sharedConvIds),
            eq(sweetpotatoConversations.type, "direct")
          )
        )
        .limit(1);

      if (existingConv) {
        return res.json({
          id: existingConv.id,
          type: existingConv.type,
          otherUser: {
            id: otherUser.id,
            username: otherUser.username,
            displayName: otherUser.displayName,
            avatarUrl: otherUser.avatarUrl,
            isOnline: otherUser.isOnline,
            lastSeen: otherUser.lastSeen,
          },
        });
      }
    }

    // Create new conversation
    const [newConversation] = await db
      .insert(sweetpotatoConversations)
      .values({
        type: "direct",
      })
      .returning();

    // Add both users as members
    await db.insert(sweetpotatoConversationMembers).values([
      {
        conversationId: newConversation.id,
        userId: req.user.id,
      },
      {
        conversationId: newConversation.id,
        userId: otherUserId,
      },
    ]);

    res.json({
      id: newConversation.id,
      type: newConversation.type,
      otherUser: {
        id: otherUser.id,
        username: otherUser.username,
        displayName: otherUser.displayName,
        avatarUrl: otherUser.avatarUrl,
        isOnline: otherUser.isOnline,
        lastSeen: otherUser.lastSeen,
      },
    });
  } catch (err) {
    console.error("Create conversation error:", err);
    res.status(500).json({ error: "Failed to create conversation" });
  }
});

// Get conversation details
app.get("/api/conversations/:id", authMiddleware, async (req, res) => {
  try {
    await cleanStaleOnline();
    const conversationId = req.params.id;

    // Verify user is a member
    const [member] = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(
        and(
          eq(sweetpotatoConversationMembers.conversationId, conversationId),
          eq(sweetpotatoConversationMembers.userId, req.user.id)
        )
      )
      .limit(1);

    if (!member) {
      return res.status(403).json({ error: "Access denied" });
    }

    const [conversation] = await db
      .select()
      .from(sweetpotatoConversations)
      .where(eq(sweetpotatoConversations.id, conversationId))
      .limit(1);

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    // Get all members
    const members = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(eq(sweetpotatoConversationMembers.conversationId, conversationId));

    const memberUserIds = members.map((m) => m.userId);
    const users = await db
      .select({
        id: sweetpotatoUsers.id,
        username: sweetpotatoUsers.username,
        displayName: sweetpotatoUsers.displayName,
        avatarUrl: sweetpotatoUsers.avatarUrl,
        isOnline: sweetpotatoUsers.isOnline,
        lastSeen: sweetpotatoUsers.lastSeen,
      })
      .from(sweetpotatoUsers)
      .where(inArray(sweetpotatoUsers.id, memberUserIds));

    res.json({
      id: conversation.id,
      type: conversation.type,
      name: conversation.name,
      members: users,
    });
  } catch (err) {
    console.error("Get conversation error:", err);
    res.status(500).json({ error: "Failed to load conversation" });
  }
});

// ── Protected Routes (Messages) ─────────────────────────────────────

// Get messages in conversation (paginated)
app.get("/api/conversations/:id/messages", authMiddleware, async (req, res) => {
  try {
    const conversationId = req.params.id;
    const limit = parseInt(req.query.limit) || 50;
    const before = req.query.before; // Message ID cursor

    // Verify user is a member
    const [member] = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(
        and(
          eq(sweetpotatoConversationMembers.conversationId, conversationId),
          eq(sweetpotatoConversationMembers.userId, req.user.id)
        )
      )
      .limit(1);

    if (!member) {
      return res.status(403).json({ error: "Access denied" });
    }

    // Build query
    let query = db
      .select()
      .from(sweetpotatoMessages)
      .where(eq(sweetpotatoMessages.conversationId, conversationId))
      .orderBy(desc(sweetpotatoMessages.createdAt))
      .limit(limit + 1); // +1 to check if there are more

    if (before) {
      // Get cursor message's createdAt
      const [cursorMsg] = await db
        .select()
        .from(sweetpotatoMessages)
        .where(eq(sweetpotatoMessages.id, before))
        .limit(1);

      if (cursorMsg) {
        query = query.where(lt(sweetpotatoMessages.createdAt, cursorMsg.createdAt));
      }
    }

    const messages = await query;

    const hasMore = messages.length > limit;
    const resultMessages = hasMore ? messages.slice(0, limit) : messages;

    // Get sender info for each message
    const userIds = [...new Set(resultMessages.map((m) => m.userId))];
    const users = await db
      .select({
        id: sweetpotatoUsers.id,
        username: sweetpotatoUsers.username,
        displayName: sweetpotatoUsers.displayName,
        avatarUrl: sweetpotatoUsers.avatarUrl,
      })
      .from(sweetpotatoUsers)
      .where(inArray(sweetpotatoUsers.id, userIds));

    const userMap = Object.fromEntries(users.map((u) => [u.id, u]));

    const enrichedMessages = resultMessages.map((msg) => {
      const user = userMap[msg.userId];
      return {
        id: msg.id,
        conversationId: msg.conversationId,
        userId: msg.userId,
        userName: user?.displayName || user?.username || "Unknown",
        userAvatar: user?.avatarUrl,
        content: msg.content,
        attachmentUrl: msg.attachmentUrl,
        createdAt: msg.createdAt,
        readBy: msg.readBy,
      };
    });

    res.json({
      messages: enrichedMessages.reverse(), // Reverse to get chronological order
      hasMore,
    });
  } catch (err) {
    console.error("Get messages error:", err);
    res.status(500).json({ error: "Failed to load messages" });
  }
});

// Send new message
app.post("/api/conversations/:id/messages", authMiddleware, async (req, res) => {
  try {
    const conversationId = req.params.id;
    const { content } = req.body;

    if (!content || content.trim().length === 0) {
      return res.status(400).json({ error: "Message content is required" });
    }

    // Verify user is a member
    const [member] = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(
        and(
          eq(sweetpotatoConversationMembers.conversationId, conversationId),
          eq(sweetpotatoConversationMembers.userId, req.user.id)
        )
      )
      .limit(1);

    if (!member) {
      return res.status(403).json({ error: "Access denied" });
    }

    // Insert message
    const [newMessage] = await db
      .insert(sweetpotatoMessages)
      .values({
        conversationId,
        userId: req.user.id,
        content: content.trim(),
      })
      .returning();

    // Update conversation's updatedAt
    await db
      .update(sweetpotatoConversations)
      .set({ updatedAt: new Date() })
      .where(eq(sweetpotatoConversations.id, conversationId));

    // Send push notifications to ALL other members (not just offline).
    // On mobile (especially iOS), "online" status from heartbeat is unreliable --
    // the app may be backgrounded or the screen locked. Push notifications are
    // the only reliable way to alert users in these states.
    const allMembers = await db
      .select()
      .from(sweetpotatoConversationMembers)
      .where(eq(sweetpotatoConversationMembers.conversationId, conversationId));

    const otherMemberIds = allMembers
      .filter(m => m.userId !== req.user.id)
      .map(m => m.userId);

    // Generate a unique tag for this specific message so each notification
    // appears separately on iOS (using conversationId alone would collapse them)
    const uniqueTag = `msg-${newMessage.id}`;

    // CRITICAL for Vercel serverless: all push sends MUST be awaited before
    // responding. Vercel terminates the function immediately after res.json().
    const pushPromises = otherMemberIds.map(userId =>
      sendPushNotification(userId, {
        title: req.user.displayName || req.user.username || "Someone",
        body: content.length > 50 ? content.substring(0, 50) + "..." : content,
        icon: req.user.avatarUrl,
        conversationId,
        tag: uniqueTag,
      })
    );
    await Promise.all(pushPromises);

    res.json({
      id: newMessage.id,
      conversationId: newMessage.conversationId,
      userId: newMessage.userId,
      userName: req.user.displayName || req.user.username,
      userAvatar: req.user.avatarUrl,
      content: newMessage.content,
      createdAt: newMessage.createdAt,
      readBy: newMessage.readBy,
    });
  } catch (err) {
    console.error("Send message error:", err);
    res.status(500).json({ error: "Failed to send message" });
  }
});

// Mark conversation as read
app.put("/api/conversations/:id/read", authMiddleware, async (req, res) => {
  try {
    const conversationId = req.params.id;

    // Update lastReadAt for current user
    await db
      .update(sweetpotatoConversationMembers)
      .set({ lastReadAt: new Date() })
      .where(
        and(
          eq(sweetpotatoConversationMembers.conversationId, conversationId),
          eq(sweetpotatoConversationMembers.userId, req.user.id)
        )
      );

    res.json({ success: true });
  } catch (err) {
    console.error("Mark as read error:", err);
    res.status(500).json({ error: "Failed to mark as read" });
  }
});

// ── Protected Routes (Push Notifications) ───────────────────────────

// Subscribe to push notifications
app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const { subscription } = req.body;

    if (!subscription || !subscription.endpoint || !subscription.keys) {
      return res.status(400).json({ error: "Invalid subscription data" });
    }

    // Check if subscription already exists
    const [existing] = await db
      .select()
      .from(sweetpotatoPushSubscriptions)
      .where(eq(sweetpotatoPushSubscriptions.endpoint, subscription.endpoint))
      .limit(1);

    if (!existing) {
      await db.insert(sweetpotatoPushSubscriptions).values({
        userId: req.user.id,
        endpoint: subscription.endpoint,
        keys: subscription.keys,
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe error:", err);
    res.status(500).json({ error: "Failed to subscribe to push notifications" });
  }
});

// Unsubscribe from push notifications
app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const { endpoint } = req.body;

    if (!endpoint) {
      return res.status(400).json({ error: "Endpoint is required" });
    }

    await db
      .delete(sweetpotatoPushSubscriptions)
      .where(eq(sweetpotatoPushSubscriptions.endpoint, endpoint));

    res.json({ success: true });
  } catch (err) {
    console.error("Push unsubscribe error:", err);
    res.status(500).json({ error: "Failed to unsubscribe from push notifications" });
  }
});

// Push subscription status (for client-side auto-recovery)
app.get("/api/push/status", authMiddleware, async (req, res) => {
  try {
    const subscriptions = await db
      .select()
      .from(sweetpotatoPushSubscriptions)
      .where(eq(sweetpotatoPushSubscriptions.userId, req.user.id));

    res.json({
      hasSubscription: subscriptions.length > 0,
      subscriptionCount: subscriptions.length,
    });
  } catch (err) {
    console.error("Push status error:", err);
    res.status(500).json({ error: "Failed to check push status" });
  }
});

// ── Protected Routes (Presence) ─────────────────────────────────────

// Clean stale online users (no heartbeat for 90+ seconds)
async function cleanStaleOnline() {
  const staleThreshold = new Date(Date.now() - 90 * 1000);
  await db
    .update(sweetpotatoUsers)
    .set({ isOnline: false })
    .where(
      and(
        eq(sweetpotatoUsers.isOnline, true),
        sql`${sweetpotatoUsers.lastSeen} < ${staleThreshold}`
      )
    );
}

// Mark user as online
app.post("/api/presence/online", authMiddleware, async (req, res) => {
  try {
    await db
      .update(sweetpotatoUsers)
      .set({ isOnline: true, lastSeen: new Date() })
      .where(eq(sweetpotatoUsers.id, req.user.id));

    res.json({ success: true });
  } catch (err) {
    console.error("Mark online error:", err);
    res.status(500).json({ error: "Failed to mark user as online" });
  }
});

// Mark user as offline
app.post("/api/presence/offline", authMiddleware, async (req, res) => {
  try {
    await db
      .update(sweetpotatoUsers)
      .set({ isOnline: false, lastSeen: new Date() })
      .where(eq(sweetpotatoUsers.id, req.user.id));

    res.json({ success: true });
  } catch (err) {
    console.error("Mark offline error:", err);
    res.status(500).json({ error: "Failed to mark user as offline" });
  }
});

// ── Helper Functions ────────────────────────────────────────────────

async function sendPushNotification(userId, payload) {
  try {
    const subscriptions = await db
      .select()
      .from(sweetpotatoPushSubscriptions)
      .where(eq(sweetpotatoPushSubscriptions.userId, userId));

    // iOS-required push options:
    // - TTL: Time-to-live in seconds. Apple drops notifications without TTL.
    //   86400 = 24 hours. If the device is offline, Apple retries for this duration.
    // - urgency: 'high' ensures iOS delivers the push promptly instead of
    //   batching it with low-priority traffic.
    // - topic: Maps to the APNs "topic" header. Used for notification collapsing
    //   on the push service side (distinct from the notification tag on the client).
    const pushOptions = {
      TTL: 86400,
      urgency: 'high',
      topic: payload.tag || 'goguma-message',
    };

    for (const sub of subscriptions) {
      try {
        const pushSubscription = {
          endpoint: sub.endpoint,
          keys: sub.keys,
        };

        await webpush.sendNotification(
          pushSubscription,
          JSON.stringify(payload),
          pushOptions
        );
      } catch (err) {
        // 404 = endpoint not found, 410 = subscription expired (Gone)
        // Both mean the subscription is no longer valid and must be removed.
        if (err.statusCode === 404 || err.statusCode === 410) {
          console.log(`[Push] Removing stale subscription (${err.statusCode}): ${sub.endpoint.slice(0, 60)}...`);
          await db
            .delete(sweetpotatoPushSubscriptions)
            .where(eq(sweetpotatoPushSubscriptions.id, sub.id));
        } else {
          console.error(`[Push] Failed to send (status ${err.statusCode}):`, err.message);
        }
      }
    }
  } catch (err) {
    console.error("[Push] sendPushNotification error:", err);
  }
}

// ── Serve Frontend ──────────────────────────────────────────────────

// Serve index.html for all non-API routes (Express 5 compatible)
app.use((req, res, next) => {
  if (!req.path.startsWith("/api") && req.method === "GET") {
    res.sendFile(path.join(__dirname, "index.html"));
  } else if (req.path.startsWith("/api")) {
    res.status(404).json({ error: "Not found" });
  } else {
    next();
  }
});

// ── Start Server ────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`🥔 고구마톡 server running on http://localhost:${PORT}`);
});
