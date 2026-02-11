const { pgTable, uuid, text, boolean, integer, timestamp } = require("drizzle-orm/pg-core");

const linktreeUsers = pgTable("linktree_users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").unique().notNull(),
  username: text("username").unique(),
  displayName: text("display_name"),
  bio: text("bio"),
  greeting: text("greeting"),
  footer: text("footer"),
  image: text("image"),
  theme: text("theme").default("default").notNull(),
  visits: integer("visits").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

const linktreeLinks = pgTable("linktree_links", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  active: boolean("active").default(true).notNull(),
  order: integer("order").notNull(),
  userId: uuid("user_id")
    .references(() => linktreeUsers.id, { onDelete: "cascade" })
    .notNull(),
  clicks: integer("clicks").default(0).notNull(),
});

module.exports = { linktreeUsers, linktreeLinks };
