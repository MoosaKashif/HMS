const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../utils/initDb');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

function logEvent(db, entityId, eventType, metadata, userId) {
  db.prepare(`INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)`
  ).run(uuidv4(), 'bed', entityId, eventType, Date.now(), JSON.stringify(metadata || {}), userId || null);
}

// addRoom
router.post('/rooms', authenticate, authorize('admin'), (req, res) => {
  try {
    const { roomNumber, type, departmentId, totalBeds } = req.body;
    const db = getDb();
    const roomId = uuidv4();
    const now = Date.now();
    db.prepare(`INSERT INTO rooms (id,room_number,type,department_id,total_beds,created_at) VALUES (?,?,?,?,?,?)`
    ).run(roomId, roomNumber, type, departmentId || null, totalBeds || 1, now);

    // Auto-create beds
    const count = totalBeds || 1;
    const stmt = db.prepare(`INSERT INTO beds (id,room_id,bed_number,status,updated_at) VALUES (?,?,?,?,?)`);
    for (let i = 1; i <= count; i++) {
      stmt.run(uuidv4(), roomId, `${roomNumber}-B${i}`, 'available', now);
    }
    res.status(201).json({ roomId, bedsCreated: count });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// assignBed
router.patch('/:bedId/assign', authenticate, (req, res) => {
  try {
    const { patientId } = req.body;
    const db = getDb();
    const bed = db.prepare('SELECT * FROM beds WHERE id=?').get(req.params.bedId);
    if (!bed) return res.status(404).json({ error: 'Bed not found' });
    if (bed.status === 'occupied') return res.status(409).json({ error: 'Bed already occupied' });

    const now = Date.now();
    db.prepare(`UPDATE beds SET status='occupied', patient_id=?, updated_at=? WHERE id=?`).run(patientId, now, req.params.bedId);
    logEvent(db, req.params.bedId, 'BED_ASSIGNED', { patientId }, req.user.id);
    res.json({ message: 'Bed assigned' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// releaseBed
router.patch('/:bedId/release', authenticate, (req, res) => {
  try {
    const db = getDb();
    const now = Date.now();
    db.prepare(`UPDATE beds SET status='cleaning', patient_id=NULL, updated_at=? WHERE id=?`).run(now, req.params.bedId);
    logEvent(db, req.params.bedId, 'BED_RELEASED', {}, req.user.id);
    res.json({ message: 'Bed released, marked for cleaning' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Mark bed ready
router.patch('/:bedId/ready', authenticate, (req, res) => {
  try {
    const db = getDb();
    db.prepare(`UPDATE beds SET status='available', updated_at=? WHERE id=?`).run(Date.now(), req.params.bedId);
    logEvent(db, req.params.bedId, 'BED_READY', {}, req.user.id);
    res.json({ message: 'Bed marked ready' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getAvailableBeds
router.get('/available', authenticate, (req, res) => {
  try {
    const { departmentId } = req.query;
    const db = getDb();
    let q = `SELECT b.*, r.room_number, r.type as room_type, dep.name as dept_name FROM beds b LEFT JOIN rooms r ON b.room_id=r.id LEFT JOIN departments dep ON r.department_id=dep.id WHERE b.status='available'`;
    const params = [];
    if (departmentId) { q += ' AND r.department_id=?'; params.push(departmentId); }
    res.json(db.prepare(q).all(...params));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// getRoomStatus
router.get('/rooms/:roomId', authenticate, (req, res) => {
  try {
    const db = getDb();
    const room = db.prepare('SELECT * FROM rooms WHERE id=?').get(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    const beds = db.prepare(`SELECT b.*, p.name as patient_name FROM beds b LEFT JOIN patients p ON b.patient_id=p.id WHERE b.room_id=?`).all(req.params.roomId);
    const occupied = beds.filter(b => b.status === 'occupied').length;
    res.json({ ...room, beds, occupancyRate: `${Math.round(occupied / beds.length * 100)}%` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// All rooms
router.get('/rooms', authenticate, (req, res) => {
  try {
    const db = getDb();
    const rooms = db.prepare(`SELECT r.*, dep.name as dept_name, (SELECT COUNT(*) FROM beds WHERE room_id=r.id AND status='available') as available_beds FROM rooms r LEFT JOIN departments dep ON r.department_id=dep.id`).all();
    res.json(rooms);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
