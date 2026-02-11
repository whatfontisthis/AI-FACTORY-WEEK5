# 🥔 고구마톡 (Sweet Potato Talk)

Real-time messaging app with mobile-first design, built with React SPA + Express + Supabase.

## Features

- ✅ Google OAuth authentication
- ✅ Real-time messaging (Supabase Realtime)
- ✅ Online/offline presence tracking
- ✅ Unread message badges
- ✅ Push notifications (Web Push API)
- ✅ Mobile-first responsive design
- ✅ Black/white/gray minimal UI

## Tech Stack

- **Frontend**: React 18 (CDN), Material-UI, Tailwind CSS
- **Backend**: Express.js, Drizzle ORM
- **Database**: Supabase PostgreSQL
- **Real-time**: Supabase Realtime
- **Auth**: Supabase Auth (Google OAuth)
- **Storage**: Supabase Storage (avatars)
- **Deploy**: Vercel

## Setup Instructions

### 1. Install Dependencies

```bash
npm install
```

### 2. Create .env File

Copy `.env.example` to `.env` and fill in your Supabase credentials:

```bash
cp .env.example .env
```

Get your Supabase credentials from https://supabase.com/dashboard:
- DATABASE_URL: Project Settings → Database → Connection string (URI)
- SUPABASE_URL: Project Settings → API → Project URL
- SUPABASE_SERVICE_KEY: Project Settings → API → service_role key
- SUPABASE_ANON_KEY: Project Settings → API → anon key

### 3. Generate VAPID Keys (for Push Notifications)

```bash
npm run generate-vapid
```

Copy the output and add to your `.env` file:
```
VAPID_PUBLIC_KEY=BKpq...
VAPID_PRIVATE_KEY=xyz...
```

### 4. Setup Supabase

#### 4.1 Enable Google OAuth

1. Go to Supabase Dashboard → Authentication → Providers
2. Enable Google provider
3. Add your Google OAuth credentials
4. In Google Cloud Console:
   - Create OAuth 2.0 credentials
   - Add authorized JavaScript origins: `http://localhost:4000`, `https://your-domain.vercel.app`
   - Add authorized redirect URIs: `https://xxx.supabase.co/auth/v1/callback`

#### 4.2 Create Storage Bucket

1. Go to Supabase Dashboard → Storage
2. Create new bucket: `avatars`
3. Make it public
4. Set RLS policies to allow authenticated uploads

### 5. Push Database Schema

```bash
npm run db:push
```

This creates all 5 tables:
- sweetpotato_users
- sweetpotato_conversations
- sweetpotato_conversation_members
- sweetpotato_messages
- sweetpotato_push_subscriptions

### 6. Run Locally

```bash
npm start
```

Open http://localhost:4000

### 7. Deploy to Vercel

```bash
npx vercel --prod
```

Add all environment variables to Vercel:
- DATABASE_URL
- SUPABASE_URL
- SUPABASE_SERVICE_KEY
- SUPABASE_ANON_KEY
- VAPID_PUBLIC_KEY
- VAPID_PRIVATE_KEY

## Project Structure

```
W5Q2_sweet-potato-talk/
├── server.js              # Express backend (API endpoints)
├── index.html             # React SPA (all components)
├── sw.js                  # Service worker (push notifications)
├── schema.js              # Database schema (Drizzle ORM)
├── package.json           # Dependencies
├── vercel.json            # Deployment config
├── drizzle.config.js      # Database config
├── .env                   # Environment variables (not committed)
└── README.md              # This file
```

## API Endpoints

### Public
- `GET /api/config` - Frontend config (Supabase keys)
- `GET /api/health` - Health check

### Auth & Users (Protected)
- `GET /api/me` - Current user profile
- `PUT /api/me` - Update profile
- `PUT /api/me/username` - Set username
- `GET /api/users?search=<query>` - Search users
- `POST /api/upload-avatar` - Upload avatar

### Conversations (Protected)
- `GET /api/conversations` - List conversations with metadata
- `POST /api/conversations` - Create or get 1-on-1 conversation
- `GET /api/conversations/:id` - Get conversation details

### Messages (Protected)
- `GET /api/conversations/:id/messages?limit=50&before=<id>` - Paginated messages
- `POST /api/conversations/:id/messages` - Send message
- `PUT /api/conversations/:id/read` - Mark as read

### Push Notifications (Protected)
- `POST /api/push/subscribe` - Subscribe to push
- `POST /api/push/unsubscribe` - Unsubscribe from push

### Presence (Protected)
- `POST /api/presence/online` - Mark online
- `POST /api/presence/offline` - Mark offline

## Testing Checklist

### Auth Flow
- [ ] Open app → Redirected to login
- [ ] Click Google OAuth → Authorize
- [ ] Redirected to username setup
- [ ] Enter username → Redirected to chats

### Messaging
- [ ] Search user in Users tab
- [ ] Start chat → Opens chat room
- [ ] Send message → Appears immediately (optimistic UI)
- [ ] Open same chat in another tab → See message in real-time

### Unread Tracking
- [ ] Receive message while in another chat
- [ ] See unread badge on Chats tab
- [ ] Open chat → Badge disappears

### Presence
- [ ] User online → Green dot on avatar
- [ ] User closes app → Green dot disappears
- [ ] User reopens → Green dot reappears

### Push Notifications
- [ ] Grant notification permission
- [ ] Close app
- [ ] Send message from another device
- [ ] Browser notification appears
- [ ] Click notification → Opens chat

### Mobile Responsiveness
- [ ] Test on iPhone simulator (320px width)
- [ ] All touch targets ≥44px
- [ ] Keyboard doesn't overlap input
- [ ] Bottom nav stays visible

## Database Schema

### sweetpotato_users
- id, email, username, displayName, avatarUrl
- status, isOnline, lastSeen, createdAt
- Indexes: username, email

### sweetpotato_conversations
- id, type ("direct" or "group"), name
- createdAt, updatedAt
- Index: updatedAt DESC

### sweetpotato_conversation_members
- id, conversationId, userId
- joinedAt, lastReadAt
- Indexes: (conversationId, userId), userId

### sweetpotato_messages
- id, conversationId, userId, content
- attachmentUrl, createdAt, readBy (jsonb)
- Index: (conversationId, createdAt DESC)

### sweetpotato_push_subscriptions
- id, userId, endpoint, keys (jsonb)
- createdAt
- Indexes: userId, endpoint

## Performance Optimizations

- ✅ Database indexes for fast queries
- ✅ Cursor-based pagination for messages
- ✅ Optimistic UI for instant feedback
- ✅ Real-time subscriptions only for active chat
- ✅ CDN-based React (no build step)
- ✅ Mobile-first CSS (100dvh, safe-area-inset)

## Known Issues & Solutions

### OAuth Hash Routing Race Condition
**Problem**: Session starts as `undefined`, router redirects before Supabase parses tokens.

**Solution**: Always check `if (session === undefined) return <Spinner />` before routing.

### Mobile Keyboard Pushes UI
**Problem**: iOS keyboard appears and pushes message input out of view.

**Solution**: Use `100dvh` instead of `100vh`, apply `safe-area-inset-bottom`.

### Duplicate 1-on-1 Conversations
**Problem**: Two users might create duplicate conversations simultaneously.

**Solution**: Query for existing conversation between 2 users before creating new one.

## License

ISC
