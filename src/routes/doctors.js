const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

// addDoctor
router.post('/', authenticate, authorize('admin'), (req, res) => {
  try {
    const { name, specialization, departmentId, schedule, fees, userId } = req.body;
    if (!name || !specialization) return res.status(400).json({ error: 'name and specialization required' });

    const db = getDb();
    const id = uuidv4();
    const now = Date.now();

    db.prepare(`INSERT INTO doctors (id,user_id,name,specialization,department_id,fees,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`
    ).run(id, userId || null, name, specialization, departmentId || null, fees || 0, now, now);

    // Save schedule if provided
    if (schedule && Array.isArray(schedule)) {
      const stmt = db.prepare(`INSERT INTO doctor_schedules (id,doctor_id,day_of_week,start_time,end_time,slot_duration_minutes) VALUES (?,?,?,?,?,?)`);
      for (const s of schedule) {
        stmt.run(uuidv4(), id, s.day, s.startTime, s.endTime, s.slotDuration || 30);
      }
    }

    res.status(201).json({ doctorId: id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// updateDoctor
router.patch('/:doctorId', authenticate, authorize('admin'), (req, res) => {
  try {
    const { name, specialization, fees, departmentId } = req.body;
    const db = getDb();
    db.prepare(`UPDATE doctors SET name=COALESCE(?,name), specialization=COALESCE(?,specialization), fees=COALESCE(?,fees), department_id=COALESCE(?,department_id), updated_at=? WHERE id=?`
    ).run(name, specialization, fees, departmentId, Date.now(), req.params.doctorId);
    res.json({ message: 'Doctor updated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// getDoctorById
router.get('/:doctorId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const doctor = db.prepare(`SELECT d.*, dep.name as department_name FROM doctors d LEFT JOIN departments dep ON d.department_id = dep.id WHERE d.id = ?`).get(req.params.doctorId);
    if (!doctor) return res.status(404).json({ error: 'Doctor not found' });

    const schedule = db.prepare('SELECT * FROM doctor_schedules WHERE doctor_id = ?').all(req.params.doctorId);
    res.json({ ...doctor, schedule });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// listDoctors with filters
router.get('/', authenticate, (req, res) => {
  try {
    const { specialization, departmentId, availability } = req.query;
    const db = getDb();

    let query = `SELECT d.*, dep.name as department_name FROM doctors d LEFT JOIN departments dep ON d.department_id = dep.id WHERE d.is_active = 1`;
    const params = [];

    if (specialization) { query += ' AND d.specialization LIKE ?'; params.push(`%${specialization}%`); }
    if (departmentId) { query += ' AND d.department_id = ?'; params.push(departmentId); }

    const doctors = db.prepare(query).all(...params);
    res.json(doctors);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// getDoctorSchedule - returns available slots for a date
router.get('/:doctorId/schedule', authenticate, (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.status(400).json({ error: 'date required (YYYY-MM-DD)' });

    const db = getDb();
    const dayOfWeek = new Date(date).toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();

    const schedules = db.prepare('SELECT * FROM doctor_schedules WHERE doctor_id = ? AND LOWER(day_of_week) = ?').all(req.params.doctorId, dayOfWeek);
    if (!schedules.length) return res.json({ slots: [], message: 'Doctor not available on this day' });

    // Get booked appointments for this date
    const booked = db.prepare(`SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND status NOT IN ('cancelled','no_show')`).all(req.params.doctorId, date).map(a => a.time);

    const slots = [];
    for (const sched of schedules) {
      let [sh, sm] = sched.start_time.split(':').map(Number);
      const [eh, em] = sched.end_time.split(':').map(Number);
      const endMinutes = eh * 60 + em;

      while (sh * 60 + sm < endMinutes) {
        const timeStr = `${String(sh).padStart(2,'0')}:${String(sm).padStart(2,'0')}`;
        slots.push({ time: timeStr, available: !booked.includes(timeStr) });
        sm += sched.slot_duration_minutes;
        if (sm >= 60) { sh += Math.floor(sm / 60); sm = sm % 60; }
      }
    }

    res.json({ date, doctorId: req.params.doctorId, slots });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// assignDoctorToDepartment
router.patch('/:doctorId/department', authenticate, authorize('admin'), (req, res) => {
  try {
    const { departmentId } = req.body;
    const db = getDb();
    db.prepare('UPDATE doctors SET department_id=?, updated_at=? WHERE id=?').run(departmentId, Date.now(), req.params.doctorId);
    res.json({ message: 'Doctor assigned to department' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// removeDoctor (soft delete)
router.delete('/:doctorId', authenticate, authorize('admin'), (req, res) => {
  try {
    const db = getDb();
    db.prepare('UPDATE doctors SET is_active=0, updated_at=? WHERE id=?').run(Date.now(), req.params.doctorId);
    res.json({ message: 'Doctor removed' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
