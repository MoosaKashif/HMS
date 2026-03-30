const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// sendNotification
router.post('/', authenticate, (req, res) => {
  try {
    const { userId, message, type } = req.body;
    const db = getDb();
    const id = uuidv4();
    db.prepare(`INSERT INTO notifications (id,user_id,message,type,created_at) VALUES (?,?,?,?,?)`
    ).run(id, userId, message, type || 'info', Date.now());
    res.status(201).json({ notificationId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// sendAppointmentReminder
router.post('/appointment-reminder/:appointmentId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const appt = db.prepare(`SELECT a.*, p.name as patient_name, d.name as doctor_name FROM appointments a LEFT JOIN patients p ON a.patient_id=p.id LEFT JOIN doctors d ON a.doctor_id=d.id WHERE a.id=?`).get(req.params.appointmentId);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });

    const message = `Reminder: You have an appointment with Dr. ${appt.doctor_name} on ${appt.date} at ${appt.time}.`;
    const id = uuidv4();
    db.prepare(`INSERT INTO notifications (id,user_id,message,type,created_at) VALUES (?,?,?,?,?)`
    ).run(id, appt.patient_id, message, 'appointment_reminder', Date.now());
    res.json({ message: 'Reminder sent', content: message });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// sendBillingAlert
router.post('/billing-alert/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const pendingBills = db.prepare(`SELECT SUM(total_amount - paid_amount) as outstanding FROM bills WHERE patient_id=? AND status != 'paid'`).get(req.params.patientId);
    const outstanding = pendingBills?.outstanding || 0;
    const message = `You have an outstanding balance of Rs. ${outstanding.toFixed(2)}. Please clear your dues.`;
    const id = uuidv4();
    db.prepare(`INSERT INTO notifications (id,user_id,message,type,created_at) VALUES (?,?,?,?,?)`
    ).run(id, req.params.patientId, message, 'billing_alert', Date.now());
    res.json({ message: 'Billing alert sent', outstandingAmount: outstanding });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Get notifications for current user
router.get('/my', authenticate, (req, res) => {
  try {
    const db = getDb();
    const notifs = db.prepare(`SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50`).all(req.user.id);
    res.json(notifs);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Mark as read
router.patch('/:id/read', authenticate, (req, res) => {
  try {
    const db = getDb();
    db.prepare('UPDATE notifications SET is_read=1 WHERE id=?').run(req.params.id);
    res.json({ message: 'Marked as read' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
