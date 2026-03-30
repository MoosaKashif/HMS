const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.post('/', authenticate, (req, res) => {
  try {
    const { name, age, gender, phone, email, address, blood_group, emergency_contact } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO patients (id,name,age,gender,phone,email,address,blood_group,emergency_contact,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(id, name, age || null, gender || null, phone || null, email || null, address || null, blood_group || null, emergency_contact || null, now, now);
    res.status(201).json({ patientId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/:id', authenticate, (req, res) => {
  try {
    const { name, age, gender, phone, email, address } = req.body;
    const db = getDb();
    db.prepare(`UPDATE patients SET name=COALESCE(?,name), age=COALESCE(?,age), gender=COALESCE(?,gender), phone=COALESCE(?,phone), email=COALESCE(?,email), address=COALESCE(?,address), updated_at=? WHERE id=?`
    ).run(name, age, gender, phone, email, address, Date.now(), req.params.id);
    res.json({ message: 'Patient updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/search', authenticate, (req, res) => {
  try {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: 'query required' });
    const db = getDb();
    const patients = db.prepare(`SELECT * FROM patients WHERE name LIKE ? OR phone LIKE ? OR id LIKE ? ORDER BY created_at DESC LIMIT 50`
    ).all(`%${q}%`, `%${q}%`, `%${q}%`);
    res.json(patients);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/:id', authenticate, (req, res) => {
  try {
    const db = getDb();
    const patient = db.prepare('SELECT * FROM patients WHERE id=?').get(req.params.id);
    if (!patient) return res.status(404).json({ error: 'Patient not found' });
    res.json(patient);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/', authenticate, (req, res) => {
  try {
    const db = getDb();
    const patients = db.prepare('SELECT * FROM patients ORDER BY created_at DESC').all();
    res.json(patients);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id', authenticate, (req, res) => {
  try {
    const db = getDb();
    db.prepare('DELETE FROM patients WHERE id=?').run(req.params.id);
    res.json({ message: 'Patient deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
