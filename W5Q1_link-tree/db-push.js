require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function push() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS linktree_users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE NOT NULL,
        username TEXT UNIQUE,
        display_name TEXT,
        bio TEXT,
        image TEXT,
        theme TEXT NOT NULL DEFAULT 'default',
        visits INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `);
    console.log("Created linktree_users table");

    await client.query(`
      CREATE TABLE IF NOT EXISTS linktree_links (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        "order" INTEGER NOT NULL,
        user_id UUID NOT NULL REFERENCES linktree_users(id) ON DELETE CASCADE,
        clicks INTEGER NOT NULL DEFAULT 0
      );
    `);
    console.log("Created linktree_links table");

    await client.query(`ALTER TABLE linktree_users ADD COLUMN IF NOT EXISTS greeting TEXT;`);
    await client.query(`ALTER TABLE linktree_users ADD COLUMN IF NOT EXISTS footer TEXT;`);
    console.log("Added greeting and footer columns");

    // Verify tables exist
    const result = await client.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name LIKE 'linktree_%'
      ORDER BY table_name;
    `);
    console.log("\nLinktree tables in database:");
    result.rows.forEach((r) => console.log("  -", r.table_name));
  } catch (err) {
    console.error("Error:", err.message);
  } finally {
    client.release();
    await pool.end();
  }
}

push();
