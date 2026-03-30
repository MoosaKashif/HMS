const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

// ── INVENTORY ────────────────────────────────────────────────────
router.post('/', authenticate, authorize('admin'), (req, res) => {
  try {
    const { name, quantity, supplier, unit, reorderLevel, category } = req.body;
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO inventory (id,name,quantity,unit,supplier,reorder_level,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(id, name, quantity || 0, unit || null, supplier || null, reorderLevel || 10, category || null, now, now);
    res.status(201).json({ itemId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/:id', authenticate, (req, res) => {
  try {
    const { name, quantity, supplier } = req.body;
    const db = getDb();
    db.prepare(`UPDATE inventory SET name=COALESCE(?,name), quantity=COALESCE(?,quantity), supplier=COALESCE(?,supplier), updated_at=? WHERE id=?`
    ).run(name, quantity, supplier, Date.now(), req.params.id);
    res.json({ message: 'Inventory updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/use', authenticate, (req, res) => {
  try {
    const { quantityUsed, departmentId, notes } = req.body;
    const db = getDb();
    db.prepare('UPDATE inventory SET quantity=quantity-?, updated_at=? WHERE id=?').run(quantityUsed, Date.now(), req.params.id);
    db.prepare(`INSERT INTO inventory_usage (id,item_id,quantity_used,used_by,department_id,used_at,notes) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), req.params.id, quantityUsed, req.user.id, departmentId || null, Date.now(), notes || null);
    res.json({ message: 'Usage tracked' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/low-stock', authenticate, (req, res) => {
  try {
    const db = getDb();
    const items = db.prepare('SELECT * FROM inventory WHERE quantity <= reorder_level ORDER BY quantity ASC').all();
    res.json(items);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/', authenticate, (req, res) => {
  try {
    const db = getDb();
    res.json(db.prepare('SELECT * FROM inventory ORDER BY name').all());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
