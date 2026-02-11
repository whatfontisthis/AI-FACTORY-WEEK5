# LinkClone - Project Todo

## Sub-Agent Legend

| Color | Agent | Role |
|-------|-------|------|
| 🔵 | `server-specialist` | Express server, DB schema, API endpoints, auth middleware |
| 🟢 | `react-single-file-dev` | Frontend SPA (index.html with CDN React + Tailwind) |
| 🟠 | `supabase-storage-uploader` | Profile picture upload via Supabase Storage |
| 🟣 | `vercel-deploy-optimizer` | Vercel deployment & configuration |

---

## Build Order

### 1. 🔵 Server + DB Foundation
- [ ] Initialize Express server in `server.js`
- [ ] Install & configure Drizzle ORM with Supabase PostgreSQL
- [ ] Define schema: `linktree_users` table (id, email, username, displayName, bio, image, theme, visits, createdAt)
- [ ] Define schema: `linktree_links` table (id, title, url, active, order, userId, clicks)
- [ ] **IMPORTANT:** All table names MUST use `linktree_` prefix (shared Supabase DB)
- [ ] Run DB push / migration
- [ ] Serve static files (`index.html`)

### 2. 🔵 Auth Middleware
- [ ] Add Supabase JWT validation middleware
- [ ] Protect admin API routes with middleware
- [ ] User sync: on first auth, find or create user in `linktree_users`
- [ ] Username setup flow: after Google OAuth, prompt for username if not set

### 3. 🔵 Backend API Endpoints
**Public:**
- [ ] `GET /api/profile/:username` — fetch public profile + active links + increment visits counter
- [ ] `POST /api/links/:id/click` — track link click

**Protected (auth required):**
- [ ] `GET /api/me` — get current user profile
- [ ] `PUT /api/me` — update displayName, bio, theme
- [ ] `PUT /api/me/username` — set username (for post-OAuth flow)
- [ ] `GET /api/links` — get all links for current user
- [ ] `POST /api/links` — create new link
- [ ] `PUT /api/links/:id` — update link (title, url, toggle active)
- [ ] `PUT /api/links/reorder` — reorder links (up/down)
- [ ] `DELETE /api/links/:id` — delete link
- [ ] `GET /api/analytics` — get click stats per link + total profile visits

### 4. 🟢 Frontend SPA
**Auth:**
- [ ] Supabase SDK setup (client-side)
- [ ] Login page (email/password)
- [ ] Signup page (email/password + username)
- [ ] Google OAuth ("Continue with Google")
- [ ] Session persistence & logout

**Public Profile (`/:username` — server-rendered route, NOT hash):**
- [ ] Server serves index.html at `/:username` with injected SEO meta tags (og:title, og:description, og:image)
- [ ] Mobile-first profile page layout
- [ ] Display avatar, displayName, bio
- [ ] Render active links with theme styling
- [ ] Click tracking (POST on link click)

**Admin Dashboard (`#/dashboard`):**
- [ ] Link editor — add, edit, toggle, delete links
- [ ] Link reorder — up/down arrow buttons
- [ ] Appearance settings — displayName, bio, theme selector
- [ ] Username setup page (shown after first Google OAuth login)
- [ ] Analytics view — total clicks per link, profile visits
- [ ] Live preview — virtual phone showing real-time changes

**Design:**
- [ ] Tailwind CSS mobile-first responsive
- [ ] Theme system (preset colors + custom hex)
- [ ] Optimistic UI updates on toggle/reorder

### 5. 🟠 Profile Picture Upload
- [ ] Create Supabase Storage bucket for avatars
- [ ] Add multer file parsing to server.js
- [ ] Upload endpoint → Supabase Storage REST API
- [ ] Update `linktree_users.image` with public URL
- [ ] Frontend upload UI with preview in dashboard

### 6. 🟣 Deploy to Vercel
- [ ] Configure `vercel.json` (rewrites, build settings)
- [ ] Set environment variables (DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY)
- [ ] Production deploy via `vercel --prod`
- [ ] Verify all routes work in production

---

## Architecture Summary

```
4_link-tree/
├── server.js        ← 🔵 Express + Drizzle + API
├── index.html       ← 🟢 CDN React + Tailwind SPA
├── .env             ← Credentials (gitignored)
├── package.json
├── drizzle.config.js
├── prd.md
├── todo.md
└── vercel.json      ← 🟣 Deployment config
```

## Configuration & Credentials

```env
DATABASE_URL=<see .env>
SUPABASE_URL=<see .env>
SUPABASE_SERVICE_KEY=<see .env>
SUPABASE_ANON_KEY=<see .env>
PORT=4000
```

**Table prefix:** `linktree_`

**Drizzle Schema (all tables MUST use `linktree_` prefix — shared DB):**
```
linktree_users: id (uuid PK), email (unique), username (unique), displayName, bio, image, theme (default: "default"), visits (default: 0), createdAt
linktree_links: id (uuid PK), title, url, active (default: true), order (int), userId (FK → linktree_users.id), clicks (default: 0)
```

## Decisions
- **Auth**: Supabase Auth (frontend SDK) + JWT validation middleware (server)
- **ORM**: Drizzle with `linktree_` table prefix
- **Reorder**: Up/down buttons (v1, drag-and-drop later)
- **Pattern**: Single-file (server.js + index.html)
