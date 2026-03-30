const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

// generateBill
router.post('/', authenticate, (req, res) => {
  try {
    const { patientId, admissionId, services } = req.body;
    if (!patientId) return res.status(400).json({ error: 'patientId required' });
    const db = getDb();
    const billId = uuidv4();
    const now = Date.now();
    let total = 0;

    db.prepare(`INSERT INTO bills (id,patient_id,admission_id,total_amount,created_at,updated_at) VALUES (?,?,?,?,?,?)`
    ).run(billId, patientId, admissionId || null, 0, now, now);

    if (services && Array.isArray(services)) {
      const stmt = db.prepare(`INSERT INTO bill_items (id,bill_id,description,amount,category,created_at) VALUES (?,?,?,?,?,?)`);
      for (const s of services) {
        stmt.run(uuidv4(), billId, s.description, s.amount, s.category || null, now);
        total += s.amount;
      }
      db.prepare('UPDATE bills SET total_amount=?, updated_at=? WHERE id=?').run(total, now, billId);
    }

    res.status(201).json({ billId, totalAmount: total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// addCharge
router.post('/:billId/charge', authenticate, (req, res) => {
  try {
    const { description, amount, category } = req.body;
    const db = getDb();
    db.prepare(`INSERT INTO bill_items (id,bill_id,description,amount,category,created_at) VALUES (?,?,?,?,?,?)`
    ).run(uuidv4(), req.params.billId, description, amount, category || null, Date.now());
    db.prepare('UPDATE bills SET total_amount=total_amount+?, updated_at=? WHERE id=?').run(amount, Date.now(), req.params.billId);
    res.json({ message: 'Charge added' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// applyDiscount
router.patch('/:billId/discount', authenticate, authorize('admin'), (req, res) => {
  try {
    const { percentage } = req.body;
    if (percentage < 0 || percentage > 100) return res.status(400).json({ error: 'Invalid percentage' });
    const db = getDb();
    db.prepare('UPDATE bills SET discount_percentage=?, updated_at=? WHERE id=?').run(percentage, Date.now(), req.params.billId);
    res.json({ message: `Discount of ${percentage}% applied` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// processPayment
router.post('/:billId/payment', authenticate, (req, res) => {
  try {
    const { method, amount, reference } = req.body;
    const db = getDb();
    const bill = db.prepare('SELECT * FROM bills WHERE id=?').get(req.params.billId);
    if (!bill) return res.status(404).json({ error: 'Bill not found' });

    db.prepare(`INSERT INTO payments (id,bill_id,method,amount,reference,processed_at,processed_by) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), req.params.billId, method, amount, reference || null, Date.now(), req.user.id);

    const newPaid = bill.paid_amount + amount;
    const discountedTotal = bill.total_amount * (1 - bill.discount_percentage / 100);
    const status = newPaid >= discountedTotal ? 'paid' : 'partial';
    db.prepare('UPDATE bills SET paid_amount=?, status=?, updated_at=? WHERE id=?').run(newPaid, status, Date.now(), req.params.billId);

    res.json({ message: 'Payment processed', status, paidAmount: newPaid, remainingBalance: Math.max(0, discountedTotal - newPaid) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getBillDetails
router.get('/:billId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const bill = db.prepare(`SELECT b.*, p.name as patient_name FROM bills b LEFT JOIN patients p ON b.patient_id=p.id WHERE b.id=?`).get(req.params.billId);
    if (!bill) return res.status(404).json({ error: 'Bill not found' });
    const items = db.prepare('SELECT * FROM bill_items WHERE bill_id=?').all(req.params.billId);
    const payments = db.prepare('SELECT * FROM payments WHERE bill_id=?').all(req.params.billId);
    const discountedTotal = bill.total_amount * (1 - bill.discount_percentage / 100);
    res.json({ ...bill, discountedTotal, items, payments, balance: Math.max(0, discountedTotal - bill.paid_amount) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// generateInvoice (returns structured invoice data)
router.get('/:billId/invoice', authenticate, (req, res) => {
  try {
    const db = getDb();
    const bill = db.prepare(`SELECT b.*, p.name as patient_name, p.phone, p.address FROM bills b LEFT JOIN patients p ON b.patient_id=p.id WHERE b.id=?`).get(req.params.billId);
    if (!bill) return res.status(404).json({ error: 'Bill not found' });
    const items = db.prepare('SELECT * FROM bill_items WHERE bill_id=?').all(req.params.billId);
    const payments = db.prepare('SELECT * FROM payments WHERE bill_id=?').all(req.params.billId);
    const discountedTotal = bill.total_amount * (1 - bill.discount_percentage / 100);
    res.json({
      invoiceNumber: `INV-${bill.id.slice(0,8).toUpperCase()}`,
      hospitalName: 'City General Hospital',
      date: new Date().toISOString(),
      patient: { name: bill.patient_name, phone: bill.phone, address: bill.address },
      items,
      subtotal: bill.total_amount,
      discount: `${bill.discount_percentage}%`,
      total: discountedTotal,
      paid: bill.paid_amount,
      balance: Math.max(0, discountedTotal - bill.paid_amount),
      status: bill.status,
      payments
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Patient bills
router.get('/patient/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const bills = db.prepare('SELECT * FROM bills WHERE patient_id=? ORDER BY created_at DESC').all(req.params.patientId);
    res.json(bills);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
