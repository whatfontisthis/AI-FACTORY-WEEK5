require("dotenv").config();
const express = require("express");
const path = require("path");
const { drizzle } = require("drizzle-orm/node-postgres");
const { Pool } = require("pg");
const { eq, asc, sql, and } = require("drizzle-orm");
const { createClient } = require("@supabase/supabase-js");
const multer = require("multer");
const fs = require("fs");
const { linktreeUsers, linktreeLinks } = require("./schema");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const app = express();
const PORT = process.env.PORT || 4000;

// PostgreSQL connection pool
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Drizzle ORM instance
const db = drizzle(pool, { schema: { linktreeUsers, linktreeLinks } });

// Supabase client (server-side, for JWT validation)
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, "."), { index: false }));

// ── Auth Middleware ──────────────────────────────────────────────────
async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid token" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }

    // Find or create user in linktree_users (user sync)
    const supaUser = data.user;
    let [dbUser] = await db
      .select()
      .from(linktreeUsers)
      .where(eq(linktreeUsers.email, supaUser.email))
      .limit(1);

    if (!dbUser) {
      [dbUser] = await db
        .insert(linktreeUsers)
        .values({
          email: supaUser.email,
          displayName: supaUser.user_metadata?.full_name || null,
          image: supaUser.user_metadata?.avatar_url || null,
        })
        .returning();
    }

    req.user = dbUser;
    next();
  } catch (err) {
    return res.status(500).json({ error: "Auth verification failed" });
  }
}

// ── Public Routes ───────────────────────────────────────────────────

// Frontend config (public keys only)
app.get("/api/config", (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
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

// ── Public API Routes ───────────────────────────────────────────────

// Get public profile + active links
app.get("/api/profile/:username", async (req, res) => {
  try {
    const [user] = await db
      .select()
      .from(linktreeUsers)
      .where(eq(linktreeUsers.username, req.params.username))
      .limit(1);

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Increment visits counter
    await db
      .update(linktreeUsers)
      .set({ visits: sql`${linktreeUsers.visits} + 1` })
      .where(eq(linktreeUsers.id, user.id));

    // Get active links ordered by position
    const links = await db
      .select()
      .from(linktreeLinks)
      .where(
        and(
          eq(linktreeLinks.userId, user.id),
          eq(linktreeLinks.active, true)
        )
      )
      .orderBy(asc(linktreeLinks.order));

    res.json({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      greeting: user.greeting,
      footer: user.footer,
      image: user.image,
      theme: user.theme,
      links,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to load profile" });
  }
});

// Track link click
app.post("/api/links/:id/click", async (req, res) => {
  try {
    const [link] = await db
      .update(linktreeLinks)
      .set({ clicks: sql`${linktreeLinks.clicks} + 1` })
      .where(eq(linktreeLinks.id, req.params.id))
      .returning();

    if (!link) {
      return res.status(404).json({ error: "Link not found" });
    }

    res.json({ clicks: link.clicks });
  } catch (err) {
    res.status(500).json({ error: "Failed to track click" });
  }
});

// ── Protected Routes (require auth) ────────────────────────────────

// Get current user profile
app.get("/api/me", authMiddleware, async (req, res) => {
  res.json(req.user);
});

// Upload avatar image to Supabase Storage
app.post("/api/upload-avatar", authMiddleware, upload.single("avatar"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file provided" });

    const ext = req.file.originalname.split(".").pop() || "jpg";
    const filePath = `${req.user.id}/avatar.${ext}`;

    // Upload to Supabase Storage (upsert to overwrite old avatar)
    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: true,
      });

    if (uploadError) throw uploadError;

    const { data: { publicUrl } } = supabase.storage.from("avatars").getPublicUrl(filePath);

    // Save URL to user profile
    const [updated] = await db
      .update(linktreeUsers)
      .set({ image: publicUrl })
      .where(eq(linktreeUsers.id, req.user.id))
      .returning();

    res.json({ image: updated.image });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({ error: "Failed to upload image" });
  }
});

// Update profile (displayName, bio, theme)
app.put("/api/me", authMiddleware, async (req, res) => {
  const { displayName, bio, theme, greeting, footer, image } = req.body;

  try {
    const [updated] = await db
      .update(linktreeUsers)
      .set({
        ...(displayName !== undefined && { displayName }),
        ...(bio !== undefined && { bio }),
        ...(theme !== undefined && { theme }),
        ...(greeting !== undefined && { greeting }),
        ...(footer !== undefined && { footer }),
        ...(image !== undefined && { image }),
      })
      .where(eq(linktreeUsers.id, req.user.id))
      .returning();

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to update profile" });
  }
});

// Set username (post-OAuth flow)
app.put("/api/me/username", authMiddleware, async (req, res) => {
  const { username } = req.body;

  if (!username || username.length < 3 || username.length > 30) {
    return res.status(400).json({ error: "Username must be 3-30 characters" });
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
    return res
      .status(400)
      .json({ error: "Username can only contain letters, numbers, _ and -" });
  }

  try {
    const [existing] = await db
      .select()
      .from(linktreeUsers)
      .where(eq(linktreeUsers.username, username))
      .limit(1);

    if (existing && existing.id !== req.user.id) {
      return res.status(409).json({ error: "Username already taken" });
    }

    const [updated] = await db
      .update(linktreeUsers)
      .set({ username })
      .where(eq(linktreeUsers.id, req.user.id))
      .returning();

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to set username" });
  }
});

// Get all links for current user
app.get("/api/links", authMiddleware, async (req, res) => {
  try {
    const links = await db
      .select()
      .from(linktreeLinks)
      .where(eq(linktreeLinks.userId, req.user.id))
      .orderBy(asc(linktreeLinks.order));

    res.json(links);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch links" });
  }
});

// Create new link
app.post("/api/links", authMiddleware, async (req, res) => {
  const { title, url } = req.body;

  if (!title || !url) {
    return res.status(400).json({ error: "Title and URL are required" });
  }

  try {
    // Get next order position
    const existing = await db
      .select()
      .from(linktreeLinks)
      .where(eq(linktreeLinks.userId, req.user.id));

    const nextOrder = existing.length;

    const [link] = await db
      .insert(linktreeLinks)
      .values({
        title,
        url,
        order: nextOrder,
        userId: req.user.id,
      })
      .returning();

    res.status(201).json(link);
  } catch (err) {
    res.status(500).json({ error: "Failed to create link" });
  }
});

// Reorder links (swap two adjacent links) — must be before /api/links/:id
app.put("/api/links/reorder", authMiddleware, async (req, res) => {
  const { linkId, direction } = req.body; // direction: "up" or "down"

  if (!linkId || !["up", "down"].includes(direction)) {
    return res
      .status(400)
      .json({ error: "linkId and direction (up/down) are required" });
  }

  try {
    const links = await db
      .select()
      .from(linktreeLinks)
      .where(eq(linktreeLinks.userId, req.user.id))
      .orderBy(asc(linktreeLinks.order));

    const idx = links.findIndex((l) => l.id === linkId);
    if (idx === -1) {
      return res.status(404).json({ error: "Link not found" });
    }

    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= links.length) {
      return res.status(400).json({ error: "Cannot move further" });
    }

    // Swap order values
    const current = links[idx];
    const swap = links[swapIdx];

    await db
      .update(linktreeLinks)
      .set({ order: swap.order })
      .where(eq(linktreeLinks.id, current.id));

    await db
      .update(linktreeLinks)
      .set({ order: current.order })
      .where(eq(linktreeLinks.id, swap.id));

    // Return updated list
    const updated = await db
      .select()
      .from(linktreeLinks)
      .where(eq(linktreeLinks.userId, req.user.id))
      .orderBy(asc(linktreeLinks.order));

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to reorder links" });
  }
});

// Update link (title, url, active)
app.put("/api/links/:id", authMiddleware, async (req, res) => {
  const { title, url, active } = req.body;

  try {
    // Verify ownership
    const [existing] = await db
      .select()
      .from(linktreeLinks)
      .where(
        and(
          eq(linktreeLinks.id, req.params.id),
          eq(linktreeLinks.userId, req.user.id)
        )
      )
      .limit(1);

    if (!existing) {
      return res.status(404).json({ error: "Link not found" });
    }

    const [updated] = await db
      .update(linktreeLinks)
      .set({
        ...(title !== undefined && { title }),
        ...(url !== undefined && { url }),
        ...(active !== undefined && { active }),
      })
      .where(eq(linktreeLinks.id, req.params.id))
      .returning();

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to update link" });
  }
});

// Delete link
app.delete("/api/links/:id", authMiddleware, async (req, res) => {
  try {
    const [deleted] = await db
      .delete(linktreeLinks)
      .where(
        and(
          eq(linktreeLinks.id, req.params.id),
          eq(linktreeLinks.userId, req.user.id)
        )
      )
      .returning();

    if (!deleted) {
      return res.status(404).json({ error: "Link not found" });
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete link" });
  }
});

// Analytics — click stats per link + total profile visits
app.get("/api/analytics", authMiddleware, async (req, res) => {
  try {
    const links = await db
      .select({
        id: linktreeLinks.id,
        title: linktreeLinks.title,
        url: linktreeLinks.url,
        clicks: linktreeLinks.clicks,
      })
      .from(linktreeLinks)
      .where(eq(linktreeLinks.userId, req.user.id))
      .orderBy(asc(linktreeLinks.order));

    const totalClicks = links.reduce((sum, l) => sum + l.clicks, 0);

    res.json({
      profileVisits: req.user.visits,
      totalClicks,
      links,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch analytics" });
  }
});

// ── Helper: inject Supabase config into HTML ────────────────────────
function injectConfig(html) {
  const configScript = `<script>window.__SUPABASE_CONFIG__=${JSON.stringify({
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
  })};</script>`;
  return html.replace("</head>", `${configScript}\n</head>`);
}

// ── Serve index.html ────────────────────────────────────────────────
app.get("/", (req, res) => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  res.send(injectConfig(html));
});

// Catch-all: serve index.html for /:username with SEO meta tags
app.get("/:username", async (req, res) => {
  try {
    const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");

    const [user] = await db
      .select()
      .from(linktreeUsers)
      .where(eq(linktreeUsers.username, req.params.username))
      .limit(1);

    if (!user) {
      return res.send(injectConfig(html));
    }

    const title = user.displayName || user.username;
    const description = user.bio || `${title}님의 링크를 확인하세요`;
    const image = user.image || "";

    const metaTags = `
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:type" content="profile" />
    <meta name="description" content="${description}" />`;

    const injected = html.replace("</head>", `${metaTags}\n</head>`);
    res.send(injectConfig(injected));
  } catch (err) {
    const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
    res.send(injectConfig(html));
  }
});

// Only listen when running directly (not as a Vercel serverless function)
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
