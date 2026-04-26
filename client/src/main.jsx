import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:4000";
const statusFlow = ["booked", "checked-in", "serving", "completed", "cancelled"];

function api(path, options = {}) {
  const token = localStorage.getItem("medislot_token");
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  }).then(async (response) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Request failed");
    return data;
  });
}

function App() {
  const [session, setSession] = useState(() => {
    const token = localStorage.getItem("medislot_token");
    const user = localStorage.getItem("medislot_user");
    return token && user ? { token, user: JSON.parse(user) } : null;
  });

  const logout = () => {
    localStorage.removeItem("medislot_token");
    localStorage.removeItem("medislot_user");
    setSession(null);
  };

  const saveSession = (payload) => {
    localStorage.setItem("medislot_token", payload.token);
    localStorage.setItem("medislot_user", JSON.stringify(payload.user));
    setSession(payload);
  };

  if (!session) return <AuthScreen onAuth={saveSession} />;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">MediSlot</p>
          <h1>{session.user.role === "admin" ? "Queue Control" : "Book Appointment"}</h1>
        </div>
        <div className="user-chip">
          <span>{session.user.name}</span>
          <button onClick={logout}>Logout</button>
        </div>
      </header>
      {session.user.role === "admin" ? <AdminDashboard /> : <PatientDashboard user={session.user} />}
    </main>
  );
}

function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "patient@medislot.test", password: "patient123" });
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    try {
      const payload = await api(`/api/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify(form)
      });
      onAuth(payload);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <main className="auth-layout">
      <section className="auth-hero">
        <p className="eyebrow">MediSlot MVP</p>
        <h1>Appointments, digital tokens, and live queue updates in one place.</h1>
        <div className="demo-grid">
          <button onClick={() => setForm({ name: "", email: "patient@medislot.test", password: "patient123" })}>
            Patient demo
          </button>
          <button onClick={() => setForm({ name: "", email: "admin@medislot.test", password: "admin123" })}>
            Admin demo
          </button>
        </div>
      </section>
      <section className="auth-panel">
        <div className="tabs">
          <button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>Login</button>
          <button className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>Register</button>
        </div>
        <form onSubmit={submit}>
          {mode === "register" && (
            <label>
              Name
              <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </label>
          )}
          <label>
            Email
            <input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
          </label>
          <label>
            Password
            <input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" type="submit">{mode === "login" ? "Login" : "Create account"}</button>
        </form>
      </section>
    </main>
  );
}

function PatientDashboard({ user }) {
  const [doctors, setDoctors] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [form, setForm] = useState({
    doctorId: "",
    date: new Date().toISOString().slice(0, 10),
    time: "10:00"
  });
  const [message, setMessage] = useState("");

  const load = async () => {
    const [doctorData, appointmentData] = await Promise.all([api("/api/doctors"), api("/api/appointments")]);
    setDoctors(doctorData);
    setAppointments(appointmentData);
    setForm((current) => ({ ...current, doctorId: current.doctorId || doctorData[0]?._id || doctorData[0]?.id || "" }));
  };

  useEffect(() => {
    load();
  }, []);

  const book = async (event) => {
    event.preventDefault();
    setMessage("");
    const appointment = await api("/api/appointments", {
      method: "POST",
      body: JSON.stringify(form)
    });
    setMessage(`Token ${appointment.token} booked with ${appointment.doctorName}`);
    await load();
  };

  return (
    <div className="grid two">
      <section className="panel">
        <h2>New Slot</h2>
        <form onSubmit={book} className="stack">
          <label>
            Doctor
            <select value={form.doctorId} onChange={(event) => setForm({ ...form, doctorId: event.target.value })}>
              {doctors.map((doctor) => (
                <option key={doctor._id || doctor.id} value={doctor._id || doctor.id}>
                  {doctor.name} - {doctor.specialty}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
          </label>
          <label>
            Time
            <input type="time" value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })} />
          </label>
          {message && <p className="success">{message}</p>}
          <button className="primary" disabled={!form.doctorId}>Book slot</button>
        </form>
      </section>
      <section className="panel">
        <h2>My Tokens</h2>
        <div className="appointment-list">
          {appointments.length === 0 && <p className="muted">No appointments yet.</p>}
          {appointments.map((appointment) => (
            <article key={appointment._id || appointment.id} className="token-card">
              <strong>#{appointment.token}</strong>
              <div>
                <p>{appointment.doctorName}</p>
                <span>{appointment.date} at {appointment.time}</span>
              </div>
              <StatusBadge status={appointment.status} />
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function AdminDashboard() {
  const [appointments, setAppointments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [doctorForm, setDoctorForm] = useState({ name: "", specialty: "", room: "", availableDays: "Mon,Tue,Wed,Fri", slotMinutes: 15 });

  useEffect(() => {
    api("/api/appointments").then(setAppointments);
    api("/api/doctors").then(setDoctors);
    const socket = io(API_URL);
    socket.on("queue:update", setAppointments);
    return () => socket.disconnect();
  }, []);

  const updateStatus = async (appointment, status) => {
    const id = appointment._id || appointment.id;
    await api(`/api/appointments/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
  };

  const addDoctor = async (event) => {
    event.preventDefault();
    const created = await api("/api/doctors", {
      method: "POST",
      body: JSON.stringify({
        ...doctorForm,
        availableDays: doctorForm.availableDays.split(",").map((day) => day.trim()).filter(Boolean),
        slotMinutes: Number(doctorForm.slotMinutes)
      })
    });
    setDoctors((current) => [...current, created]);
    setDoctorForm({ name: "", specialty: "", room: "", availableDays: "Mon,Tue,Wed,Fri", slotMinutes: 15 });
  };

  const grouped = useMemo(() => {
    return doctors.map((doctor) => ({
      doctor,
      queue: appointments.filter((appt) => appt.doctorId === (doctor._id || doctor.id))
    }));
  }, [appointments, doctors]);

  return (
    <div className="grid admin-grid">
      <section className="panel">
        <h2>Add Doctor</h2>
        <form className="stack" onSubmit={addDoctor}>
          <label>Name<input value={doctorForm.name} onChange={(event) => setDoctorForm({ ...doctorForm, name: event.target.value })} /></label>
          <label>Specialty<input value={doctorForm.specialty} onChange={(event) => setDoctorForm({ ...doctorForm, specialty: event.target.value })} /></label>
          <label>Room<input value={doctorForm.room} onChange={(event) => setDoctorForm({ ...doctorForm, room: event.target.value })} /></label>
          <label>Days<input value={doctorForm.availableDays} onChange={(event) => setDoctorForm({ ...doctorForm, availableDays: event.target.value })} /></label>
          <label>Slot minutes<input type="number" value={doctorForm.slotMinutes} onChange={(event) => setDoctorForm({ ...doctorForm, slotMinutes: event.target.value })} /></label>
          <button className="primary">Save doctor</button>
        </form>
      </section>
      <section className="panel queue-panel">
        <h2>Live Queue</h2>
        <div className="queue-columns">
          {grouped.map(({ doctor, queue }) => (
            <div className="queue-column" key={doctor._id || doctor.id}>
              <h3>{doctor.name}</h3>
              <p className="muted">{doctor.specialty} · Room {doctor.room}</p>
              {queue.length === 0 && <p className="muted">No tokens in queue.</p>}
              {queue.map((appointment) => (
                <article key={appointment._id || appointment.id} className="queue-item">
                  <div>
                    <strong>#{appointment.token} {appointment.patientName}</strong>
                    <span>{appointment.date} · {appointment.time}</span>
                  </div>
                  <select value={appointment.status} onChange={(event) => updateStatus(appointment, event.target.value)}>
                    {statusFlow.map((status) => <option key={status} value={status}>{status}</option>)}
                  </select>
                </article>
              ))}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function StatusBadge({ status }) {
  return <span className={`status ${status}`}>{status}</span>;
}

createRoot(document.getElementById("root")).render(<App />);
