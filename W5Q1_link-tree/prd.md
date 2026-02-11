## Product Requirements Document (PRD): LinkClone

### TL;DR

A mobile-first Linktree clone built as a **React SPA** (Vite/Next.js) with a **Node.js/Prisma** backend, using **Supabase** for PostgreSQL and Auth, and **Vercel** for deployment. The goal is to allow users to create a single-page bio for social media links.

---

### 1. Project Overview

* **Objective:** To provide a centralized hub for users to share multiple links through one URL.
* **Target Audience:** small business owners.
* **Tech Stack:**
* **Frontend:** React (Vite) with Tailwind CSS.
* **Backend:** Node.js (Express)
* **ORM:** drizzle
* **Database/Auth:** Supabase (PostgreSQL + Auth).
* **Hosting:** Vercel.



---

### 2. User Personas

1. **The Creator (Admin):** Sets up the profile, adds links, and views performance.
2. **The Viewer (Public):** Visits the `/[username]` page to click on links.

---

### 3. Functional Requirements

#### **3.1 Authentication (Supabase)**

* **Email/Password:** Standard signup/login flow.
* **OAuth (Gmail):** Quick "Continue with Google" integration.
* **Session Management:** Persistent login using Supabase JWTs.

#### **3.2 Admin Dashboard (Private)**

* **Link Editor:**
* **Add Link:** Input for Title and URL.
* **Toggle:** Active/Inactive switch.
* **Reorder:** Drag-and-drop functionality to change link priority.
* **Delete:** Remove links permanently.


* **Appearance Customization:**
* Profile Picture upload (stored in Supabase Storage).
* Display Name and Bio text fields.
* Theme selection (Preset colors or custom Hex codes).



#### **3.3 Public Profile (Public)**

* **Dynamic Route:** `app.com/:username`.
* **SEO:** Metadata (Title/Description) optimized for social sharing.
* **Mobile-First Design:** Optimized for Instagram/TikTok browsers.

#### **3.4 Analytics**

* **Click Tracking:** Backend logs a record every time a link is clicked.
* **Dashboard View:** Display total clicks per link and total profile visits.

---

### 4. Technical Architecture

#### **4.1 Data Schema (Drizzle)**
- use table prefix "linktree_"
- DATABASE_URL=<see .env>
- SUPABASE_URL=<see .env>
- SUPABASE_SERVICE_KEY=<see .env>
- PORT=4000


```drizzle
model User {
  id        String   @id @default(uuid())
  email     String   @unique
  username  String   @unique
  bio       String?
  image     String?
  theme     String   @default("default")
  links     Link[]
  createdAt DateTime @default(now())
}

model Link {
  id        String   @id @default(uuid())
  title     String
  url       String
  active    Boolean  @default(true)
  order     Int
  userId    String
  user      User     @relation(fields: [userId], references: [id])
  clicks    Int      @default(0)
}

```

#### **4.2 Deployment Flow**

* **Supabase:** Host the Postgres DB and handle Google/Email Auth.
* **Vercel:** Connect GitHub repo for CI/CD.
* **Environment Variables:** Store `DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_ANON_KEY` in Vercel settings.


---

### 5. UI/UX Requirements

* **Responsive Design:** Must work perfectly on mobile devices.
* **Instant Feedback:** Link toggles should update the DB immediately (Optimistic UI updates).
* **Live Preview:** A "virtual phone" on the desktop dashboard that reflects changes in real-time.

---

### 6. Success Metrics

* **Retention:** Users returning to update links.
* **Performance:** Profile page load time < 1s.
* **Engagement:** Click-through rate (CTR) on active links.
