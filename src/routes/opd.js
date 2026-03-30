const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// createOPDVisit
router.post('/visit', authenticate, (req, res) => {
  try {
    const { patientId, doctorId, symptoms } = req.body;
    if (!patientId || !doctorId) return res.status(400).json({ error: 'patientId and doctorId required' });
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO opd_visits (id,patient_id,doctor_id,symptoms,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`
    ).run(id, patientId, doctorId, symptoms || null, 'open', now, now);
    res.status(201).json({ visitId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// addDiagnosis
router.patch('/visit/:visitId/diagnosis', authenticate, (req, res) => {
  try {
    const { diagnosis } = req.body;
    const db = getDb();
    db.prepare('UPDATE opd_visits SET diagnosis=?, updated_at=? WHERE id=?').run(diagnosis, Date.now(), req.params.visitId);
    res.json({ message: 'Diagnosis added' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// addPrescription
router.post('/visit/:visitId/prescription', authenticate, (req, res) => {
  try {
    const { medicines, instructions } = req.body;
    const db = getDb();
    const visit = db.prepare('SELECT patient_id FROM opd_visits WHERE id=?').get(req.params.visitId);
    if (!visit) return res.status(404).json({ error: 'Visit not found' });

    const id = uuidv4();
    db.prepare(`INSERT INTO prescriptions (id,visit_id,patient_id,medicines,instructions,created_at) VALUES (?,?,?,?,?,?)`
    ).run(id, req.params.visitId, visit.patient_id, JSON.stringify(medicines), instructions || null, Date.now());
    res.status(201).json({ prescriptionId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getVisitDetails
router.get('/visit/:visitId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const visit = db.prepare(`SELECT v.*, p.name as patient_name, d.name as doctor_name FROM opd_visits v LEFT JOIN patients p ON v.patient_id=p.id LEFT JOIN doctors d ON v.doctor_id=d.id WHERE v.id=?`).get(req.params.visitId);
    if (!visit) return res.status(404).json({ error: 'Visit not found' });
    const prescriptions = db.prepare('SELECT * FROM prescriptions WHERE visit_id=?').all(req.params.visitId);
    res.json({ ...visit, prescriptions: prescriptions.map(p => ({ ...p, medicines: JSON.parse(p.medicines || '[]') })) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getVisitsByPatient
router.get('/patient/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const visits = db.prepare(`SELECT v.*, d.name as doctor_name FROM opd_visits v LEFT JOIN doctors d ON v.doctor_id=d.id WHERE v.patient_id=? ORDER BY v.created_at DESC`).all(req.params.patientId);
    res.json(visits);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Complete visit
router.patch('/visit/:visitId/complete', authenticate, (req, res) => {
  try {
    const db = getDb();
    db.prepare(`UPDATE opd_visits SET status='completed', updated_at=? WHERE id=?`).run(Date.now(), req.params.visitId);
    res.json({ message: 'Visit completed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
