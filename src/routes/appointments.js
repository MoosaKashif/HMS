const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

function logEvent(db, entityId, eventType, metadata, userId) {
  db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
  ).run(uuidv4(), 'appointment', entityId, eventType, Date.now(), JSON.stringify(metadata || {}), userId || null);
}

// bookAppointment
router.post('/', authenticate, (req, res) => {
  try {
    const { patientId, doctorId, date, time, notes } = req.body;
    if (!patientId || !doctorId || !date || !time) return res.status(400).json({ error: 'Missing required fields' });

    const db = getDb();

    // Check slot availability
    const conflict = db.prepare(`SELECT id FROM appointments WHERE doctor_id=? AND date=? AND time=? AND status NOT IN ('cancelled','no_show')`).get(doctorId, date, time);
    if (conflict) return res.status(409).json({ error: 'Time slot already booked' });

    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO appointments (id,patient_id,doctor_id,date,time,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(id, patientId, doctorId, date, time, 'booked', notes || null, now, now);

    logEvent(db, id, 'APPOINTMENT_BOOKED', { patientId, doctorId, date, time }, req.user.id);
    res.status(201).json({ appointmentId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// rescheduleAppointment
router.patch('/:id/reschedule', authenticate, (req, res) => {
  try {
    const { newDate, newTime } = req.body;
    const db = getDb();

    const appt = db.prepare('SELECT * FROM appointments WHERE id=?').get(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });

    const conflict = db.prepare(`SELECT id FROM appointments WHERE doctor_id=? AND date=? AND time=? AND status NOT IN ('cancelled','no_show') AND id != ?`).get(appt.doctor_id, newDate, newTime, req.params.id);
    if (conflict) return res.status(409).json({ error: 'New slot already booked' });

    db.prepare('UPDATE appointments SET date=?, time=?, updated_at=? WHERE id=?').run(newDate, newTime, Date.now(), req.params.id);
    logEvent(db, req.params.id, 'APPOINTMENT_RESCHEDULED', { newDate, newTime }, req.user.id);
    res.json({ message: 'Rescheduled' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// cancelAppointment
router.patch('/:id/cancel', authenticate, (req, res) => {
  try {
    const db = getDb();
    db.prepare(`UPDATE appointments SET status='cancelled', updated_at=? WHERE id=?`).run(Date.now(), req.params.id);
    logEvent(db, req.params.id, 'APPOINTMENT_CANCELLED', {}, req.user.id);
    res.json({ message: 'Cancelled' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Update appointment status (arrived, started, completed, no_show)
router.patch('/:id/status', authenticate, (req, res) => {
  try {
    const { status } = req.body;
    const db = getDb();
    db.prepare('UPDATE appointments SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), req.params.id);
    logEvent(db, req.params.id, `APPOINTMENT_${status.toUpperCase()}`, {}, req.user.id);
    res.json({ message: `Status updated to ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getAppointmentsByDoctor
router.get('/doctor/:doctorId', authenticate, (req, res) => {
  try {
    const { date } = req.query;
    const db = getDb();
    let q = `SELECT a.*, p.name as patient_name, p.phone as patient_phone FROM appointments a LEFT JOIN patients p ON a.patient_id = p.id WHERE a.doctor_id=?`;
    const params = [req.params.doctorId];
    if (date) { q += ' AND a.date=?'; params.push(date); }
    q += ' ORDER BY a.date, a.time';
    res.json(db.prepare(q).all(...params));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getAppointmentsByPatient
router.get('/patient/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const appts = db.prepare(`SELECT a.*, d.name as doctor_name, d.specialization FROM appointments a LEFT JOIN doctors d ON a.doctor_id = d.id WHERE a.patient_id=? ORDER BY a.date DESC, a.time DESC`).all(req.params.patientId);
    res.json(appts);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getDailySchedule
router.get('/schedule/daily', authenticate, (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.status(400).json({ error: 'date required' });
    const db = getDb();
    const appts = db.prepare(`SELECT a.*, p.name as patient_name, d.name as doctor_name, d.specialization FROM appointments a LEFT JOIN patients p ON a.patient_id=p.id LEFT JOIN doctors d ON a.doctor_id=d.id WHERE a.date=? ORDER BY a.time`).all(date);
    res.json(appts);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
