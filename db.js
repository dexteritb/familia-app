const { createClient } = require('@libsql/client');
const fs = require('fs');
const path = require('path');

// Turso (libSQL): banco compatível com SQLite, hospedado fora do servidor,
// então os dados sobrevivem a redeploys/reinícios do serviço web.
// TURSO_DATABASE_URL e TURSO_AUTH_TOKEN vêm do dashboard do Turso.
// Sem essas variáveis, cai para um arquivo local (./data/familia.db) — útil
// só para rodar/testar na sua máquina, mas esse arquivo local é descartável.
const url = process.env.TURSO_DATABASE_URL || 'file:./data/familia.db';
const authToken = process.env.TURSO_AUTH_TOKEN;

if (!process.env.TURSO_DATABASE_URL) {
  const dir = path.join(__dirname, 'data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const client = createClient(authToken ? { url, authToken } : { url });

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#4f7cff',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS locations (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    lat REAL,
    lng REAL,
    label TEXT,
    accuracy REAL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    notes TEXT,
    date TEXT NOT NULL,
    time TEXT,
    visibility TEXT NOT NULL DEFAULT 'shared',
    recurrence TEXT NOT NULL DEFAULT 'once',
    adjust_business_day INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    public_id TEXT,
    caption TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`
];

async function migrate() {
  for (const sql of SCHEMA_STATEMENTS) {
    await client.execute(sql);
  }
  // Migração leve pra bancos já existentes de versões anteriores deste app.
  const cols = await client.execute("PRAGMA table_info(events)");
  const names = cols.rows.map(r => r.name);
  if (!names.includes('recurrence')) {
    await client.execute("ALTER TABLE events ADD COLUMN recurrence TEXT NOT NULL DEFAULT 'once'");
  }
  if (!names.includes('adjust_business_day')) {
    await client.execute("ALTER TABLE events ADD COLUMN adjust_business_day INTEGER NOT NULL DEFAULT 0");
  }
  const photoCols = await client.execute("PRAGMA table_info(photos)");
  const photoNames = photoCols.rows.map(r => r.name);
  if (!photoNames.includes('url')) {
    await client.execute("ALTER TABLE photos ADD COLUMN url TEXT NOT NULL DEFAULT ''");
  }
  if (!photoNames.includes('public_id')) {
    await client.execute("ALTER TABLE photos ADD COLUMN public_id TEXT");
  }
  const userCols = await client.execute("PRAGMA table_info(users)");
  const userNames = userCols.rows.map(r => r.name);
  if (!userNames.includes('avatar')) {
    // Bonequinho animado escolhido pela pessoa (dormindo, de bike, de moto, de carro...).
    // NULL = sem bonequinho, usa as iniciais do nome como antes.
    await client.execute("ALTER TABLE users ADD COLUMN avatar TEXT");
  }
  if (!userNames.includes('avatar_mode')) {
    // 'auto': o servidor troca o bonequinho sozinho pela velocidade do GPS.
    // 'manual': a pessoa escolheu um bonequinho fixo (ou as iniciais) e isso não muda sozinho.
    await client.execute("ALTER TABLE users ADD COLUMN avatar_mode TEXT NOT NULL DEFAULT 'auto'");
  }
  if (!userNames.includes('home_lat')) {
    // Local de "casa" da pessoa, pra saber se o check-in parado à noite é "dormindo".
    await client.execute("ALTER TABLE users ADD COLUMN home_lat REAL");
    await client.execute("ALTER TABLE users ADD COLUMN home_lng REAL");
  }
}

// Helpers finos em cima do client, pra deixar o server.js parecido com o
// jeito antigo (better-sqlite3), só que assíncrono.
async function get(sql, args = []) {
  const res = await client.execute({ sql, args });
  return res.rows[0] || null;
}
async function all(sql, args = []) {
  const res = await client.execute({ sql, args });
  return res.rows;
}
async function run(sql, args = []) {
  const res = await client.execute({ sql, args });
  return { lastInsertRowid: Number(res.lastInsertRowid), changes: res.rowsAffected };
}

module.exports = { client, migrate, get, all, run };
