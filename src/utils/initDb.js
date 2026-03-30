const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.join(__dirname, '../../database/hms.db');
const SCHEMA_PATH = path.join(__dirname, '../../database/schema.sql');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

async function initDb() {
  const database = getDb();
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');

  const statements = schema
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0 && !s.startsWith('--'));

  for (const stmt of statements) {
    try {
      database.exec(stmt);
    } catch (e) {
      if (!e.message.includes('already exists')) {
        console.error('Schema error:', e.message);
      }
    }
  }

  const existing = database.prepare('SELECT id FROM users WHERE email = ?').get('admin@hospital.com');
  if (!existing) {
    const now = Date.now();
    const hash = await bcrypt.hash('Admin@123', 12);
    database.prepare(`
      INSERT INTO users (id, name, email, phone, password_hash, role, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(uuidv4(), 'System Admin', 'admin@hospital.com', '0000000000', hash, 'admin', now, now);
    console.log('✅ Default admin created: admin@hospital.com / Admin@123');
  }

  const deptCount = database.prepare('SELECT COUNT(*) as c FROM departments').get().c;
  if (deptCount === 0) {
    await seedDemoData(database);
    console.log('✅ Demo data seeded');
  }

  console.log('✅ Database initialized at', DB_PATH);
}

async function seedDemoData(db) {
  const now = Date.now();
  const day = 86400000;

  // ── Departments ───────────────────────────────────────────────
  const depts = [
    { id: uuidv4(), name: 'Ophthalmology',    description: 'Eye care and vision' },
    { id: uuidv4(), name: 'Cardiology',        description: 'Heart and cardiovascular' },
    { id: uuidv4(), name: 'Orthopedics',       description: 'Bones, joints and muscles' },
    { id: uuidv4(), name: 'General Medicine',  description: 'General outpatient care' },
    { id: uuidv4(), name: 'Emergency',         description: 'Emergency and trauma' },
  ];
  const deptStmt = db.prepare('INSERT INTO departments (id,name,description,created_at,updated_at) VALUES (?,?,?,?,?)');
  for (const d of depts) deptStmt.run(d.id, d.name, d.description, now, now);
  const deptMap = {};
  for (const d of depts) deptMap[d.name] = d.id;

  // ── Doctors ───────────────────────────────────────────────────
  const doctors = [
    { id: uuidv4(), name: 'Dr. Abdullah Khan', specialization: 'Ophthalmologist',   dept: 'Ophthalmology',   fees: 1500 },
    { id: uuidv4(), name: 'Dr. Sana Mirza',     specialization: 'Cardiologist',       dept: 'Cardiology',      fees: 2000 },
    { id: uuidv4(), name: 'Dr. Usman Tariq',    specialization: 'Orthopedic Surgeon', dept: 'Orthopedics',     fees: 1800 },
    { id: uuidv4(), name: 'Dr. Ayesha Rauf',    specialization: 'General Physician',  dept: 'General Medicine',fees: 800  },
    { id: uuidv4(), name: 'Dr. Bilal Hussain',  specialization: 'Emergency Medicine', dept: 'Emergency',       fees: 1200 },
  ];
  const docStmt = db.prepare('INSERT INTO doctors (id,name,specialization,department_id,fees,is_active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)');
  for (const d of doctors) docStmt.run(d.id, d.name, d.specialization, deptMap[d.dept], d.fees, now, now);
  const docMap = {};
  for (const d of doctors) docMap[d.name] = d.id;

  // ── Doctor schedules ──────────────────────────────────────────
  const schedStmt = db.prepare('INSERT INTO doctor_schedules (id,doctor_id,day_of_week,start_time,end_time,slot_duration_minutes) VALUES (?,?,?,?,?,?)');
  for (const doc of doctors) {
    for (const day of ['Monday','Tuesday','Wednesday','Thursday','Friday']) {
      schedStmt.run(uuidv4(), doc.id, day, '09:00', '17:00', 30);
    }
  }

  // ── Patients ──────────────────────────────────────────────────
  const patients = [
    { id: uuidv4(), name: 'Ahmed Raza',    age: 34, gender: 'male',   phone: '03001234567', blood_group: 'B+',  address: 'House 12, Gulberg, Lahore' },
    { id: uuidv4(), name: 'Fatima Malik',  age: 27, gender: 'female', phone: '03111234567', blood_group: 'A+',  address: 'Street 5, DHA Phase 4, Lahore' },
    { id: uuidv4(), name: 'Zaid Hamid',    age: 55, gender: 'male',   phone: '03211234567', blood_group: 'O+',  address: 'Flat 3B, Johar Town, Lahore' },
    { id: uuidv4(), name: 'Sara Iqbal',    age: 42, gender: 'female', phone: '03311234567', blood_group: 'AB+', address: 'House 7, Model Town, Lahore' },
    { id: uuidv4(), name: 'Hassan Nawaz',  age: 19, gender: 'male',   phone: '03411234567', blood_group: 'O-',  address: 'Hostel Block C, LUMS, Lahore' },
    { id: uuidv4(), name: 'Nadia Farooq',  age: 61, gender: 'female', phone: '03501234567', blood_group: 'A-',  address: 'House 22, Cantt, Lahore' },
    { id: uuidv4(), name: 'Tariq Mehmood', age: 48, gender: 'male',   phone: '03601234567', blood_group: 'B-',  address: 'Shop 4, Anarkali, Lahore' },
  ];
  const patStmt = db.prepare('INSERT INTO patients (id,name,age,gender,phone,blood_group,address,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const p of patients) patStmt.run(p.id, p.name, p.age, p.gender, p.phone, p.blood_group, p.address, now, now);

  // ── Appointments ──────────────────────────────────────────────
  const today     = new Date().toISOString().split('T')[0];
  const tomorrow  = new Date(now + day).toISOString().split('T')[0];
  const yesterday = new Date(now - day).toISOString().split('T')[0];

  const appointments = [
    { id: uuidv4(), pid: patients[0].id, did: docMap['Dr. Abdullah Khan'], date: today,     time: '09:00', status: 'arrived',   notes: 'Blurry vision complaint' },
    { id: uuidv4(), pid: patients[1].id, did: docMap['Dr. Abdullah Khan'], date: today,     time: '09:30', status: 'booked',    notes: 'Routine eye checkup' },
    { id: uuidv4(), pid: patients[2].id, did: docMap['Dr. Sana Mirza'],    date: today,     time: '10:00', status: 'arrived',   notes: 'Chest pain followup' },
    { id: uuidv4(), pid: patients[3].id, did: docMap['Dr. Sana Mirza'],    date: tomorrow,  time: '11:00', status: 'booked',    notes: 'ECG review' },
    { id: uuidv4(), pid: patients[4].id, did: docMap['Dr. Usman Tariq'],   date: today,     time: '14:00', status: 'completed', notes: 'Knee pain' },
    { id: uuidv4(), pid: patients[5].id, did: docMap['Dr. Ayesha Rauf'],   date: yesterday, time: '10:00', status: 'completed', notes: 'Fever and cough' },
    { id: uuidv4(), pid: patients[6].id, did: docMap['Dr. Ayesha Rauf'],   date: today,     time: '15:00', status: 'booked',    notes: 'Diabetes management' },
  ];
  const apptStmt = db.prepare('INSERT INTO appointments (id,patient_id,doctor_id,date,time,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const a of appointments) apptStmt.run(a.id, a.pid, a.did, a.date, a.time, a.status, a.notes, now, now);

  // ── Rooms & Beds ──────────────────────────────────────────────
  const rooms = [
    { id: uuidv4(), number: 'W-101', type: 'general', dept: 'General Medicine', beds: 4 },
    { id: uuidv4(), number: 'W-102', type: 'general', dept: 'Cardiology',       beds: 3 },
    { id: uuidv4(), number: 'ICU-1', type: 'icu',     dept: 'Emergency',        beds: 2 },
    { id: uuidv4(), number: 'P-201', type: 'private', dept: 'Orthopedics',      beds: 1 },
  ];
  const roomStmt = db.prepare('INSERT INTO rooms (id,room_number,type,department_id,total_beds,created_at) VALUES (?,?,?,?,?,?)');
  const bedStmt  = db.prepare('INSERT INTO beds (id,room_id,bed_number,status,patient_id,updated_at) VALUES (?,?,?,?,?,?)');
  const bedIds = {};
  for (const r of rooms) {
    roomStmt.run(r.id, r.number, r.type, deptMap[r.dept], r.beds, now);
    for (let i = 1; i <= r.beds; i++) {
      const bid = uuidv4();
      const isOccupied = (r.number === 'W-101' && i <= 2);
      const pid = isOccupied ? (i === 1 ? patients[2].id : patients[5].id) : null;
      bedStmt.run(bid, r.id, `${r.number}-B${i}`, isOccupied ? 'occupied' : 'available', pid, now);
      if (!bedIds[r.number]) bedIds[r.number] = [];
      bedIds[r.number].push({ id: bid, occupied: isOccupied });
    }
  }

  // ── IPD Admissions ────────────────────────────────────────────
  const admissionIds = { zaid: uuidv4(), nadia: uuidv4() };
  const admStmt = db.prepare('INSERT INTO admissions (id,patient_id,department_id,doctor_id,bed_id,room_type,status,admit_time,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  admStmt.run(admissionIds.zaid,  patients[2].id, deptMap['Cardiology'],       docMap['Dr. Sana Mirza'],   bedIds['W-101'][0].id, 'general', 'admitted', now - 2*day, now, now);
  admStmt.run(admissionIds.nadia, patients[5].id, deptMap['General Medicine'], docMap['Dr. Ayesha Rauf'],  bedIds['W-101'][1].id, 'general', 'admitted', now - 1*day, now, now);

  // ── OPD Visits ────────────────────────────────────────────────
  const visitIds = { hassan: uuidv4(), nadia: uuidv4() };
  const visitStmt = db.prepare('INSERT INTO opd_visits (id,patient_id,doctor_id,symptoms,diagnosis,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
  visitStmt.run(visitIds.hassan, patients[4].id, docMap['Dr. Usman Tariq'], 'Knee pain, swelling after sports', 'Mild ligament strain', 'completed', now - day, now);
  visitStmt.run(visitIds.nadia,  patients[5].id, docMap['Dr. Ayesha Rauf'], 'Fever 101F, dry cough, fatigue',   'Viral upper respiratory infection', 'completed', now - 2*day, now);

  // Prescriptions
  const presIds = { hassan: uuidv4(), nadia: uuidv4() };
  const presStmt = db.prepare('INSERT INTO prescriptions (id,visit_id,patient_id,medicines,instructions,created_at) VALUES (?,?,?,?,?,?)');
  presStmt.run(presIds.hassan, visitIds.hassan, patients[4].id,
    JSON.stringify([{ name: 'Ibuprofen 400mg', dose: '1 tablet', frequency: 'Twice daily', duration: '5 days' }]),
    'Rest, ice pack on knee, avoid strenuous activity', now - day);
  presStmt.run(presIds.nadia, visitIds.nadia, patients[5].id,
    JSON.stringify([
      { name: 'Paracetamol 500mg', dose: '1 tablet', frequency: 'Three times daily', duration: '3 days' },
      { name: 'Amoxicillin 250mg', dose: '1 capsule', frequency: 'Twice daily', duration: '5 days' },
    ]),
    'Rest, plenty of fluids, return if fever persists beyond 3 days', now - 2*day);

  // ── Medicines ─────────────────────────────────────────────────
  const medicines = [
    { id: uuidv4(), name: 'Paracetamol 500mg',    stock: 500, price: 5,   category: 'Analgesic',    expiry: '2027-06-01' },
    { id: uuidv4(), name: 'Amoxicillin 250mg',    stock: 200, price: 15,  category: 'Antibiotic',   expiry: '2026-12-01' },
    { id: uuidv4(), name: 'Omeprazole 20mg',      stock: 300, price: 12,  category: 'Antacid',      expiry: '2027-01-01' },
    { id: uuidv4(), name: 'Metformin 500mg',      stock: 150, price: 8,   category: 'Antidiabetic', expiry: '2026-09-01' },
    { id: uuidv4(), name: 'Atorvastatin 10mg',    stock: 120, price: 25,  category: 'Statin',       expiry: '2027-03-01' },
    { id: uuidv4(), name: 'Tobramycin Eye Drops', stock: 50,  price: 180, category: 'Ophthalmic',   expiry: '2026-08-01' },
    { id: uuidv4(), name: 'Ibuprofen 400mg',      stock: 250, price: 10,  category: 'Analgesic',    expiry: '2027-04-01' },
    { id: uuidv4(), name: 'Aspirin 75mg',         stock: 18,  price: 6,   category: 'Antiplatelet', expiry: '2026-11-01' },
  ];
  const medStmt = db.prepare('INSERT INTO medicines (id,name,stock,price,expiry_date,category,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,?)');
  for (const m of medicines) medStmt.run(m.id, m.name, m.stock, m.price, m.expiry, m.category, now, now);
  const medMap = {};
  for (const m of medicines) medMap[m.name] = m.id;

  // ── Dispensing records ────────────────────────────────────────
  const dispStmt = db.prepare('INSERT INTO dispensing_records (id,patient_id,prescription_id,medicine_id,quantity,dispensed_by,dispensed_at) VALUES (?,?,?,?,?,?,?)');
  const adminUserId = db.prepare("SELECT id FROM users WHERE email='admin@hospital.com'").get()?.id || uuidv4();
  dispStmt.run(uuidv4(), patients[4].id, presIds.hassan, medMap['Ibuprofen 400mg'],   10, adminUserId, now - day);
  dispStmt.run(uuidv4(), patients[5].id, presIds.nadia,  medMap['Paracetamol 500mg'], 9,  adminUserId, now - 2*day);
  dispStmt.run(uuidv4(), patients[5].id, presIds.nadia,  medMap['Amoxicillin 250mg'], 10, adminUserId, now - 2*day);

  // ── Billing ───────────────────────────────────────────────────
  const billIds = {
    hassan: uuidv4(),
    nadia:  uuidv4(),
    zaid:   uuidv4(),
    ahmed:  uuidv4(),
  };

  const billStmt     = db.prepare('INSERT INTO bills (id,patient_id,admission_id,total_amount,paid_amount,discount_percentage,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const itemStmt     = db.prepare('INSERT INTO bill_items (id,bill_id,description,amount,category,created_at) VALUES (?,?,?,?,?,?)');
  const paymentStmt  = db.prepare('INSERT INTO payments (id,bill_id,method,amount,reference,processed_at,processed_by) VALUES (?,?,?,?,?,?,?)');

  // Hassan — OPD visit, fully paid
  billStmt.run(billIds.hassan, patients[4].id, null, 1800, 1800, 0, 'paid', now - day, now);
  itemStmt.run(uuidv4(), billIds.hassan, 'OPD Consultation - Dr. Usman Tariq', 1800, 'consultation', now - day);
  itemStmt.run(uuidv4(), billIds.hassan, 'Ibuprofen 400mg x10',                100,  'pharmacy',     now - day);
  db.prepare('UPDATE bills SET total_amount=1900 WHERE id=?').run(billIds.hassan);
  paymentStmt.run(uuidv4(), billIds.hassan, 'cash', 1900, null, now - day, adminUserId);
  db.prepare("UPDATE bills SET paid_amount=1900, status='paid' WHERE id=?").run(billIds.hassan);

  // Nadia — OPD + medicines, partially paid
  billStmt.run(billIds.nadia, patients[5].id, null, 0, 0, 0, 'pending', now - 2*day, now);
  itemStmt.run(uuidv4(), billIds.nadia, 'OPD Consultation - Dr. Ayesha Rauf', 800, 'consultation', now - 2*day);
  itemStmt.run(uuidv4(), billIds.nadia, 'Paracetamol 500mg x9',               45,  'pharmacy',     now - 2*day);
  itemStmt.run(uuidv4(), billIds.nadia, 'Amoxicillin 250mg x10',              150, 'pharmacy',     now - 2*day);
  db.prepare('UPDATE bills SET total_amount=995 WHERE id=?').run(billIds.nadia);
  paymentStmt.run(uuidv4(), billIds.nadia, 'cash', 500, null, now - 2*day, adminUserId);
  db.prepare("UPDATE bills SET paid_amount=500, status='partial' WHERE id=?").run(billIds.nadia);

  // Zaid — admitted, ongoing IPD bill, unpaid
  billStmt.run(billIds.zaid, patients[2].id, admissionIds.zaid, 0, 0, 0, 'pending', now - 2*day, now);
  itemStmt.run(uuidv4(), billIds.zaid, 'IPD Admission - Cardiology Ward',    5000, 'admission',    now - 2*day);
  itemStmt.run(uuidv4(), billIds.zaid, 'Room charges - General Ward x2 days', 2000, 'room',        now - 2*day);
  itemStmt.run(uuidv4(), billIds.zaid, 'ECG',                                 800,  'investigation', now - 2*day);
  itemStmt.run(uuidv4(), billIds.zaid, 'Atorvastatin 10mg x10',               250,  'pharmacy',     now - day);
  db.prepare('UPDATE bills SET total_amount=8050 WHERE id=?').run(billIds.zaid);

  // Ahmed — eye appointment, 10% senior discount, paid
  billStmt.run(billIds.ahmed, patients[0].id, null, 1500, 0, 10, 'pending', now, now);
  itemStmt.run(uuidv4(), billIds.ahmed, 'OPD Consultation - Dr. Abdullah Khan', 1500, 'consultation', now);
  itemStmt.run(uuidv4(), billIds.ahmed, 'Tobramycin Eye Drops x1',              180,  'pharmacy',     now);
  db.prepare('UPDATE bills SET total_amount=1680 WHERE id=?').run(billIds.ahmed);
  paymentStmt.run(uuidv4(), billIds.ahmed, 'card', 1512, 'TXN-20240330', now, adminUserId);
  db.prepare("UPDATE bills SET paid_amount=1512, status='paid' WHERE id=?").run(billIds.ahmed);

  // ── Lab tests ─────────────────────────────────────────────────
  const labStmt = db.prepare('INSERT INTO lab_tests (id,patient_id,doctor_id,test_type,status,results,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
  labStmt.run(uuidv4(), patients[2].id, docMap['Dr. Sana Mirza'],   'Lipid Profile',   'completed', 'LDL: 145 mg/dL (High), HDL: 38 mg/dL (Low), Total Cholesterol: 220 mg/dL', 'Patient advised lifestyle changes', now - 2*day, now);
  labStmt.run(uuidv4(), patients[2].id, docMap['Dr. Sana Mirza'],   'ECG',             'completed', 'Sinus rhythm, mild ST changes noted in leads V4-V6', null, now - day, now);
  labStmt.run(uuidv4(), patients[5].id, docMap['Dr. Ayesha Rauf'],  'CBC',             'completed', 'WBC: 11.2 (Slightly elevated), RBC: 4.1, Hemoglobin: 12.8', 'Consistent with viral infection', now - 2*day, now);
  labStmt.run(uuidv4(), patients[6].id, docMap['Dr. Ayesha Rauf'],  'HbA1c',          'ordered',   null, null, now, now);
  labStmt.run(uuidv4(), patients[0].id, docMap['Dr. Abdullah Khan'],'Visual Acuity',   'processing', null, null, now, now);

  // ── Inventory ─────────────────────────────────────────────────
  const invStmt = db.prepare('INSERT INTO inventory (id,name,quantity,unit,supplier,reorder_level,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const inventory = [
    { name: 'Surgical Gloves (L)', quantity: 200, unit: 'piece', supplier: 'MediSupply Co', reorderLevel: 50,  category: 'PPE'         },
    { name: 'Syringes 5ml',        quantity: 300, unit: 'piece', supplier: 'MediSupply Co', reorderLevel: 100, category: 'Consumable'  },
    { name: 'IV Drip Set',         quantity: 80,  unit: 'piece', supplier: 'PharmaPak',     reorderLevel: 30,  category: 'Consumable'  },
    { name: 'Oxygen Cylinder',     quantity: 8,   unit: 'unit',  supplier: 'GasMed Ltd',    reorderLevel: 3,   category: 'Equipment'   },
    { name: 'Bandage Roll',        quantity: 15,  unit: 'roll',  supplier: 'MediSupply Co', reorderLevel: 20,  category: 'Consumable'  },
    { name: 'Pulse Oximeter',      quantity: 6,   unit: 'unit',  supplier: 'DiagnoTech',    reorderLevel: 2,   category: 'Equipment'   },
    { name: 'Alcohol Swabs',       quantity: 12,  unit: 'pack',  supplier: 'MediSupply Co', reorderLevel: 15,  category: 'Consumable'  },
  ];
  for (const i of inventory) invStmt.run(uuidv4(), i.name, i.quantity, i.unit, i.supplier, i.reorderLevel, i.category, now, now);

  // ── Emergency cases ───────────────────────────────────────────
  const emgStmt = db.prepare('INSERT INTO emergency_cases (id,patient_name,patient_age,patient_gender,contact,severity,chief_complaint,status,assigned_doctor_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  emgStmt.run(uuidv4(), 'Kamran Shah',   38, 'male',   '03021112233', 'high',     'Road traffic accident, head injury', 'active',   docMap['Dr. Bilal Hussain'], now - 2*60*1000, now);
  emgStmt.run(uuidv4(), 'Rukhsana Bibi', 70, 'female', '03031112233', 'critical', 'Sudden chest pain, shortness of breath', 'active', docMap['Dr. Sana Mirza'],   now - 5*60*1000, now);

  // ── Event log entries (for analytics/time tracking) ───────────
  const evtStmt = db.prepare('INSERT INTO event_log (id,entity_type,entity_id,event_type,timestamp,metadata,recorded_by) VALUES (?,?,?,?,?,?,?)');
  const adminId = db.prepare("SELECT id FROM users WHERE email='admin@hospital.com'").get()?.id || 'system';

  // Appointment lifecycle for Ahmed's today appointment
  const ahmedAppt = appointments[0];
  evtStmt.run(uuidv4(), 'appointment', ahmedAppt.id, 'APPOINTMENT_BOOKED', now - 3*day, '{}', adminId);
  evtStmt.run(uuidv4(), 'patient',     patients[0].id, 'CHECKIN',          now - 30*60*1000, '{}', adminId);
  evtStmt.run(uuidv4(), 'appointment', ahmedAppt.id, 'STARTED',            now - 10*60*1000, '{}', adminId);

  // Zaid's admission movement
  evtStmt.run(uuidv4(), 'admission', admissionIds.zaid, 'PATIENT_ADMITTED', now - 2*day, JSON.stringify({ patientId: patients[2].id }), adminId);

  // Bed turnover on W-101-B3 (available bed that was recently cleaned)
  const freeBedId = bedIds['W-101'][2]?.id;
  if (freeBedId) {
    evtStmt.run(uuidv4(), 'bed', freeBedId, 'BED_RELEASED', now - 4*60*60*1000, '{}', adminId);
    evtStmt.run(uuidv4(), 'bed', freeBedId, 'BED_READY',    now - 3*60*60*1000, '{}', adminId);
  }
}

module.exports = { getDb, initDb };