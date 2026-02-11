-- Create sweetpotato_* tables for 고구마톡
-- Safe to run - only creates new tables, doesn't touch existing ones

-- 1. Users table
CREATE TABLE IF NOT EXISTS sweetpotato_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE,
  display_name TEXT,
  avatar_url TEXT,
  status TEXT DEFAULT 'Hey there! I''m using 고구마톡' NOT NULL,
  is_online BOOLEAN DEFAULT false NOT NULL,
  last_seen TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS sweetpotato_users_username_idx ON sweetpotato_users(username);
CREATE INDEX IF NOT EXISTS sweetpotato_users_email_idx ON sweetpotato_users(email);

-- 2. Conversations table
CREATE TABLE IF NOT EXISTS sweetpotato_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT DEFAULT 'direct' NOT NULL,
  name TEXT,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMP DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS sweetpotato_conversations_updated_at_idx ON sweetpotato_conversations(updated_at DESC);

-- 3. Conversation members table
CREATE TABLE IF NOT EXISTS sweetpotato_conversation_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES sweetpotato_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES sweetpotato_users(id) ON DELETE CASCADE,
  joined_at TIMESTAMP DEFAULT NOW() NOT NULL,
  last_read_at TIMESTAMP DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS sweetpotato_conv_members_conv_user_idx ON sweetpotato_conversation_members(conversation_id, user_id);
CREATE INDEX IF NOT EXISTS sweetpotato_conv_members_user_idx ON sweetpotato_conversation_members(user_id);

-- 4. Messages table
CREATE TABLE IF NOT EXISTS sweetpotato_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES sweetpotato_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES sweetpotato_users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  attachment_url TEXT,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL,
  read_by JSONB DEFAULT '[]' NOT NULL
);

CREATE INDEX IF NOT EXISTS sweetpotato_messages_conv_created_idx ON sweetpotato_messages(conversation_id, created_at DESC);

-- 5. Push subscriptions table
CREATE TABLE IF NOT EXISTS sweetpotato_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES sweetpotato_users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  keys JSONB NOT NULL,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS sweetpotato_push_user_idx ON sweetpotato_push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS sweetpotato_push_endpoint_idx ON sweetpotato_push_subscriptions(endpoint);

-- Verify tables were created
SELECT
  tablename,
  schemaname
FROM pg_tables
WHERE tablename LIKE 'sweetpotato_%'
ORDER BY tablename;
