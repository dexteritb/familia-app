const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'familia.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#4f7cff',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS locations (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lat REAL,
  lng REAL,
  label TEXT,
  accuracy REAL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  date TEXT NOT NULL,
  time TEXT,
  visibility TEXT NOT NULL DEFAULT 'shared', -- 'shared' | 'private'
  recurrence TEXT NOT NULL DEFAULT 'once', -- 'once' | 'weekly' | 'monthly'
  adjust_business_day INTEGER NOT NULL DEFAULT 0, -- só vale para 'monthly'
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  caption TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Migração leve para bancos já existentes (deploys anteriores a este recurso).
const eventCols = db.prepare("PRAGMA table_info(events)").all().map(c => c.name);
if (!eventCols.includes('recurrence')) {
  db.exec("ALTER TABLE events ADD COLUMN recurrence TEXT NOT NULL DEFAULT 'once'");
}
if (!eventCols.includes('adjust_business_day')) {
  db.exec("ALTER TABLE events ADD COLUMN adjust_business_day INTEGER NOT NULL DEFAULT 0");
}

module.exports = db;
