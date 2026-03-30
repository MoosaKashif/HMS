const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

function logEvent(db, entityId, eventType, meta, userId) {
  db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
  ).run(uuidv4(), 'prescription', entityId, eventType, Date.now(), JSON.stringify(meta || {}), userId || null);
}

router.post('/medicines', authenticate, authorize('admin','pharmacist'), (req, res) => {
  try {
    const { name, stock, price, expiryDate, category } = req.body;
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO medicines (id,name,stock,price,expiry_date,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`
    ).run(id, name, stock || 0, price || 0, expiryDate || null, category || null, now, now);
    res.status(201).json({ medicineId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/medicines/:id', authenticate, authorize('admin','pharmacist'), (req, res) => {
  try {
    const { name, stock, price, expiryDate } = req.body;
    const db = getDb();
    db.prepare(`UPDATE medicines SET name=COALESCE(?,name), stock=COALESCE(?,stock), price=COALESCE(?,price), expiry_date=COALESCE(?,expiry_date), updated_at=? WHERE id=?`
    ).run(name, stock, price, expiryDate, Date.now(), req.params.id);
    res.json({ message: 'Medicine updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/medicines/:id', authenticate, authorize('admin'), (req, res) => {
  try {
    const db = getDb();
    db.prepare('UPDATE medicines SET is_active=0, updated_at=? WHERE id=?').run(Date.now(), req.params.id);
    res.json({ message: 'Medicine removed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/medicines/:id/stock', authenticate, (req, res) => {
  try {
    const db = getDb();
    const m = db.prepare('SELECT id,name,stock,price,expiry_date FROM medicines WHERE id=?').get(req.params.id);
    res.json(m || { error: 'Not found' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/medicines', authenticate, (req, res) => {
  try {
    const { category, lowStock } = req.query;
    const db = getDb();
    let q = 'SELECT * FROM medicines WHERE is_active=1';
    const params = [];
    if (category) { q += ' AND category=?'; params.push(category); }
    if (lowStock === 'true') { q += ' AND stock <= 20'; }
    res.json(db.prepare(q + ' ORDER BY name').all(...params));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// dispenseMedicine
router.post('/dispense', authenticate, authorize('pharmacist','admin'), (req, res) => {
  try {
    const { patientId, prescriptionId, medicineId, quantity } = req.body;
    const db = getDb();

    const med = db.prepare('SELECT * FROM medicines WHERE id=?').get(medicineId);
    if (!med) return res.status(404).json({ error: 'Medicine not found' });
    if (med.stock < quantity) return res.status(400).json({ error: `Insufficient stock. Available: ${med.stock}` });

    db.prepare('UPDATE medicines SET stock=stock-?, updated_at=? WHERE id=?').run(quantity, Date.now(), medicineId);

    const id = uuidv4();
    db.prepare(`INSERT INTO dispensing_records (id,patient_id,prescription_id,medicine_id,quantity,dispensed_by,dispensed_at) VALUES (?,?,?,?,?,?,?)`
    ).run(id, patientId, prescriptionId || null, medicineId, quantity, req.user.id, Date.now());

    if (prescriptionId) {
      logEvent(db, prescriptionId, 'MEDICATION_DISPENSED', { medicineId, quantity }, req.user.id);
    }

    res.json({ message: 'Dispensed successfully', remainingStock: med.stock - quantity });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
