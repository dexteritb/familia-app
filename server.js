const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const bcrypt = require('bcryptjs');
const cookieSession = require('cookie-session');
const multer = require('multer');
const { Server } = require('socket.io');
const db = require('./db');
const { expandOccurrences } = require('./recurrence');

const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'troque-esta-chave-em-producao';
// Código de convite da família: só quem souber esse código consegue criar conta.
const FAMILY_CODE = process.env.FAMILY_CODE || 'familia123';

const UPLOAD_DIR = path.join(__dirname, 'data', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(cookieSession({
  name: 'familia_session',
  secret: SESSION_SECRET,
  maxAge: 180 * 24 * 60 * 60 * 1000 // 180 dias
}));

// ---------- Auth helpers ----------
function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'not_authenticated' });
  }
  const user = db.prepare('SELECT id, name, username, color FROM users WHERE id = ?').get(req.session.userId);
  if (!user) {
    req.session = null;
    return res.status(401).json({ error: 'not_authenticated' });
  }
  req.user = user;
  next();
}

function publicUser(u) {
  return { id: u.id, name: u.name, username: u.username, color: u.color };
}

// ---------- Auth routes ----------
app.post('/api/register', (req, res) => {
  const { name, username, password, code } = req.body || {};
  if (!name || !username || !password || !code) {
    return res.status(400).json({ error: 'campos_faltando' });
  }
  if (code !== FAMILY_CODE) {
    return res.status(403).json({ error: 'codigo_invalido' });
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username.toLowerCase());
  if (existing) return res.status(409).json({ error: 'usuario_existe' });

  const colors = ['#4f7cff', '#ff6b6b', '#2ecc71', '#f5a623', '#9b59b6', '#16a0a0', '#e84393', '#636e72'];
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const color = colors[count % colors.length];

  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (name, username, password_hash, color) VALUES (?, ?, ?, ?)')
    .run(name.trim(), username.toLowerCase().trim(), hash, color);

  req.session.userId = info.lastInsertRowid;
  const user = db.prepare('SELECT id, name, username, color FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.json({ user: publicUser(user) });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get((username || '').toLowerCase().trim());
  if (!user || !bcrypt.compareSync(password || '', user.password_hash)) {
    return res.status(401).json({ error: 'credenciais_invalidas' });
  }
  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
});

app.post('/api/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/family', requireAuth, (req, res) => {
  const users = db.prepare('SELECT id, name, username, color FROM users ORDER BY name').all();
  res.json({ users });
});

// ---------- Localização (check-in manual) ----------
app.post('/api/location', requireAuth, (req, res) => {
  const { lat, lng, label, accuracy } = req.body || {};
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO locations (user_id, lat, lng, label, accuracy, updated_at)
    VALUES (@user_id, @lat, @lng, @label, @accuracy, @updated_at)
    ON CONFLICT(user_id) DO UPDATE SET lat=@lat, lng=@lng, label=@label, accuracy=@accuracy, updated_at=@updated_at
  `).run({
    user_id: req.user.id,
    lat: lat ?? null,
    lng: lng ?? null,
    label: label ?? null,
    accuracy: accuracy ?? null,
    updated_at: now
  });
  const payload = { userId: req.user.id, lat, lng, label, accuracy, updated_at: now };
  io.emit('location:update', payload);
  res.json({ ok: true });
});

app.get('/api/locations', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT u.id AS user_id, u.name, u.color, l.lat, l.lng, l.label, l.accuracy, l.updated_at
    FROM users u LEFT JOIN locations l ON l.user_id = u.id
    ORDER BY u.name
  `).all();
  res.json({ locations: rows });
});

// ---------- Agenda (eventos compartilhados e individuais) ----------
function todayISO() { return new Date().toISOString().slice(0, 10); }
function addDaysISO(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Um evento recorrente ("semanal"/"mensal") aparece como UMA linha só na agenda
// (com a etiqueta de recorrência), não uma linha por ocorrência futura. A data
// mostrada é a da próxima ocorrência a partir de hoje.
app.get('/api/events', requireAuth, (req, res) => {
  const today = todayISO();
  const horizon = addDaysISO(today, 730); // até 2 anos à frente, só pra achar a "próxima"

  const rows = db.prepare(`
    SELECT e.*, u.name AS owner_name, u.color AS owner_color
    FROM events e JOIN users u ON u.id = e.owner_id
    WHERE e.visibility = 'shared' OR e.owner_id = ?
  `).all(req.user.id);

  const events = rows.map(ev => {
    if (ev.recurrence === 'once') {
      return { ...ev, effective_date: ev.date, is_recurring: false };
    }
    const next = expandOccurrences(ev, today, horizon)[0];
    return { ...ev, effective_date: next || ev.date, is_recurring: true };
  });
  events.sort((a, b) => (a.effective_date + (a.time || '')).localeCompare(b.effective_date + (b.time || '')));
  res.json({ events });
});

app.post('/api/events', requireAuth, (req, res) => {
  const { title, notes, date, time, visibility, recurrence, adjustBusinessDay } = req.body || {};
  if (!title || !date) return res.status(400).json({ error: 'campos_faltando' });
  const vis = visibility === 'private' ? 'private' : 'shared';
  const rec = ['once', 'weekly', 'monthly'].includes(recurrence) ? recurrence : 'once';
  const adjust = rec === 'monthly' && !!adjustBusinessDay ? 1 : 0;
  const info = db.prepare(`
    INSERT INTO events (owner_id, title, notes, date, time, visibility, recurrence, adjust_business_day)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.user.id, title.trim(), notes || null, date, time || null, vis, rec, adjust);
  const event = db.prepare(`
    SELECT e.*, u.name AS owner_name, u.color AS owner_color
    FROM events e JOIN users u ON u.id = e.owner_id WHERE e.id = ?
  `).get(info.lastInsertRowid);
  io.emit('event:new', event);
  res.json({ event });
});

app.delete('/api/events/:id', requireAuth, (req, res) => {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: 'nao_encontrado' });
  if (event.owner_id !== req.user.id) return res.status(403).json({ error: 'sem_permissao' });
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  io.emit('event:delete', { id: Number(req.params.id) });
  res.json({ ok: true });
});

// ---------- Chat ----------
app.get('/api/messages', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT m.*, u.name AS user_name, u.color AS user_color
    FROM messages m JOIN users u ON u.id = m.user_id
    ORDER BY m.id DESC LIMIT 200
  `).all();
  res.json({ messages: rows.reverse() });
});

app.post('/api/messages', requireAuth, (req, res) => {
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'texto_vazio' });
  const info = db.prepare('INSERT INTO messages (user_id, text) VALUES (?, ?)').run(req.user.id, text.trim());
  const message = db.prepare(`
    SELECT m.*, u.name AS user_name, u.color AS user_color
    FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?
  `).get(info.lastInsertRowid);
  io.emit('message:new', message);
  res.json({ message });
});

// ---------- Fotos ----------
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) return cb(new Error('tipo_invalido'));
    cb(null, true);
  }
});

app.use('/uploads', express.static(UPLOAD_DIR));

app.get('/api/photos', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT p.*, u.name AS user_name, u.color AS user_color
    FROM photos p JOIN users u ON u.id = p.user_id
    ORDER BY p.id DESC LIMIT 100
  `).all();
  res.json({ photos: rows });
});

app.post('/api/photos', requireAuth, upload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'sem_arquivo' });
  const caption = (req.body && req.body.caption) || null;
  const info = db.prepare('INSERT INTO photos (user_id, filename, caption) VALUES (?, ?, ?)')
    .run(req.user.id, req.file.filename, caption);
  const photo = db.prepare(`
    SELECT p.*, u.name AS user_name, u.color AS user_color
    FROM photos p JOIN users u ON u.id = p.user_id WHERE p.id = ?
  `).get(info.lastInsertRowid);
  io.emit('photo:new', photo);
  res.json({ photo });
});

app.delete('/api/photos/:id', requireAuth, (req, res) => {
  const photo = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id);
  if (!photo) return res.status(404).json({ error: 'nao_encontrado' });
  if (photo.user_id !== req.user.id) return res.status(403).json({ error: 'sem_permissao' });
  db.prepare('DELETE FROM photos WHERE id = ?').run(req.params.id);
  const filePath = path.join(UPLOAD_DIR, photo.filename);
  fs.unlink(filePath, () => {});
  io.emit('photo:delete', { id: Number(req.params.id) });
  res.json({ ok: true });
});

// ---------- Static frontend ----------
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`App da família rodando em http://localhost:${PORT}`);
  console.log(`Código de convite para registro: ${FAMILY_CODE}`);
});
