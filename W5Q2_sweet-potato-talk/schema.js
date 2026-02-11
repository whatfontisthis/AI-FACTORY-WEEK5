const { pgTable, uuid, text, boolean, timestamp, jsonb, index } = require("drizzle-orm/pg-core");

// Users table - extends Supabase Auth with chat-specific fields
const sweetpotatoUsers = pgTable("sweetpotato_users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").unique().notNull(),
  username: text("username").unique(),
  displayName: text("display_name"),
  avatarUrl: text("avatar_url"),
  status: text("status").default("Hey there! I'm using 고구마톡").notNull(),
  isOnline: boolean("is_online").default(false).notNull(),
  lastSeen: timestamp("last_seen"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  passwordHash: text("password_hash"),
  kakaoId: text("kakao_id").unique(),
  authProvider: text("auth_provider").default("google"),
}, (table) => ({
  usernameIdx: index("sweetpotato_users_username_idx").on(table.username),
  emailIdx: index("sweetpotato_users_email_idx").on(table.email),
  kakaoIdIdx: index("sweetpotato_users_kakao_id_idx").on(table.kakaoId),
}));

// Conversations table (supports 1-on-1 and future group chats)
const sweetpotatoConversations = pgTable("sweetpotato_conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  type: text("type").default("direct").notNull(), // "direct" or "group"
  name: text("name"), // For group chats (future)
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  updatedAtIdx: index("sweetpotato_conversations_updated_at_idx").on(table.updatedAt.desc()),
}));

// Conversation members (many-to-many: users <-> conversations)
const sweetpotatoConversationMembers = pgTable("sweetpotato_conversation_members", {
  id: uuid("id").defaultRandom().primaryKey(),
  conversationId: uuid("conversation_id")
    .references(() => sweetpotatoConversations.id, { onDelete: "cascade" })
    .notNull(),
  userId: uuid("user_id")
    .references(() => sweetpotatoUsers.id, { onDelete: "cascade" })
    .notNull(),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
  lastReadAt: timestamp("last_read_at").defaultNow().notNull(),
}, (table) => ({
  conversationUserIdx: index("sweetpotato_conv_members_conv_user_idx").on(table.conversationId, table.userId),
  userIdx: index("sweetpotato_conv_members_user_idx").on(table.userId),
}));

// Messages table
const sweetpotatoMessages = pgTable("sweetpotato_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  conversationId: uuid("conversation_id")
    .references(() => sweetpotatoConversations.id, { onDelete: "cascade" })
    .notNull(),
  userId: uuid("user_id")
    .references(() => sweetpotatoUsers.id, { onDelete: "cascade" })
    .notNull(),
  content: text("content").notNull(),
  attachmentUrl: text("attachment_url"), // Future: image/file uploads
  createdAt: timestamp("created_at").defaultNow().notNull(),
  readBy: jsonb("read_by").default([]).notNull(), // Array of user IDs
}, (table) => ({
  conversationCreatedAtIdx: index("sweetpotato_messages_conv_created_idx").on(table.conversationId, table.createdAt.desc()),
}));

// Push notification subscriptions
const sweetpotatoPushSubscriptions = pgTable("sweetpotato_push_subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .references(() => sweetpotatoUsers.id, { onDelete: "cascade" })
    .notNull(),
  endpoint: text("endpoint").notNull(),
  keys: jsonb("keys").notNull(), // { p256dh, auth }
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  userIdx: index("sweetpotato_push_user_idx").on(table.userId),
  endpointIdx: index("sweetpotato_push_endpoint_idx").on(table.endpoint),
}));

module.exports = {
  sweetpotatoUsers,
  sweetpotatoConversations,
  sweetpotatoConversationMembers,
  sweetpotatoMessages,
  sweetpotatoPushSubscriptions,
};
