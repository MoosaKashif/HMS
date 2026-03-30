const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

function logEvent(db, entityType, entityId, eventType, metadata, userId) {
  db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
  ).run(uuidv4(), entityType, entityId, eventType, Date.now(), JSON.stringify(metadata || {}), userId || null);
}

// ── IPD ──────────────────────────────────────────────────────────

// admitPatient
router.post('/admit', authenticate, (req, res) => {
  try {
    const { patientId, departmentId, doctorId, roomType, bedId } = req.body;
    if (!patientId || !doctorId) return res.status(400).json({ error: 'patientId and doctorId required' });
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO admissions (id,patient_id,department_id,doctor_id,bed_id,room_type,status,admit_time,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(id, patientId, departmentId || null, doctorId, bedId || null, roomType || null, 'admitted', now, now, now);

    if (bedId) {
      db.prepare(`UPDATE beds SET status='occupied', patient_id=?, updated_at=? WHERE id=?`).run(patientId, now, bedId);
      logEvent(db, 'bed', bedId, 'BED_ASSIGNED', { patientId, admissionId: id }, req.user.id);
    }

    logEvent(db, 'admission', id, 'PATIENT_ADMITTED', { patientId }, req.user.id);
    res.status(201).json({ admissionId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// transferPatient
router.patch('/admission/:id/transfer', authenticate, (req, res) => {
  try {
    const { newBedId } = req.body;
    const db = getDb();
    const admission = db.prepare('SELECT * FROM admissions WHERE id=?').get(req.params.id);
    if (!admission) return res.status(404).json({ error: 'Admission not found' });

    // Release old bed
    if (admission.bed_id) {
      db.prepare(`UPDATE beds SET status='cleaning', patient_id=NULL, updated_at=? WHERE id=?`).run(Date.now(), admission.bed_id);
      logEvent(db, 'bed', admission.bed_id, 'BED_RELEASED', { admissionId: req.params.id }, req.user.id);
    }

    db.prepare('UPDATE admissions SET bed_id=?, status=?, updated_at=? WHERE id=?').run(newBedId, 'admitted', Date.now(), req.params.id);
    db.prepare(`UPDATE beds SET status='occupied', patient_id=?, updated_at=? WHERE id=?`).run(admission.patient_id, Date.now(), newBedId);
    logEvent(db, 'admission', req.params.id, 'PATIENT_TRANSFERRED', { newBedId }, req.user.id);
    res.json({ message: 'Patient transferred' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// dischargePatient
router.patch('/admission/:id/discharge', authenticate, (req, res) => {
  try {
    const { dischargeSummary } = req.body;
    const db = getDb();
    const admission = db.prepare('SELECT * FROM admissions WHERE id=?').get(req.params.id);
    if (!admission) return res.status(404).json({ error: 'Admission not found' });

    const now = Date.now();
    db.prepare(`UPDATE admissions SET status='discharged', discharge_time=?, discharge_summary=?, updated_at=? WHERE id=?`
    ).run(now, dischargeSummary || null, now, req.params.id);

    if (admission.bed_id) {
      db.prepare(`UPDATE beds SET status='cleaning', patient_id=NULL, updated_at=? WHERE id=?`).run(now, admission.bed_id);
      logEvent(db, 'bed', admission.bed_id, 'BED_RELEASED', {}, req.user.id);
    }

    logEvent(db, 'admission', req.params.id, 'PATIENT_DISCHARGED', {}, req.user.id);
    const stayDuration = now - admission.admit_time;
    res.json({ message: 'Patient discharged', stayDurationMs: stayDuration, dischargeSummary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getAdmissionDetails
router.get('/admission/:id', authenticate, (req, res) => {
  try {
    const db = getDb();
    const admission = db.prepare(`SELECT a.*, p.name as patient_name, d.name as doctor_name, dep.name as dept_name FROM admissions a LEFT JOIN patients p ON a.patient_id=p.id LEFT JOIN doctors d ON a.doctor_id=d.id LEFT JOIN departments dep ON a.department_id=dep.id WHERE a.id=?`).get(req.params.id);
    if (!admission) return res.status(404).json({ error: 'Not found' });
    res.json(admission);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Active admissions
router.get('/admissions/active', authenticate, (req, res) => {
  try {
    const db = getDb();
    const admissions = db.prepare(`SELECT a.*, p.name as patient_name, d.name as doctor_name FROM admissions a LEFT JOIN patients p ON a.patient_id=p.id LEFT JOIN doctors d ON a.doctor_id=d.id WHERE a.status='admitted' ORDER BY a.admit_time DESC`).all();
    res.json(admissions);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
