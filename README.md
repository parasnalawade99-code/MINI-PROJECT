# MediSlot MVP

A minimal React, Express, Socket.io, and MySQL doctor appointment and queue management app.

## Features

- Patient and admin JWT login
- Doctor listing and admin doctor creation
- Appointment booking with digital token generation
- Patient appointment view
- Admin queue board with real-time Socket.io updates
- MySQL persistence, with in-memory fallback if MySQL is unavailable

## Run

```bash
npm install
copy .env.example .env
npm run dev
```

Client: `http://127.0.0.1:5173`

API: `http://127.0.0.1:4000`

## Demo Accounts

- Admin: `admin@medislot.test` / `admin123`
- Patient: `patient@medislot.test` / `patient123`

If MySQL is running, the app creates the `dbms` database, creates the required tables, and seeds the demo users and sample doctors on startup.
MySQL database settings are in `.env`.
