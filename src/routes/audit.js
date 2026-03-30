const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

// logActivity (manual)
router.post('/', authenticate, (req, res) => {
  try {
    const { action, entityType, entityId, metadata } = req.body;
    const db = getDb();
    db.prepare(`INSERT INTO audit_logs (id,user_id,action,entity_type,entity_id,metadata,ip_address,created_at) VALUES (?,?,?,?,?,?,?,?)`
    ).run(uuidv4(), req.user.id, action, entityType || null, entityId || null, JSON.stringify(metadata || {}), req.ip, Date.now());
    res.status(201).json({ message: 'Activity logged' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getAuditLogs - admin only
router.get('/', authenticate, authorize('admin'), (req, res) => {
  try {
    const { userId, action, entityType, from, to, limit } = req.query;
    const db = getDb();
    let q = `SELECT a.*, u.name as user_name FROM audit_logs a LEFT JOIN users u ON a.user_id=u.id WHERE 1=1`;
    const params = [];
    if (userId) { q += ' AND a.user_id=?'; params.push(userId); }
    if (action) { q += ' AND a.action LIKE ?'; params.push(`%${action}%`); }
    if (entityType) { q += ' AND a.entity_type=?'; params.push(entityType); }
    if (from) { q += ' AND a.created_at >= ?'; params.push(Number(from)); }
    if (to) { q += ' AND a.created_at <= ?'; params.push(Number(to)); }
    q += ` ORDER BY a.created_at DESC LIMIT ${Math.min(Number(limit) || 100, 1000)}`;
    const logs = db.prepare(q).all(...params);
    res.json({ count: logs.length, logs });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
