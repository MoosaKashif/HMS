const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// ── PATIENT FLOW TRACKING ─────────────────────────────────────────

// trackPatientMovement
router.post('/patient-movement', authenticate, (req, res) => {
  try {
    const { patientId, location, timestamp } = req.body;
    const db = getDb();
    db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), 'patient', patientId, 'MOVEMENT', timestamp || Date.now(), JSON.stringify({ location }), req.user.id);
    res.json({ message: 'Movement tracked' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// trackAppointmentLifecycle
router.post('/appointment-lifecycle', authenticate, (req, res) => {
  try {
    const { appointmentId, status, timestamp } = req.body;
    const db = getDb();
    db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), 'appointment', appointmentId, status.toUpperCase(), timestamp || Date.now(), JSON.stringify({}), req.user.id);
    res.json({ message: 'Lifecycle event logged' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// calculatePatientWaitTime
router.get('/patient-wait/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const checkin = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='patient' AND entity_id=? AND event_type='CHECKIN' ORDER BY timestamp DESC LIMIT 1`).get(req.params.patientId);
    const consultation = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='patient' AND entity_id=? AND event_type='IN_CONSULTATION' ORDER BY timestamp DESC LIMIT 1`).get(req.params.patientId);
    if (!checkin) return res.json({ waitTime: null, message: 'No check-in event found' });
    const waitTime = consultation ? consultation.timestamp - checkin.timestamp : Date.now() - checkin.timestamp;
    res.json({ patientId: req.params.patientId, waitTimeMs: waitTime, waitTimeMinutes: Math.round(waitTime / 60000), stillWaiting: !consultation });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getPatientTimeline
router.get('/patient-timeline/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const events = db.prepare(`SELECT * FROM event_log WHERE entity_id=? ORDER BY timestamp ASC`).all(req.params.patientId);
    res.json({ patientId: req.params.patientId, timeline: events });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// calculateTotalHospitalStay
router.get('/hospital-stay/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const admission = db.prepare(`SELECT admit_time, discharge_time FROM admissions WHERE patient_id=? AND status='discharged' ORDER BY admit_time DESC LIMIT 1`).get(req.params.patientId);
    if (!admission) {
      const active = db.prepare(`SELECT admit_time FROM admissions WHERE patient_id=? AND status='admitted' ORDER BY admit_time DESC LIMIT 1`).get(req.params.patientId);
      if (!active) return res.json({ totalStayMs: null, message: 'No admission found' });
      const ongoing = Date.now() - active.admit_time;
      return res.json({ patientId: req.params.patientId, totalStayMs: ongoing, totalStayHours: Math.round(ongoing / 3600000), status: 'ongoing' });
    }
    const stay = admission.discharge_time - admission.admit_time;
    res.json({ patientId: req.params.patientId, totalStayMs: stay, totalStayHours: Math.round(stay / 3600000), status: 'discharged' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── DOCTOR EFFICIENCY ──────────────────────────────────────────────

// trackDoctorConsultation
router.post('/doctor-consultation', authenticate, (req, res) => {
  try {
    const { doctorId, patientId, startTime, endTime } = req.body;
    const db = getDb();
    const duration = endTime - startTime;
    db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), 'doctor', doctorId, 'CONSULTATION', Date.now(), JSON.stringify({ patientId, startTime, endTime, durationMs: duration }), req.user.id);
    res.json({ message: 'Consultation tracked', durationMs: duration, durationMinutes: Math.round(duration / 60000) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getDoctorAverageConsultTime
router.get('/doctor-avg-consult/:doctorId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const events = db.prepare(`SELECT metadata FROM event_log WHERE entity_type='doctor' AND entity_id=? AND event_type='CONSULTATION'`).all(req.params.doctorId);
    if (!events.length) return res.json({ avgConsultTimeMs: null, consultations: 0 });
    const durations = events.map(e => JSON.parse(e.metadata).durationMs).filter(Boolean);
    const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
    res.json({ doctorId: req.params.doctorId, avgConsultTimeMs: avg, avgConsultMinutes: Math.round(avg / 60000), totalConsultations: durations.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getDoctorUtilizationRate
router.get('/doctor-utilization/:doctorId', authenticate, (req, res) => {
  try {
    const { date } = req.query;
    const db = getDb();
    const targetDate = date || new Date().toISOString().split('T')[0];

    const completed = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE doctor_id=? AND date=? AND status='completed'`).get(req.params.doctorId, targetDate);
    const total = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE doctor_id=? AND date=? AND status NOT IN ('cancelled','no_show')`).get(req.params.doctorId, targetDate);

    const utilizationRate = total.count > 0 ? Math.round(completed.count / total.count * 100) : 0;
    res.json({ doctorId: req.params.doctorId, date: targetDate, completedAppointments: completed.count, scheduledAppointments: total.count, utilizationRate: `${utilizationRate}%` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── APPOINTMENT ANALYTICS ─────────────────────────────────────────

// calculateAppointmentDelay
router.get('/appointment-delay/:appointmentId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const appt = db.prepare('SELECT * FROM appointments WHERE id=?').get(req.params.appointmentId);
    if (!appt) return res.status(404).json({ error: 'Not found' });

    const started = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='appointment' AND entity_id=? AND event_type='STARTED' ORDER BY timestamp DESC LIMIT 1`).get(req.params.appointmentId);
    if (!started) return res.json({ delay: null, message: 'Appointment not yet started' });

    const scheduled = new Date(`${appt.date}T${appt.time}`).getTime();
    const delay = started.timestamp - scheduled;
    res.json({ appointmentId: req.params.appointmentId, scheduledTime: scheduled, actualStartTime: started.timestamp, delayMs: delay, delayMinutes: Math.round(delay / 60000), onTime: delay <= 0 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getNoShowRate
router.get('/no-show-rate/:doctorId', authenticate, (req, res) => {
  try {
    const { from, to } = req.query;
    const db = getDb();
    const fromTs = from || '1970-01-01';
    const toTs = to || '2100-01-01';
    const total = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE doctor_id=? AND date BETWEEN ? AND ?`).get(req.params.doctorId, fromTs, toTs);
    const noShows = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE doctor_id=? AND date BETWEEN ? AND ? AND status='no_show'`).get(req.params.doctorId, fromTs, toTs);
    res.json({ doctorId: req.params.doctorId, totalAppointments: total.count, noShows: noShows.count, noShowRate: total.count > 0 ? `${Math.round(noShows.count / total.count * 100)}%` : '0%' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── SURGERY TRACKING ───────────────────────────────────────────────

// Surgery event logging
router.post('/surgery-event', authenticate, (req, res) => {
  try {
    const { surgeryId, eventType, metadata } = req.body;
    const validEvents = ['SURGERY_SCHEDULED','PATIENT_PREPPED','SURGERY_STARTED','SURGERY_ENDED','RECOVERY_STARTED','RECOVERY_COMPLETED'];
    if (!validEvents.includes(eventType)) return res.status(400).json({ error: 'Invalid event' });
    const db = getDb();
    db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
    ).run(uuidv4(), 'surgery', surgeryId, eventType, Date.now(), JSON.stringify(metadata || {}), req.user.id);
    res.json({ message: `${eventType} logged` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// calculateSurgeryDuration
router.get('/surgery-duration/:surgeryId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const events = db.prepare(`SELECT event_type, timestamp FROM event_log WHERE entity_type='surgery' AND entity_id=? ORDER BY timestamp`).all(req.params.surgeryId);
    const get = (type) => events.find(e => e.event_type === type)?.timestamp;
    const prepped = get('PATIENT_PREPPED');
    const started = get('SURGERY_STARTED');
    const ended = get('SURGERY_ENDED');
    const recoveryStart = get('RECOVERY_STARTED');
    const recoveryEnd = get('RECOVERY_COMPLETED');
    res.json({
      surgeryId: req.params.surgeryId,
      prepTimeMs: started && prepped ? started - prepped : null,
      surgeryTimeMs: ended && started ? ended - started : null,
      recoveryTimeMs: recoveryEnd && recoveryStart ? recoveryEnd - recoveryStart : null,
      totalTimeMs: recoveryEnd && prepped ? recoveryEnd - prepped : null
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── BED MANAGEMENT TIME ────────────────────────────────────────────

// calculateBedTurnoverTime
router.get('/bed-turnover/:roomId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const events = db.prepare(`SELECT event_type, timestamp FROM event_log WHERE entity_type='bed' AND entity_id=? ORDER BY timestamp DESC LIMIT 10`).all(req.params.roomId);
    const released = events.find(e => e.event_type === 'BED_RELEASED');
    const ready = events.find(e => e.event_type === 'BED_READY');
    if (!released || !ready || ready.timestamp < released.timestamp) return res.json({ turnoverTimeMs: null, message: 'Insufficient events' });
    const turnover = ready.timestamp - released.timestamp;
    res.json({ roomId: req.params.roomId, turnoverTimeMs: turnover, turnoverMinutes: Math.round(turnover / 60000) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── ADVANCED ANALYTICS ─────────────────────────────────────────────

// getPeakHours
router.get('/peak-hours/:departmentId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const appts = db.prepare(`SELECT a.time FROM appointments a LEFT JOIN doctors d ON a.doctor_id=d.id WHERE d.department_id=? AND a.status != 'cancelled'`).all(req.params.departmentId);
    const hourCounts = {};
    for (const a of appts) {
      const hour = a.time.split(':')[0];
      hourCounts[hour] = (hourCounts[hour] || 0) + 1;
    }
    const sorted = Object.entries(hourCounts).sort((a, b) => b[1] - a[1]).map(([hour, count]) => ({ hour: `${hour}:00`, count }));
    res.json({ departmentId: req.params.departmentId, peakHours: sorted });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getResourceUtilization
router.get('/resource-utilization', authenticate, (req, res) => {
  try {
    const db = getDb();
    const totalDoctors = db.prepare(`SELECT COUNT(*) as count FROM doctors WHERE is_active=1`).get().count;
    const today = new Date().toISOString().split('T')[0];
    const doctorsWithAppts = db.prepare(`SELECT COUNT(DISTINCT doctor_id) as count FROM appointments WHERE date=? AND status NOT IN ('cancelled','no_show')`).get(today).count;

    const totalBeds = db.prepare(`SELECT COUNT(*) as count FROM beds`).get().count;
    const occupiedBeds = db.prepare(`SELECT COUNT(*) as count FROM beds WHERE status='occupied'`).get().count;

    const pendingLabs = db.prepare(`SELECT COUNT(*) as count FROM lab_tests WHERE status != 'completed'`).get().count;

    res.json({
      date: today,
      doctors: { total: totalDoctors, active: doctorsWithAppts, utilizationRate: totalDoctors > 0 ? `${Math.round(doctorsWithAppts / totalDoctors * 100)}%` : '0%' },
      beds: { total: totalBeds, occupied: occupiedBeds, available: totalBeds - occupiedBeds, occupancyRate: totalBeds > 0 ? `${Math.round(occupiedBeds / totalBeds * 100)}%` : '0%' },
      lab: { pendingTests: pendingLabs }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// generateOperationalEfficiencyReport
router.get('/efficiency-report', authenticate, (req, res) => {
  try {
    const { from, to } = req.query;
    const fromTs = Number(from) || (Date.now() - 30 * 24 * 3600 * 1000);
    const toTs = Number(to) || Date.now();
    const db = getDb();

    const totalAppts = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE created_at BETWEEN ? AND ?`).get(fromTs, toTs).count;
    const completedAppts = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE created_at BETWEEN ? AND ? AND status='completed'`).get(fromTs, toTs).count;
    const noShows = db.prepare(`SELECT COUNT(*) as count FROM appointments WHERE created_at BETWEEN ? AND ? AND status='no_show'`).get(fromTs, toTs).count;

    const revenue = db.prepare(`SELECT SUM(paid_amount) as total FROM bills WHERE created_at BETWEEN ? AND ?`).get(fromTs, toTs).total || 0;
    const admissions = db.prepare(`SELECT COUNT(*) as count FROM admissions WHERE created_at BETWEEN ? AND ?`).get(fromTs, toTs).count;
    const discharges = db.prepare(`SELECT COUNT(*) as count FROM admissions WHERE discharge_time BETWEEN ? AND ?`).get(fromTs, toTs).count;

    const emergencies = db.prepare(`SELECT COUNT(*) as count FROM emergency_cases WHERE created_at BETWEEN ? AND ?`).get(fromTs, toTs).count;

    res.json({
      period: { from: fromTs, to: toTs },
      appointments: { total: totalAppts, completed: completedAppts, noShows, completionRate: totalAppts > 0 ? `${Math.round(completedAppts / totalAppts * 100)}%` : '0%' },
      ipd: { admissions, discharges },
      emergency: { totalCases: emergencies },
      financials: { totalCollected: revenue }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getLiveWaitTime
router.get('/live-wait/:departmentId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const waiting = db.prepare(`SELECT COUNT(*) as count FROM appointments a LEFT JOIN doctors d ON a.doctor_id=d.id WHERE d.department_id=? AND a.date=? AND a.status='arrived'`).get(req.params.departmentId, new Date().toISOString().split('T')[0]).count;
    res.json({ departmentId: req.params.departmentId, patientsWaiting: waiting, estimatedWaitMinutes: waiting * 15 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getCurrentQueueLength
router.get('/queue-length', authenticate, (req, res) => {
  try {
    const db = getDb();
    const today = new Date().toISOString().split('T')[0];
    const queue = db.prepare(`SELECT d.department_id, dep.name as dept_name, COUNT(*) as waiting FROM appointments a LEFT JOIN doctors d ON a.doctor_id=d.id LEFT JOIN departments dep ON d.department_id=dep.id WHERE a.date=? AND a.status='arrived' GROUP BY d.department_id`).all(today);
    res.json({ date: today, queueByDepartment: queue, totalWaiting: queue.reduce((s, q) => s + q.waiting, 0) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// triggerDelayAlerts
router.get('/delay-alerts', authenticate, (req, res) => {
  try {
    const { emergencyThresholdMin = 30, surgeryThresholdMin = 60 } = req.query;
    const db = getDb();
    const now = Date.now();
    const alerts = [];

    // Emergency delays
    const activeEmergencies = db.prepare(`SELECT * FROM emergency_cases WHERE status='active'`).all();
    for (const e of activeEmergencies) {
      const treated = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='emergency' AND entity_id=? AND event_type='TREATMENT_STARTED'`).get(e.id);
      if (!treated) {
        const waitMs = now - e.created_at;
        if (waitMs > emergencyThresholdMin * 60000) {
          alerts.push({ type: 'EMERGENCY_DELAY', caseId: e.id, patientName: e.patient_name, severity: e.severity, waitMinutes: Math.round(waitMs / 60000) });
        }
      }
    }

    // Active admissions without movement
    const staleAdmissions = db.prepare(`SELECT a.*, p.name as patient_name FROM admissions a LEFT JOIN patients p ON a.patient_id=p.id WHERE a.status='admitted' AND a.admit_time < ?`).all(now - 24 * 3600 * 1000);
    for (const a of staleAdmissions) {
      alerts.push({ type: 'LONG_STAY_ALERT', admissionId: a.id, patientName: a.patient_name, stayHours: Math.round((now - a.admit_time) / 3600000) });
    }

    res.json({ alertCount: alerts.length, alerts });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
