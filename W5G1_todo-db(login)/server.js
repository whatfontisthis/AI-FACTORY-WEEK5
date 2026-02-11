// ========================================
// Dependencies
// ========================================
require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');

// ========================================
// Configuration
// ========================================
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_change_me';
const SALT_ROUNDS = 10;

// ========================================
// Express App & Middleware Setup
// ========================================
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// ========================================
// Database Initialization (PostgreSQL via pg)
// ========================================
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function initializeDatabase() {
  const client = await pool.connect();
  try {
    // Create wbl_users table
    await client.query(`
      CREATE TABLE IF NOT EXISTS wbl_users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);

    // Create wbl_todos table
    await client.query(`
      CREATE TABLE IF NOT EXISTS wbl_todos (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES wbl_users(id) ON DELETE CASCADE,
        title VARCHAR(255) NOT NULL,
        completed BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);

    console.log('Database tables initialized successfully');
  } catch (err) {
    console.error('Database initialization error:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

// ========================================
// Helper Functions
// ========================================

// Generate a JWT token for a given user id
function generateToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' });
}

// ========================================
// Auth Middleware
// ========================================
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '인증 토큰이 필요합니다.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch (err) {
    return res.status(401).json({ error: '유효하지 않은 토큰입니다.' });
  }
}

// ========================================
// Auth Routes
// ========================================

// POST /api/auth/register - Register a new user
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate required fields
    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호는 필수입니다.' });
    }

    // Validate password length
    if (password.length < 6) {
      return res.status(400).json({ error: '비밀번호는 최소 6자 이상이어야 합니다.' });
    }

    // Check if email already exists
    const existingUser = await pool.query(
      'SELECT id FROM wbl_users WHERE email = $1',
      [email]
    );

    if (existingUser.rows.length > 0) {
      return res.status(409).json({ error: '이미 등록된 이메일입니다.' });
    }

    // Hash password and insert user
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const result = await pool.query(
      'INSERT INTO wbl_users (email, password) VALUES ($1, $2) RETURNING id, email, created_at',
      [email, passwordHash]
    );

    const user = result.rows[0];
    const token = generateToken(user.id);

    res.status(201).json({
      message: '회원가입 성공',
      user: { id: user.id, email: user.email },
      token,
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
});

// POST /api/auth/login - Login an existing user
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate required fields
    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호는 필수입니다.' });
    }

    // Find user by email
    const result = await pool.query(
      'SELECT id, email, password FROM wbl_users WHERE email = $1',
      [email]
    );

    if (result.rows.length === 0) {
      // Same error message as wrong password to prevent user enumeration
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    const user = result.rows[0];

    // Compare password
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    const token = generateToken(user.id);

    res.json({
      message: '로그인 성공',
      user: { id: user.id, email: user.email },
      token,
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
});

// ========================================
// Todo CRUD Routes (all protected by authMiddleware)
// ========================================

// GET /api/todos - List all todos for the authenticated user
app.get('/api/todos', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, title, completed, created_at FROM wbl_todos WHERE user_id = $1 ORDER BY created_at DESC',
      [req.userId]
    );

    res.json({ todos: result.rows });
  } catch (err) {
    console.error('Get todos error:', err.message);
    res.status(500).json({ error: '할 일 목록을 불러오는데 실패했습니다.' });
  }
});

// POST /api/todos - Create a new todo
app.post('/api/todos', authMiddleware, async (req, res) => {
  try {
    const { title } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ error: '할 일 제목은 필수입니다.' });
    }

    const result = await pool.query(
      'INSERT INTO wbl_todos (user_id, title, completed) VALUES ($1, $2, $3) RETURNING id, title, completed, created_at',
      [req.userId, title.trim(), false]
    );

    res.status(201).json({
      message: '할 일이 추가되었습니다.',
      todo: result.rows[0],
    });
  } catch (err) {
    console.error('Create todo error:', err.message);
    res.status(500).json({ error: '할 일 추가에 실패했습니다.' });
  }
});

// PUT /api/todos/:id - Update a todo (title, completed)
app.put('/api/todos/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { title, completed } = req.body;

    // First verify the todo belongs to this user
    const existing = await pool.query(
      'SELECT id FROM wbl_todos WHERE id = $1 AND user_id = $2',
      [id, req.userId]
    );

    if (existing.rows.length === 0) {
      return res.status(404).json({ error: '해당 할 일을 찾을 수 없습니다.' });
    }

    // Build dynamic update query based on provided fields
    const updates = [];
    const values = [];
    let paramIndex = 1;

    if (title !== undefined) {
      updates.push(`title = $${paramIndex++}`);
      values.push(title.trim());
    }

    if (completed !== undefined) {
      updates.push(`completed = $${paramIndex++}`);
      values.push(completed);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: '수정할 내용이 없습니다.' });
    }

    // Add the WHERE clause params
    values.push(id);
    values.push(req.userId);

    const result = await pool.query(
      `UPDATE wbl_todos SET ${updates.join(', ')} WHERE id = $${paramIndex++} AND user_id = $${paramIndex} RETURNING id, title, completed, created_at`,
      values
    );

    res.json({
      message: '할 일이 수정되었습니다.',
      todo: result.rows[0],
    });
  } catch (err) {
    console.error('Update todo error:', err.message);
    res.status(500).json({ error: '할 일 수정에 실패했습니다.' });
  }
});

// DELETE /api/todos/:id - Delete a todo
app.delete('/api/todos/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      'DELETE FROM wbl_todos WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: '해당 할 일을 찾을 수 없습니다.' });
    }

    res.json({ message: '할 일이 삭제되었습니다.' });
  } catch (err) {
    console.error('Delete todo error:', err.message);
    res.status(500).json({ error: '할 일 삭제에 실패했습니다.' });
  }
});

// ========================================
// Server Start
// ========================================
initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
