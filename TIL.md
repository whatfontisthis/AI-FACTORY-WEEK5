# TIL (Today I Learned)

## Table of Contents

1. [Supabase OAuth + Hash Routing Race Condition](#1-supabase-oauth--hash-routing-race-condition)
2. [Supabase "OAuth Server" Page Is Not for Google Login](#2-supabase-oauth-server-page-is-not-for-google-login)
3. [Supabase CDN Variable Shadowing](#3-supabase-cdn-variable-shadowing)
4. [Express 5 Catch-All Route](#4-express-5-catch-all-route)
5. [Supabase `auth.getUser(token)` - AuthSessionMissingError](#5-supabase-authgetuserjwt---authsessionmissingerror)
6. [Supabase Realtime - Variable Alias Mismatch](#6-supabase-realtime---variable-alias-mismatch)
7. [Supabase Realtime - WebSocket CLOSED](#7-supabase-realtime---websocket-closed)
8. [Supabase Realtime Setup Location](#8-supabase-realtime-setup-location)
9. [Drizzle Kit Deletes Other Tables](#9-drizzle-kit-deletes-other-tables)
10. [React 18 Rendering API](#10-react-18-rendering-api)
11. [Kakao OAuth - Redirect URI Mismatch (400 Bad Request)](#11-kakao-oauth---redirect-uri-mismatch-400-bad-request)
12. [Kakao Client Secret Is NOT the Admin Key](#12-kakao-client-secret-is-not-the-admin-key)
13. [Drizzle Schema Columns Not in DB → 500 Auth Error](#13-drizzle-schema-columns-not-in-db--500-auth-error)
14. [Unread Badge Not Updating in Realtime](#14-unread-badge-not-updating-in-realtime)
15. [Supabase Presence - Users Always Show Offline](#15-supabase-presence---users-always-show-offline)

---

## 1. Supabase OAuth + Hash Routing Race Condition

### Symptom
- Clicking "Continue with Google" completes the Google OAuth flow, but then redirects back to the login page instead of the dashboard
- The user is never logged in despite Google authentication succeeding

### Cause
- The app uses hash-based routing (`#/login`, `#/dashboard`) with Supabase `signInWithOAuth`
- After OAuth callback, Supabase redirects to the app's root URL
- `session` starts as `undefined` (still initializing), which is falsy
- The router checks `if (!session)` and immediately redirects to `#/login` before Supabase can parse the OAuth tokens from the URL
- The tokens get destroyed → no session is ever established

### Solve
- Add `if (session === undefined) return <Spinner />` **before** any routing logic
- Distinguish three states: `undefined` = still loading, `null` = confirmed no session, `object` = logged in
- This gives Supabase time to process the OAuth callback and establish the session

---

## 2. Supabase "OAuth Server" Page Is Not for Google Login

### Symptom
- Confused about where to enable Google OAuth in Supabase
- Found the "OAuth Server" settings page and enabled it

### Cause
- The "OAuth Server" page makes Supabase act as an identity provider for third-party apps — it's unrelated to Google login

### Solve
- Go to **Authentication → Providers → Google** (not OAuth Server)
- Enable Google and paste Client ID + Client Secret from Google Cloud Console
- Set up **Auth → URL Configuration**: Site URL = production URL, add redirect URLs for localhost and production
- In **Google Cloud Console**: create OAuth credentials, add authorized JS origins + Supabase callback (`/auth/v1/callback`) as redirect URI

---

## 3. Supabase CDN Variable Shadowing

### Symptom
- `Supabase library not loaded from CDN` / `window.supabase: null`

### Cause
- Declaring `let supabase = null;` at global scope in a `<script>` tag shadows the CDN's `window.supabase` object
- The CDN script (`@supabase/supabase-js@2`) assigns to `window.supabase`, but a local `let supabase` declaration takes priority

### Solve
- Rename the variable: `let supabaseClient = null;`
- Update all references throughout the codebase

---

## 4. Express 5 Catch-All Route

### Symptom
- `PathError: Missing parameter name at index`

### Cause
- Express 5 no longer supports `app.get("*", handler)` as a catch-all route

### Solve
- Use `app.use()` middleware pattern:
```javascript
app.use((req, res, next) => {
  if (!req.path.startsWith("/api") && req.method === "GET") {
    res.sendFile(path.join(__dirname, "index.html"));
  } else if (req.path.startsWith("/api")) {
    res.status(404).json({ error: "Not found" });
  } else {
    next();
  }
});
```

---

## 5. Supabase `auth.getUser(jwt)` - AuthSessionMissingError

### Symptom
- `AuthSessionMissingError: Auth session missing!` on the server when calling `supabase.auth.getUser(token)`

### Cause
- The Supabase JS SDK's `auth.getUser(token)` does NOT work by passing the JWT as a parameter — neither with the service key nor the anon key

### Solve
- Create a **per-request Supabase client** with the user's JWT in the Authorization header:
```javascript
const userSupabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY,
  {
    global: {
      headers: { Authorization: `Bearer ${token}` }
    }
  }
);
const { data, error } = await userSupabase.auth.getUser(); // no argument!
```
- Use `SUPABASE_ANON_KEY` (not service key), set JWT via headers, call `getUser()` with no arguments

---

## 6. Supabase Realtime - Variable Alias Mismatch

### Symptom
- `Uncaught TypeError: supabase.channel is not a function`

### Cause
- Destructuring with alias: `const { supabase: supabaseClient } = useAuth();`
- But code later references `supabase.channel(...)` instead of `supabaseClient.channel(...)`

### Solve
- Use the aliased variable name consistently. Search for all bare `supabase.` references and replace with `supabaseClient.`

---

## 7. Supabase Realtime - WebSocket CLOSED

### Symptom
- `Realtime subscription status: CLOSED`
- `WebSocket is closed before the connection is established`

### Cause
1. Two `useEffect` hooks both cleaning up the same channel ref → premature WebSocket closure
2. React re-renders destroy the channel before WebSocket can connect
3. Realtime sends raw DB column names (snake_case): `payload.new.user_id` not `payload.new.userId`

### Solve
- Only manage channel in ONE useEffect
- Add delay to avoid race with React re-renders
- Use unique channel names: `chat-${conversationId}-${Date.now()}`
- Use snake_case for Realtime payload fields
- Add polling fallback (3s interval) for reliability:
```javascript
useEffect(() => {
  const interval = setInterval(() => loadMessages(true), 3000);
  return () => clearInterval(interval);
}, [conversationId]);
```

---

## 8. Supabase Realtime Setup Location

### Symptom
- Can't find where to enable Realtime in Supabase dashboard

### Cause
- "Database > Replication" is for external data warehouses (BigQuery, Iceberg) — NOT for Realtime

### Solve
- Go to **Database > Tables > click table > Enable Realtime** toggle
- Enable for tables that need real-time updates (e.g. messages, conversations, users)

---

## 9. Drizzle Kit Deletes Other Tables

### Symptom
- Running `npm run db:push` warns it will DELETE tables not in your schema

### Cause
- Drizzle Kit syncs the entire database to match your schema — any table NOT in your schema gets marked for deletion

### Solve
- Create a manual SQL file with `CREATE TABLE IF NOT EXISTS` statements
- Run it in Supabase SQL Editor — safely adds new tables without touching existing ones

---

## 10. React 18 Rendering API

### Symptom
- `ReactDOM.render is no longer supported in React 18`

### Solve
```javascript
// React 18
const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
```

---

## 11. Kakao OAuth - Redirect URI Mismatch (400 Bad Request)

### Symptom
- Clicking the Kakao login button results in `GET https://kauth.kakao.com/oauth/authorize?...redirect_uri=...localhost:4000... 400 (Bad Request)`
- The app is deployed on Vercel but the redirect URI still points to localhost

### Cause
- The `KAKAO_REDIRECT_URI` environment variable on Vercel was not set, so it fell back to the local `.env` value (`http://localhost:4000/api/auth/kakao/callback`)
- Kakao's authorize endpoint rejects requests where the redirect URI doesn't match what's registered in the Kakao Developers Console

### Solve
1. **Kakao Developers Console**: Register BOTH redirect URIs under 카카오 로그인 > Redirect URI:
   - `http://localhost:4000/api/auth/kakao/callback` (local dev)
   - `https://your-app.vercel.app/api/auth/kakao/callback` (production)
2. **Vercel env vars**: Set `KAKAO_REDIRECT_URI=https://your-app.vercel.app/api/auth/kakao/callback` for production
3. **Redeploy** after adding env vars — Vercel doesn't pick up new env vars until the next deployment

---

## 12. Kakao Client Secret Is NOT the Admin Key

### Symptom
- Confusion about which key from Kakao Developers Console is the "Client Secret"

### Cause
- Kakao provides 4 keys in the App Keys page: Native App Key, REST API Key, JavaScript Key, **Admin Key**
- The **Client Secret** is a completely separate value, not shown on the App Keys page

### Solve
- The Client Secret is generated under **제품 설정 > 카카오 로그인 > 보안 > Client Secret > 코드 생성**
- It's **optional** — only needed if you set 활성화 상태 to "사용함" (if not activated, leave `KAKAO_CLIENT_SECRET` empty)
- The Admin Key is for server-to-server admin API calls — never use it as a client secret

---

## 13. Drizzle Schema Columns Not in DB → 500 Auth Error

### Symptom
- All API calls return `500 Internal Server Error` with `"Auth verification failed"`
- Login itself succeeds (JWT is stored), but every subsequent request fails

### Cause
- New columns were added to the Drizzle ORM schema (`password_hash`, `kakao_id`, `auth_provider`) but didn't exist in the actual PostgreSQL table
- Drizzle's `db.select().from(table)` generates SQL that selects ALL columns defined in the schema: `SELECT "id", "email", ..., "password_hash", "kakao_id", "auth_provider" FROM "sweetpotato_users"`
- PostgreSQL throws `column "password_hash" does not exist` → caught by the auth middleware's generic catch block → returns 500
- The error message was generic ("Auth verification failed") which made debugging harder

### Solve
1. **Ensure all schema columns exist in DB** via startup migration:
```javascript
(async () => {
  await pool.query(`
    ALTER TABLE sweetpotato_users
    ADD COLUMN IF NOT EXISTS password_hash TEXT;
    ALTER TABLE sweetpotato_users
    ADD COLUMN IF NOT EXISTS kakao_id TEXT;
    ALTER TABLE sweetpotato_users
    ADD COLUMN IF NOT EXISTS auth_provider TEXT DEFAULT 'google';
  `);
})();
```
2. **Add detailed error messages** in catch blocks — always include `err.message` in 500 responses during development:
```javascript
catch (err) {
  return res.status(500).json({ error: "Auth verification failed", details: err.message });
}
```
3. **Lesson**: When adding columns to a Drizzle schema, always add a corresponding `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` migration — the schema and DB must stay in sync

---

## 14. Unread Badge Not Updating in Realtime

### Symptom
- The unread message count badge on the "채팅" tab doesn't update when a new message arrives
- Requires manual page refresh to see updated counts

### Cause
- The `ChatProvider` only subscribed to Supabase Realtime **Presence** (for online/offline status), not to the `sweetpotato_messages` table
- No mechanism triggered `refreshConversations()` when a new message was inserted by another user
- The conversation list (and unread counts) only loaded on mount or manual refresh

### Solve
- Add a Supabase Realtime subscription in `ChatProvider` that listens for INSERT events on `sweetpotato_messages`:
```javascript
useEffect(() => {
  if (!user || !supabaseClient) return;
  const msgChannel = supabaseClient
    .channel('global-messages')
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'sweetpotato_messages',
    }, (payload) => {
      if (payload.new.user_id !== user.id) {
        refreshConversations();
      }
    })
    .subscribe();
  return () => supabaseClient.removeChannel(msgChannel);
}, [user, supabaseClient, refreshConversations]);
```
- **Prerequisite**: Enable Realtime for the `sweetpotato_messages` table in Supabase Dashboard (Database > Tables > sweetpotato_messages > Enable Realtime)

---

## 15. Supabase Presence - Users Always Show Offline (from previous session)

### Symptom
- Both users have the chat app open and are actively messaging, but the header shows "오프라인" (offline) for the other user
- No green dot appears on any user's avatar

### Cause
- Online status was tracked **only** via Supabase Realtime Presence (WebSocket `channel.track()`)
- The WebSocket connection is CLOSED (see #7), so the Presence channel never works
- The `onlineUsers` Set stays empty → everyone shows as offline
- Meanwhile, the server correctly stores `isOnline: true` in the DB via `/api/presence/online`, but the frontend ignores it

### Solve
1. **Use DB `isOnline` as fallback**: Check both WebSocket Presence Set AND the DB field
```javascript
const isOtherOnline = otherUser && (onlineUsers.has(otherUser.id) || otherUser.isOnline);
```
2. **Add heartbeat**: Call `/api/presence/online` every 30 seconds to keep DB status fresh
3. **Periodically refresh conversation details** (every 15s) to get updated `isOnline` from DB
4. **Server-side stale detection**: Auto-mark users offline if `lastSeen` > 90 seconds
```javascript
async function cleanStaleOnline() {
  const staleThreshold = new Date(Date.now() - 90 * 1000);
  await db.update(users).set({ isOnline: false })
    .where(and(eq(users.isOnline, true), sql`last_seen < ${staleThreshold}`));
}
```
