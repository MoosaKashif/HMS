const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

// ── DEPARTMENTS ──────────────────────────────────────────────────
router.post('/', authenticate, authorize('admin'), (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare('INSERT INTO departments (id,name,description,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, name, description || null, now, now);
    res.status(201).json({ departmentId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/:id', authenticate, authorize('admin'), (req, res) => {
  try {
    const { name, description } = req.body;
    const db = getDb();
    db.prepare('UPDATE departments SET name=COALESCE(?,name), description=COALESCE(?,description), updated_at=? WHERE id=?').run(name, description, Date.now(), req.params.id);
    res.json({ message: 'Department updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id', authenticate, authorize('admin'), (req, res) => {
  try {
    const db = getDb();
    db.prepare('DELETE FROM departments WHERE id=?').run(req.params.id);
    res.json({ message: 'Department deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/', authenticate, (req, res) => {
  try {
    const db = getDb();
    const depts = db.prepare('SELECT * FROM departments ORDER BY name').all();
    res.json(depts);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/:id', authenticate, (req, res) => {
  try {
    const db = getDb();
    const dept = db.prepare('SELECT * FROM departments WHERE id=?').get(req.params.id);
    if (!dept) return res.status(404).json({ error: 'Not found' });
    const doctors = db.prepare('SELECT id,name,specialization FROM doctors WHERE department_id=? AND is_active=1').all(req.params.id);
    res.json({ ...dept, doctors });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
