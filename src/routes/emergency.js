const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

function logEvent(db, entityId, eventType, meta, userId) {
  db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
  ).run(uuidv4(), 'emergency', entityId, eventType, Date.now(), JSON.stringify(meta || {}), userId || null);
}

// registerEmergencyCase
router.post('/', authenticate, (req, res) => {
  try {
    const { patientName, patientAge, patientGender, contact, severity, chiefComplaint } = req.body;
    if (!patientName || !severity) return res.status(400).json({ error: 'patientName and severity required' });
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO emergency_cases (id,patient_name,patient_age,patient_gender,contact,severity,chief_complaint,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(id, patientName, patientAge || null, patientGender || null, contact || null, severity, chiefComplaint || null, 'active', now, now);
    logEvent(db, id, 'PATIENT_ARRIVED', { severity }, req.user.id);
    res.status(201).json({ caseId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Log triage events
router.post('/:caseId/event', authenticate, (req, res) => {
  try {
    const { eventType, metadata } = req.body;
    const validEvents = ['TRIAGE_STARTED','TRIAGE_COMPLETED','DOCTOR_ASSIGNED','TREATMENT_STARTED','TREATMENT_COMPLETED'];
    if (!validEvents.includes(eventType)) return res.status(400).json({ error: 'Invalid event type' });
    const db = getDb();
    logEvent(db, req.params.caseId, eventType, metadata || {}, req.user.id);
    res.json({ message: `Event ${eventType} logged` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// assignEmergencyDoctor
router.patch('/:caseId/assign-doctor', authenticate, (req, res) => {
  try {
    const { doctorId } = req.body;
    const db = getDb();
    db.prepare('UPDATE emergency_cases SET assigned_doctor_id=?, updated_at=? WHERE id=?').run(doctorId, Date.now(), req.params.caseId);
    logEvent(db, req.params.caseId, 'DOCTOR_ASSIGNED', { doctorId }, req.user.id);
    res.json({ message: 'Doctor assigned' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// updateEmergencyStatus
router.patch('/:caseId/status', authenticate, (req, res) => {
  try {
    const { status } = req.body;
    const db = getDb();
    db.prepare('UPDATE emergency_cases SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), req.params.caseId);
    res.json({ message: 'Status updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// calculateEmergencyResponseTime
router.get('/:caseId/response-time', authenticate, (req, res) => {
  try {
    const db = getDb();
    const events = db.prepare(`SELECT event_type, timestamp FROM event_log WHERE entity_type='emergency' AND entity_id=? ORDER BY timestamp`).all(req.params.caseId);

    const getTs = (type) => events.find(e => e.event_type === type)?.timestamp;

    const arrived = getTs('PATIENT_ARRIVED');
    const triageStart = getTs('TRIAGE_STARTED');
    const triageEnd = getTs('TRIAGE_COMPLETED');
    const doctorAssigned = getTs('DOCTOR_ASSIGNED');
    const treatmentStart = getTs('TREATMENT_STARTED');
    const treatmentEnd = getTs('TREATMENT_COMPLETED');

    res.json({
      caseId: req.params.caseId,
      arrivalToTriageTime: triageStart && arrived ? triageStart - arrived : null,
      triageToDoctorTime: doctorAssigned && triageEnd ? doctorAssigned - triageEnd : null,
      doctorToTreatmentTime: treatmentStart && doctorAssigned ? treatmentStart - doctorAssigned : null,
      totalResponseTime: treatmentEnd && arrived ? treatmentEnd - arrived : null,
      events
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getEmergencyWaitTimeStats
router.get('/stats/wait-times', authenticate, (req, res) => {
  try {
    const { from, to } = req.query;
    const db = getDb();
    const cases = db.prepare(`SELECT id FROM emergency_cases WHERE created_at BETWEEN ? AND ?`).all(from || 0, to || Date.now());

    const times = [];
    for (const c of cases) {
      const arrived = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='emergency' AND entity_id=? AND event_type='PATIENT_ARRIVED'`).get(c.id);
      const treated = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='emergency' AND entity_id=? AND event_type='TREATMENT_STARTED'`).get(c.id);
      if (arrived && treated) times.push(treated.timestamp - arrived.timestamp);
    }

    if (!times.length) return res.json({ avgWaitTime: null, maxWaitTime: null, minWaitTime: null });
    res.json({
      avgWaitTime: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
      maxWaitTime: Math.max(...times),
      minWaitTime: Math.min(...times),
      unit: 'milliseconds'
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// flagDelayedEmergencyCases
router.get('/delayed/:thresholdMinutes', authenticate, (req, res) => {
  try {
    const thresholdMs = parseInt(req.params.thresholdMinutes) * 60 * 1000;
    const db = getDb();
    const active = db.prepare(`SELECT e.*, d.name as doctor_name FROM emergency_cases e LEFT JOIN doctors d ON e.assigned_doctor_id=d.id WHERE e.status='active'`).all();

    const delayed = [];
    for (const c of active) {
      const treatmentStart = db.prepare(`SELECT timestamp FROM event_log WHERE entity_type='emergency' AND entity_id=? AND event_type='TREATMENT_STARTED'`).get(c.id);
      if (!treatmentStart) {
        const waitTime = Date.now() - c.created_at;
        if (waitTime > thresholdMs) delayed.push({ ...c, waitTimeMs: waitTime });
      }
    }
    res.json({ thresholdMinutes: req.params.thresholdMinutes, delayedCount: delayed.length, cases: delayed });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// List all active emergencies
router.get('/', authenticate, (req, res) => {
  try {
    const db = getDb();
    const cases = db.prepare(`SELECT e.*, d.name as doctor_name FROM emergency_cases e LEFT JOIN doctors d ON e.assigned_doctor_id=d.id ORDER BY CASE e.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, e.created_at ASC`).all();
    res.json(cases);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
