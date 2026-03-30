const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

function logEvent(db, entityId, eventType, meta, userId) {
  db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
  ).run(uuidv4(), 'lab_test', entityId, eventType, Date.now(), JSON.stringify(meta || {}), userId || null);
}

// createLabTest
router.post('/', authenticate, (req, res) => {
  try {
    const { patientId, testType, doctorId } = req.body;
    if (!patientId || !testType) return res.status(400).json({ error: 'patientId and testType required' });
    const db = getDb();
    const id = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO lab_tests (id,patient_id,doctor_id,test_type,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`
    ).run(id, patientId, doctorId || null, testType, 'ordered', now, now);
    logEvent(db, id, 'TEST_ORDERED', { patientId, testType }, req.user.id);
    res.status(201).json({ testId: id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Update status with event logging
router.patch('/:id/status', authenticate, authorize('lab_tech','admin'), (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = { 
      sample_collected: 'SAMPLE_COLLECTED',
      processing: 'PROCESSING_STARTED',
      completed: 'RESULT_READY'
    };
    if (!validStatuses[status]) return res.status(400).json({ error: 'Invalid status' });

    const db = getDb();
    db.prepare('UPDATE lab_tests SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), req.params.id);
    logEvent(db, req.params.id, validStatuses[status], {}, req.user.id);
    res.json({ message: `Status updated to ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// updateLabResult
router.patch('/:id/results', authenticate, authorize('lab_tech','admin'), (req, res) => {
  try {
    const { results, notes } = req.body;
    const db = getDb();
    db.prepare(`UPDATE lab_tests SET results=?, notes=?, status='completed', updated_at=? WHERE id=?`).run(results, notes || null, Date.now(), req.params.id);
    logEvent(db, req.params.id, 'RESULT_READY', {}, req.user.id);
    res.json({ message: 'Results updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getLabResults by patient
router.get('/patient/:patientId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const tests = db.prepare(`SELECT t.*, d.name as doctor_name FROM lab_tests t LEFT JOIN doctors d ON t.doctor_id=d.id WHERE t.patient_id=? ORDER BY t.created_at DESC`).all(req.params.patientId);
    res.json(tests);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// listLabTests with filters
router.get('/', authenticate, (req, res) => {
  try {
    const { status, testType } = req.query;
    const db = getDb();
    let q = `SELECT t.*, p.name as patient_name, d.name as doctor_name FROM lab_tests t LEFT JOIN patients p ON t.patient_id=p.id LEFT JOIN doctors d ON t.doctor_id=d.id WHERE 1=1`;
    const params = [];
    if (status) { q += ' AND t.status=?'; params.push(status); }
    if (testType) { q += ' AND t.test_type LIKE ?'; params.push(`%${testType}%`); }
    res.json(db.prepare(q + ' ORDER BY t.created_at DESC').all(...params));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// calculateLabTurnaroundTime
router.get('/:id/tat', authenticate, (req, res) => {
  try {
    const db = getDb();
    const events = db.prepare(`SELECT event_type, timestamp FROM event_log WHERE entity_type='lab_test' AND entity_id=? ORDER BY timestamp`).all(req.params.id);

    const getTs = (type) => events.find(e => e.event_type === type)?.timestamp;
    const ordered = getTs('TEST_ORDERED');
    const collected = getTs('SAMPLE_COLLECTED');
    const processing = getTs('PROCESSING_STARTED');
    const ready = getTs('RESULT_READY');

    res.json({
      testId: req.params.id,
      collectionDelay: collected && ordered ? collected - ordered : null,
      processingTime: ready && processing ? ready - processing : null,
      totalTAT: ready && ordered ? ready - ordered : null,
      events
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getDelayedLabTests
router.get('/delayed/:thresholdMinutes', authenticate, (req, res) => {
  try {
    const threshold = parseInt(req.params.thresholdMinutes) * 60 * 1000;
    const db = getDb();
    const pending = db.prepare(`SELECT t.*, p.name as patient_name FROM lab_tests t LEFT JOIN patients p ON t.patient_id=p.id WHERE t.status != 'completed'`).all();
    const now = Date.now();
    const delayed = pending.filter(t => (now - t.created_at) > threshold);
    res.json({ thresholdMinutes: req.params.thresholdMinutes, delayedCount: delayed.length, tests: delayed });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
