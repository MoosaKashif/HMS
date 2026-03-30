const express = require('express');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

// generatePatientReport
router.get('/patients', authenticate, (req, res) => {
  try {
    const { from, to, gender, minAge, maxAge } = req.query;
    const db = getDb();
    let q = 'SELECT * FROM patients WHERE 1=1';
    const params = [];
    if (from) { q += ' AND created_at >= ?'; params.push(Number(from)); }
    if (to) { q += ' AND created_at <= ?'; params.push(Number(to)); }
    if (gender) { q += ' AND gender = ?'; params.push(gender); }
    if (minAge) { q += ' AND age >= ?'; params.push(Number(minAge)); }
    if (maxAge) { q += ' AND age <= ?'; params.push(Number(maxAge)); }
    const patients = db.prepare(q + ' ORDER BY created_at DESC').all(...params);
    res.json({ count: patients.length, patients });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// generateRevenueReport
router.get('/revenue', authenticate, authorize('admin'), (req, res) => {
  try {
    const { from, to } = req.query;
    const db = getDb();
    const fromTs = Number(from) || 0;
    const toTs = Number(to) || Date.now();

    const bills = db.prepare(`SELECT * FROM bills WHERE created_at BETWEEN ? AND ?`).all(fromTs, toTs);
    const payments = db.prepare(`SELECT * FROM payments WHERE processed_at BETWEEN ? AND ?`).all(fromTs, toTs);

    const totalBilled = bills.reduce((s, b) => s + b.total_amount, 0);
    const totalCollected = payments.reduce((s, p) => s + p.amount, 0);
    const byMethod = {};
    for (const p of payments) {
      byMethod[p.method] = (byMethod[p.method] || 0) + p.amount;
    }

    res.json({
      period: { from: fromTs, to: toTs },
      totalBilled,
      totalCollected,
      outstanding: totalBilled - totalCollected,
      totalBills: bills.length,
      paymentsByMethod: byMethod
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// generateDoctorPerformanceReport
router.get('/doctor/:doctorId/performance', authenticate, authorize('admin'), (req, res) => {
  try {
    const db = getDb();
    const doctor = db.prepare('SELECT * FROM doctors WHERE id=?').get(req.params.doctorId);
    if (!doctor) return res.status(404).json({ error: 'Doctor not found' });

    const { from, to } = req.query;
    const fromTs = Number(from) || 0;
    const toTs = Number(to) || Date.now();

    const appointments = db.prepare(`SELECT * FROM appointments WHERE doctor_id=? AND created_at BETWEEN ? AND ?`).all(req.params.doctorId, fromTs, toTs);
    const completed = appointments.filter(a => a.status === 'completed').length;
    const cancelled = appointments.filter(a => a.status === 'cancelled').length;
    const noShow = appointments.filter(a => a.status === 'no_show').length;

    const opdVisits = db.prepare(`SELECT COUNT(*) as count FROM opd_visits WHERE doctor_id=? AND created_at BETWEEN ? AND ?`).get(req.params.doctorId, fromTs, toTs);
    const admissions = db.prepare(`SELECT COUNT(*) as count FROM admissions WHERE doctor_id=? AND created_at BETWEEN ? AND ?`).get(req.params.doctorId, fromTs, toTs);

    res.json({
      doctor: { id: doctor.id, name: doctor.name, specialization: doctor.specialization },
      period: { from: fromTs, to: toTs },
      appointments: {
        total: appointments.length,
        completed,
        cancelled,
        noShow,
        completionRate: appointments.length > 0 ? `${Math.round(completed / appointments.length * 100)}%` : 'N/A'
      },
      opdVisits: opdVisits.count,
      admissions: admissions.count
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// generateBedOccupancyReport
router.get('/bed-occupancy', authenticate, (req, res) => {
  try {
    const db = getDb();
    const rooms = db.prepare('SELECT * FROM rooms').all();
    const report = rooms.map(room => {
      const beds = db.prepare('SELECT status FROM beds WHERE room_id=?').all(room.id);
      const occupied = beds.filter(b => b.status === 'occupied').length;
      const available = beds.filter(b => b.status === 'available').length;
      const cleaning = beds.filter(b => b.status === 'cleaning').length;
      return {
        roomNumber: room.room_number,
        type: room.type,
        totalBeds: beds.length,
        occupied,
        available,
        cleaning,
        occupancyRate: beds.length > 0 ? `${Math.round(occupied / beds.length * 100)}%` : '0%'
      };
    });

    const totalBeds = report.reduce((s, r) => s + r.totalBeds, 0);
    const totalOccupied = report.reduce((s, r) => s + r.occupied, 0);

    res.json({
      summary: { totalBeds, totalOccupied, overallOccupancyRate: totalBeds > 0 ? `${Math.round(totalOccupied / totalBeds * 100)}%` : '0%' },
      rooms: report
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
