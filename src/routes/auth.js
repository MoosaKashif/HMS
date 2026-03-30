const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

// registerUser
router.post('/register', authenticate, authorize('admin'), async (req, res) => {
  try {
    const { name, email, phone, password, role } = req.body;
    if (!name || !email || !password || !role) return res.status(400).json({ error: 'Missing required fields' });

    const db = getDb();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const hash = await bcrypt.hash(password, 12);
    const id = uuidv4();
    const now = Date.now();

    db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`
    ).run(id, name, email, phone || null, hash, role, now, now);

    logAudit(db, req.user.id, 'USER_CREATED', 'users', id, { name, email, role });
    res.status(201).json({ userId: id, message: 'User registered successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// loginUser
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE email = ? AND is_active = 1').get(email);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, name: user.name },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    const now = Date.now();
    const sessionId = uuidv4();
    db.prepare(`INSERT INTO sessions (id,user_id,token,expires_at,created_at) VALUES (?,?,?,?,?)`
    ).run(sessionId, user.id, token, now + 12 * 3600 * 1000, now);

    logAudit(db, user.id, 'LOGIN', 'users', user.id, {});
    res.json({ accessToken: token, role: user.role, name: user.name, userId: user.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// logoutUser
router.post('/logout', authenticate, (req, res) => {
  try {
    const token = req.headers.authorization.split(' ')[1];
    const db = getDb();
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    logAudit(db, req.user.id, 'LOGOUT', 'users', req.user.id, {});
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// getUserProfile
router.get('/profile/:userId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const user = db.prepare('SELECT id,name,email,phone,role,is_active,created_at FROM users WHERE id = ?').get(req.params.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// updateUserProfile
router.patch('/profile/:userId', authenticate, (req, res) => {
  try {
    const { name, phone } = req.body;
    const db = getDb();
    db.prepare('UPDATE users SET name=COALESCE(?,name), phone=COALESCE(?,phone), updated_at=? WHERE id=?'
    ).run(name, phone, Date.now(), req.params.userId);
    logAudit(db, req.user.id, 'PROFILE_UPDATED', 'users', req.params.userId, req.body);
    res.json({ message: 'Profile updated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// assignRole - admin only
router.patch('/assign-role/:userId', authenticate, authorize('admin'), (req, res) => {
  try {
    const { role } = req.body;
    const validRoles = ['admin','doctor','nurse','receptionist','lab_tech','pharmacist'];
    if (!validRoles.includes(role)) return res.status(400).json({ error: 'Invalid role' });

    const db = getDb();
    db.prepare('UPDATE users SET role=?, updated_at=? WHERE id=?').run(role, Date.now(), req.params.userId);
    logAudit(db, req.user.id, 'ROLE_ASSIGNED', 'users', req.params.userId, { role });
    res.json({ message: 'Role assigned successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List all users - admin only
router.get('/users', authenticate, authorize('admin'), (req, res) => {
  try {
    const db = getDb();
    const users = db.prepare('SELECT id,name,email,phone,role,is_active,created_at FROM users ORDER BY created_at DESC').all();
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function logAudit(db, userId, action, entityType, entityId, metadata) {
  try {
    db.prepare(`INSERT INTO audit_logs (id,user_id,action,entity_type,entity_id,metadata,created_at) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), userId, action, entityType, entityId, JSON.stringify(metadata), Date.now());
  } catch (e) {}
}

module.exports = router;
