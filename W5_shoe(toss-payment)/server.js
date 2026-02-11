// ========================================
// Dependencies
// ========================================
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const path = require('path');

// ========================================
// Configuration
// ========================================
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'fallback-secret-change-in-production';
const SALT_ROUNDS = 10;
const DATABASE_URL = process.env.DATABASE_URL;
const TOSS_CLIENT_KEY = process.env.TOSS_CLIENT_KEY;
const TOSS_SECRET_KEY = process.env.TOSS_SECRET_KEY;

if (!DATABASE_URL) {
  console.error('ERROR: DATABASE_URL is not set in environment variables');
}

// ========================================
// Express App & Middleware Setup
// ========================================
const app = express();
app.use(cors());
app.use(express.json());

// Ensure database is initialized on each request (serverless cold start)
app.use(async (req, res, next) => {
  await initDatabase();
  next();
});

// Serve static files from the project directory
app.use(express.static(path.join(__dirname)));

// ========================================
// Database Initialization (PostgreSQL via Supabase)
// ========================================
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

// Auto-create users table (lazy initialization for serverless)
let dbInitialized = false;
async function initDatabase() {
  if (dbInitialized) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        name VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        order_id VARCHAR(255) UNIQUE NOT NULL,
        user_id INTEGER REFERENCES users(id),
        order_name VARCHAR(255) NOT NULL,
        amount INTEGER NOT NULL,
        size INTEGER,
        status VARCHAR(50) DEFAULT 'PENDING',
        payment_key VARCHAR(255),
        payment_method VARCHAR(100),
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    dbInitialized = true;
    console.log('Database initialized: users & orders tables ready');
  } catch (err) {
    console.error('Database initialization error:', err.message);
  }
}

// ========================================
// DB Helper Functions
// ========================================

// Execute a SELECT query, return the first row or null
async function dbGet(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0] || null;
}

// Execute an INSERT/UPDATE/DELETE query, return the first row (with RETURNING *)
async function dbRun(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0] || null;
}

// ========================================
// Helper Functions
// ========================================

// Generate JWT token with user ID payload
function generateToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' });
}

// Verify JWT token, returns decoded payload or null
function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return null;
  }
}

// ========================================
// Auth Middleware
// ========================================
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '인증이 필요합니다. 토큰을 제공해주세요.' });
  }

  const token = authHeader.split(' ')[1];
  const decoded = verifyToken(token);

  if (!decoded) {
    return res.status(401).json({ error: '유효하지 않거나 만료된 토큰입니다.' });
  }

  req.userId = decoded.userId;
  next();
}

// ========================================
// API Routes - Authentication
// ========================================

// POST /api/register - User registration
app.post('/api/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;

    // Input validation
    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호는 필수 입력 항목입니다.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: '비밀번호는 최소 6자 이상이어야 합니다.' });
    }

    // Check if user already exists
    const existingUser = await dbGet(
      'SELECT id FROM users WHERE email = $1',
      [email]
    );

    if (existingUser) {
      return res.status(409).json({ error: '이미 등록된 이메일 주소입니다.' });
    }

    // Hash password and insert user
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const newUser = await dbRun(
      'INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3) RETURNING id, email, name, created_at',
      [email, passwordHash, name || null]
    );

    // Generate JWT token
    const token = generateToken(newUser.id);

    console.log(`Register success: ${email}`);

    res.status(201).json({
      message: '회원가입 성공',
      user: {
        id: newUser.id,
        email: newUser.email,
        name: newUser.name,
      },
      token,
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: '서버 오류가 발생했습니다. 다시 시도해주세요.' });
  }
});

// POST /api/login - User login
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Input validation
    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호는 필수 입력 항목입니다.' });
    }

    // Find user by email
    const user = await dbGet(
      'SELECT id, email, password_hash, name, created_at FROM users WHERE email = $1',
      [email]
    );

    // Anti-enumeration: same error message for "not found" and "wrong password"
    if (!user) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    // Compare password
    const isMatch = await bcrypt.compare(password, user.password_hash);

    if (!isMatch) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    // Generate JWT token
    const token = generateToken(user.id);

    console.log(`Login success: ${email}`);

    res.status(200).json({
      message: '로그인 성공',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
      token,
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: '서버 오류가 발생했습니다. 다시 시도해주세요.' });
  }
});

// POST /api/logout - User logout (stateless)
app.post('/api/logout', (req, res) => {
  res.status(200).json({ message: '로그아웃 성공. 클라이언트에서 토큰을 삭제하세요.' });
});

// GET /api/me - Get current user info (protected)
app.get('/api/me', authMiddleware, async (req, res) => {
  try {
    const user = await dbGet(
      'SELECT id, email, name, created_at FROM users WHERE id = $1',
      [req.userId]
    );

    if (!user) {
      return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
    }

    res.status(200).json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        created_at: user.created_at,
      },
    });
  } catch (err) {
    console.error('Me error:', err.message);
    res.status(500).json({ error: '서버 오류가 발생했습니다. 다시 시도해주세요.' });
  }
});

// ========================================
// API Routes - Payment (TossPayments)
// ========================================

// GET /api/payment/client-key - Provide client key to frontend (safe to expose)
app.get('/api/payment/client-key', (req, res) => {
  res.json({ clientKey: TOSS_CLIENT_KEY });
});

// POST /api/orders - Create a new order (protected)
app.post('/api/orders', authMiddleware, async (req, res) => {
  try {
    const { orderName, amount, size } = req.body;

    if (!orderName || !amount) {
      return res.status(400).json({ error: '주문명과 금액은 필수입니다.' });
    }

    // Generate unique order ID
    const orderId = `ORDER_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const order = await dbRun(
      `INSERT INTO orders (order_id, user_id, order_name, amount, size, status)
       VALUES ($1, $2, $3, $4, $5, 'PENDING')
       RETURNING id, order_id, order_name, amount, size, status, created_at`,
      [orderId, req.userId, orderName, amount, size || null]
    );

    console.log(`Order created: ${orderId} by user ${req.userId}`);

    res.status(201).json({ order });
  } catch (err) {
    console.error('Order creation error:', err.message);
    res.status(500).json({ error: '주문 생성 중 오류가 발생했습니다.' });
  }
});

// POST /api/payments/confirm - Confirm payment with TossPayments API
app.post('/api/payments/confirm', async (req, res) => {
  try {
    const { paymentKey, orderId, amount } = req.body;

    if (!paymentKey || !orderId || !amount) {
      return res.status(400).json({ error: 'paymentKey, orderId, amount는 필수입니다.' });
    }

    // SECURITY: Validate amount against stored order in DB
    const order = await dbGet(
      'SELECT * FROM orders WHERE order_id = $1',
      [orderId]
    );

    if (!order) {
      return res.status(404).json({ error: '주문 정보를 찾을 수 없습니다.' });
    }

    if (order.amount !== Number(amount)) {
      console.error(`Amount mismatch! DB: ${order.amount}, Request: ${amount}`);
      return res.status(400).json({ error: '결제 금액이 주문 금액과 일치하지 않습니다.' });
    }

    if (order.status !== 'PENDING') {
      return res.status(400).json({ error: '이미 처리된 주문입니다.' });
    }

    // Call TossPayments confirm API
    const encodedKey = Buffer.from(TOSS_SECRET_KEY + ':').toString('base64');

    const tossResponse = await fetch('https://api.tosspayments.com/v1/payments/confirm', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${encodedKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        paymentKey,
        orderId,
        amount: Number(amount),
      }),
    });

    const tossData = await tossResponse.json();

    if (!tossResponse.ok) {
      // Payment confirmation failed - update order status
      await dbRun(
        `UPDATE orders SET status = 'FAILED', updated_at = NOW() WHERE order_id = $1 RETURNING *`,
        [orderId]
      );

      console.error(`Payment confirm failed: ${tossData.code} - ${tossData.message}`);
      return res.status(tossResponse.status).json({
        error: tossData.message || '결제 승인에 실패했습니다.',
        code: tossData.code,
      });
    }

    // Payment confirmed - update order status
    await dbRun(
      `UPDATE orders
       SET status = 'DONE',
           payment_key = $1,
           payment_method = $2,
           approved_at = $3,
           updated_at = NOW()
       WHERE order_id = $4
       RETURNING *`,
      [
        tossData.paymentKey,
        tossData.method,
        tossData.approvedAt,
        orderId,
      ]
    );

    console.log(`Payment confirmed: ${orderId}, method: ${tossData.method}`);

    res.json({
      success: true,
      payment: {
        orderId: tossData.orderId,
        orderName: tossData.orderName,
        method: tossData.method,
        totalAmount: tossData.totalAmount,
        status: tossData.status,
        approvedAt: tossData.approvedAt,
        receipt: tossData.receipt?.url || null,
      },
    });
  } catch (err) {
    console.error('Payment confirm error:', err.message);
    res.status(500).json({ error: '결제 승인 처리 중 서버 오류가 발생했습니다.' });
  }
});

// GET /api/orders/:orderId - Get order info
app.get('/api/orders/:orderId', async (req, res) => {
  try {
    const order = await dbGet(
      'SELECT order_id, order_name, amount, size, status, payment_method, approved_at, created_at FROM orders WHERE order_id = $1',
      [req.params.orderId]
    );

    if (!order) {
      return res.status(404).json({ error: '주문을 찾을 수 없습니다.' });
    }

    res.json({ order });
  } catch (err) {
    console.error('Order fetch error:', err.message);
    res.status(500).json({ error: '주문 조회 중 오류가 발생했습니다.' });
  }
});

// ========================================
// Fallback - Serve index.html for all other routes
// ========================================
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ========================================
// Server Start (local dev) & Serverless Export (Vercel)
// ========================================
if (!process.env.VERCEL) {
  // Running locally - start the server
  initDatabase().then(() => {
    app.listen(PORT, () => {
      console.log(`======================================`);
      console.log(`  BRUTAL.SHOES Server`);
      console.log(`  Running on http://localhost:${PORT}`);
      console.log(`  Database: PostgreSQL (Supabase)`);
      console.log(`======================================`);
    });
  });
}

// Export for Vercel serverless functions
module.exports = app;
