const http = require("http");
const path = require("path");
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const mysql = require("mysql2/promise");
const { Server } = require("socket.io");
require("dotenv").config();

const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || "medislot-dev-secret";
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://127.0.0.1:5173";
const VALID_STATUSES = ["booked", "checked-in", "serving", "completed", "cancelled"];
const allowedOrigins = new Set([
  CLIENT_ORIGIN,
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:4173",
  "http://localhost:4173"
]);
const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} is not allowed by CORS`));
  },
  credentials: true
};

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: corsOptions
});

app.use(cors(corsOptions));
app.use(express.json());

let db;

const memory = {
  connected: false,
  users: [],
  doctors: [],
  appointments: []
};

const id = () => Math.random().toString(36).slice(2, 10);

const toCamelUser = (row) => ({
  id: String(row.id),
  name: row.name,
  email: row.email,
  passwordHash: row.password_hash || row.passwordHash,
  role: row.role
});

const toCamelDoctor = (row) => ({
  id: String(row.id),
  name: row.name,
  specialty: row.specialty,
  room: row.room,
  availableDays: Array.isArray(row.availableDays)
    ? row.availableDays
    : String(row.available_days || "")
        .split(",")
        .map((day) => day.trim())
        .filter(Boolean),
  slotMinutes: row.slot_minutes || row.slotMinutes
});

const toCamelAppointment = (row) => ({
  id: String(row.id),
  patientId: String(row.patient_id || row.patientId),
  patientName: row.patient_name || row.patientName,
  doctorId: String(row.doctor_id || row.doctorId),
  doctorName: row.doctor_name || row.doctorName,
  date: row.date instanceof Date ? row.date.toISOString().slice(0, 10) : row.date,
  time: String(row.time).slice(0, 5),
  token: row.token,
  status: row.status
});

const publicUser = (user) => ({
  id: String(user.id),
  name: user.name,
  email: user.email,
  role: user.role
});

async function seedMemory() {
  const adminHash = await bcrypt.hash("admin123", 10);
  const patientHash = await bcrypt.hash("patient123", 10);
  memory.users = [
    { id: "u-admin", name: "MediSlot Admin", email: "admin@medislot.test", passwordHash: adminHash, role: "admin" },
    { id: "u-patient", name: "Aarav Patient", email: "patient@medislot.test", passwordHash: patientHash, role: "patient" }
  ];
  memory.doctors = [
    { id: "d-1", name: "Dr. Meera Shah", specialty: "General Medicine", room: "101", availableDays: ["Mon", "Tue", "Wed", "Thu", "Fri"], slotMinutes: 15 },
    { id: "d-2", name: "Dr. Vikram Rao", specialty: "Cardiology", room: "203", availableDays: ["Mon", "Wed", "Fri"], slotMinutes: 20 }
  ];
}

async function createSchema() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(160) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role ENUM('patient', 'admin') NOT NULL DEFAULT 'patient',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS doctors (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      specialty VARCHAR(120) NOT NULL,
      room VARCHAR(40) NOT NULL,
      available_days VARCHAR(120) NOT NULL DEFAULT '',
      slot_minutes INT NOT NULL DEFAULT 15,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS appointments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      patient_id INT NOT NULL,
      patient_name VARCHAR(120) NOT NULL,
      doctor_id INT NOT NULL,
      doctor_name VARCHAR(120) NOT NULL,
      appointment_date DATE NOT NULL,
      appointment_time TIME NOT NULL,
      token INT NOT NULL,
      status ENUM('booked', 'checked-in', 'serving', 'completed', 'cancelled') NOT NULL DEFAULT 'booked',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX doctor_date_idx (doctor_id, appointment_date),
      CONSTRAINT appointments_patient_fk FOREIGN KEY (patient_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT appointments_doctor_fk FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
    )
  `);
}

async function seedMysql() {
  const [[userCount]] = await db.execute("SELECT COUNT(*) AS count FROM users");
  const [[doctorCount]] = await db.execute("SELECT COUNT(*) AS count FROM doctors");

  if (userCount.count === 0) {
    await db.execute(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?), (?, ?, ?, ?)",
      [
        "MediSlot Admin",
        "admin@medislot.test",
        await bcrypt.hash("admin123", 10),
        "admin",
        "Aarav Patient",
        "patient@medislot.test",
        await bcrypt.hash("patient123", 10),
        "patient"
      ]
    );
  }

  if (doctorCount.count === 0) {
    await db.execute(
      "INSERT INTO doctors (name, specialty, room, available_days, slot_minutes) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)",
      [
        "Dr. Meera Shah",
        "General Medicine",
        "101",
        "Mon,Tue,Wed,Thu,Fri",
        15,
        "Dr. Vikram Rao",
        "Cardiology",
        "203",
        "Mon,Wed,Fri",
        20
      ]
    );
  }
}

async function connectDatabase() {
  try {
    const host = process.env.MYSQL_HOST || process.env.MYSQLHOST || "127.0.0.1";
    const port = Number(process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306);
    const user = process.env.MYSQL_USER || process.env.MYSQLUSER || "root";
    const password = process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD || "Parasnalawade12345";
    const database = process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || "dbms";

    if (process.env.MYSQL_URL) {
      db = await mysql.createPool({
        uri: process.env.MYSQL_URL,
        waitForConnections: true,
        connectionLimit: 10
      });
    } else {
      const serverConnection = await mysql.createConnection({ host, port, user, password, multipleStatements: false });
      await serverConnection.execute(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
      await serverConnection.end();

      db = await mysql.createPool({
        host,
        port,
        user,
        password,
        database,
        waitForConnections: true,
        connectionLimit: 10
      });
    }

    await createSchema();
    await seedMysql();
    memory.connected = true;
  } catch (error) {
    console.warn(`MySQL unavailable, using in-memory data: ${error.message}`);
    await seedMemory();
  }
}

function sign(user) {
  return jwt.sign(publicUser(user), JWT_SECRET, { expiresIn: "8h" });
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: "Missing token" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ message: "Invalid token" });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ message: "Admin access required" });
  next();
}

async function findUserByEmail(email) {
  if (memory.connected) {
    const [rows] = await db.execute("SELECT * FROM users WHERE email = ? LIMIT 1", [email]);
    return rows[0] ? toCamelUser(rows[0]) : null;
  }
  return memory.users.find((user) => user.email === email);
}

async function createUser({ name, email, password, role = "patient" }) {
  if (memory.connected) {
    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await db.execute(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
      [name, email, passwordHash, role]
    );
    return { id: result.insertId, name, email, passwordHash, role };
  }
  const created = { id: id(), name, email, passwordHash: bcrypt.hashSync(password, 10), role };
  memory.users.push(created);
  return created;
}

async function getDoctors() {
  if (memory.connected) {
    const [rows] = await db.execute("SELECT * FROM doctors ORDER BY name");
    return rows.map(toCamelDoctor);
  }
  return memory.doctors;
}

async function getDoctor(doctorId) {
  if (memory.connected) {
    const [rows] = await db.execute("SELECT * FROM doctors WHERE id = ? LIMIT 1", [doctorId]);
    return rows[0] ? toCamelDoctor(rows[0]) : null;
  }
  return memory.doctors.find((doctor) => String(doctor.id) === String(doctorId));
}

async function createDoctor({ name, specialty, room, availableDays = [], slotMinutes = 15 }) {
  if (memory.connected) {
    const [result] = await db.execute(
      "INSERT INTO doctors (name, specialty, room, available_days, slot_minutes) VALUES (?, ?, ?, ?, ?)",
      [name, specialty, room, availableDays.join(","), Number(slotMinutes) || 15]
    );
    return { id: result.insertId, name, specialty, room, availableDays, slotMinutes: Number(slotMinutes) || 15 };
  }
  const created = { id: id(), name, specialty, room, availableDays, slotMinutes: Number(slotMinutes) || 15 };
  memory.doctors.push(created);
  return created;
}

async function getAppointments(filter = {}) {
  if (memory.connected) {
    const values = [];
    const where = [];
    if (filter.patientId) {
      where.push("patient_id = ?");
      values.push(filter.patientId);
    }
    if (filter.doctorId) {
      where.push("doctor_id = ?");
      values.push(filter.doctorId);
    }
    if (filter.date) {
      where.push("appointment_date = ?");
      values.push(filter.date);
    }
    const [rows] = await db.execute(
      `SELECT id, patient_id, patient_name, doctor_id, doctor_name, appointment_date AS date,
        appointment_time AS time, token, status
       FROM appointments
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY appointment_date ASC, token ASC`,
      values
    );
    return rows.map(toCamelAppointment);
  }
  return memory.appointments
    .filter((appt) => Object.entries(filter).every(([key, value]) => String(appt[key]) === String(value)))
    .sort((a, b) => `${a.date}-${a.token}`.localeCompare(`${b.date}-${b.token}`));
}

async function nextToken(doctorId, date) {
  if (memory.connected) {
    const [[row]] = await db.execute(
      "SELECT COALESCE(MAX(token), 0) + 1 AS token FROM appointments WHERE doctor_id = ? AND appointment_date = ?",
      [doctorId, date]
    );
    return row.token;
  }
  const appointments = await getAppointments({ doctorId, date });
  return appointments.length + 1;
}

async function createAppointment(data) {
  if (memory.connected) {
    const [result] = await db.execute(
      `INSERT INTO appointments
        (patient_id, patient_name, doctor_id, doctor_name, appointment_date, appointment_time, token, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.patientId,
        data.patientName,
        data.doctorId,
        data.doctorName,
        data.date,
        data.time,
        data.token,
        data.status
      ]
    );
    return { id: result.insertId, ...data };
  }
  const created = { id: id(), ...data };
  memory.appointments.push(created);
  return created;
}

async function updateAppointmentStatus(appointmentId, status) {
  if (memory.connected) {
    const [result] = await db.execute("UPDATE appointments SET status = ? WHERE id = ?", [status, appointmentId]);
    if (result.affectedRows === 0) return null;
    const [appointments] = await db.execute(
      `SELECT id, patient_id, patient_name, doctor_id, doctor_name, appointment_date AS date,
        appointment_time AS time, token, status
       FROM appointments
       WHERE id = ?`,
      [appointmentId]
    );
    return appointments[0] ? toCamelAppointment(appointments[0]) : null;
  }
  const appointment = memory.appointments.find((appt) => String(appt.id) === String(appointmentId));
  if (appointment) appointment.status = status;
  return appointment || null;
}

function emitQueue() {
  getAppointments().then((appointments) => io.emit("queue:update", appointments));
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, storage: memory.connected ? "mysql" : "memory" });
});

app.post("/api/auth/register", async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ message: "Name, email, and password are required" });
  const existing = await findUserByEmail(email);
  if (existing) return res.status(409).json({ message: "Email already registered" });
  const user = await createUser({ name, email, password });
  res.status(201).json({ token: sign(user), user: publicUser(user) });
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  const user = await findUserByEmail(email);
  if (!user || !(await bcrypt.compare(password || "", user.passwordHash))) {
    return res.status(401).json({ message: "Invalid email or password" });
  }
  res.json({ token: sign(user), user: publicUser(user) });
});

app.get("/api/doctors", async (req, res) => {
  res.json(await getDoctors());
});

app.post("/api/doctors", auth, adminOnly, async (req, res) => {
  const { name, specialty, room, availableDays, slotMinutes } = req.body;
  if (!name || !specialty || !room) return res.status(400).json({ message: "Name, specialty, and room are required" });
  const doctor = await createDoctor({ name, specialty, room, availableDays: availableDays || [], slotMinutes });
  res.status(201).json(doctor);
});

app.get("/api/appointments", auth, async (req, res) => {
  const filter = req.user.role === "admin" ? {} : { patientId: req.user.id };
  res.json(await getAppointments(filter));
});

app.post("/api/appointments", auth, async (req, res) => {
  const { doctorId, date, time } = req.body;
  if (!doctorId || !date || !time) return res.status(400).json({ message: "Doctor, date, and time are required" });
  const doctor = await getDoctor(doctorId);
  if (!doctor) return res.status(404).json({ message: "Doctor not found" });
  const token = await nextToken(doctorId, date);
  const appointment = await createAppointment({
    patientId: req.user.id,
    patientName: req.user.name,
    doctorId,
    doctorName: doctor.name,
    date,
    time,
    token,
    status: "booked"
  });
  emitQueue();
  res.status(201).json(appointment);
});

app.patch("/api/appointments/:id/status", auth, adminOnly, async (req, res) => {
  const { status } = req.body;
  if (!VALID_STATUSES.includes(status)) {
    return res.status(400).json({ message: "Invalid status" });
  }
  const appointment = await updateAppointmentStatus(req.params.id, status);
  if (!appointment) return res.status(404).json({ message: "Appointment not found" });
  emitQueue();
  res.json(appointment);
});

io.on("connection", (socket) => {
  getAppointments().then((appointments) => socket.emit("queue:update", appointments));
});

const clientDistPath = path.join(__dirname, "../../dist");
const clientIndexPath = path.join(clientDistPath, "index.html");
app.use(express.static(clientDistPath));
app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(clientIndexPath, (error) => {
    if (error) {
      res.status(500).send("MediSlot client build is missing. Run npm run build before starting the server.");
    }
  });
});

connectDatabase().then(() => {
  server.listen(PORT, () => {
    console.log(`MediSlot API running on http://127.0.0.1:${PORT}`);
  });
});
