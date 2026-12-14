const express = require('express');
const path = require('path');
const http = require('http');
const bcrypt = require('bcryptjs');
const cookieSession = require('cookie-session');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const { Server } = require('socket.io');
const db = require('./db');
const { expandOccurrences } = require('./recurrence');

const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'troque-esta-chave-em-producao';
// Código de convite da família: só quem souber esse código consegue criar conta.
const FAMILY_CODE = process.env.FAMILY_CODE || 'familia123';

const CLOUDINARY_READY = !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
if (CLOUDINARY_READY) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(cookieSession({
  name: 'familia_session',
  secret: SESSION_SECRET,
  maxAge: 180 * 24 * 60 * 60 * 1000 // 180 dias
}));

// ---------- helper pra não repetir try/catch em toda rota ----------
function h(fn) {
  return (req, res) => fn(req, res).catch(err => {
    console.error(err);
    res.status(500).json({ error: 'erro_interno' });
  });
}

// ---------- Auth helpers ----------
async function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'not_authenticated' });
  }
  const user = await db.get('SELECT id, name, username, color, avatar, avatar_mode, home_lat, home_lng FROM users WHERE id = ?', [req.session.userId]);
  if (!user) {
    req.session = null;
    return res.status(401).json({ error: 'not_authenticated' });
  }
  req.user = user;
  next();
}
function auth(fn) { return [requireAuth, h(fn)]; }

function publicUser(u) {
  return {
    id: u.id, name: u.name, username: u.username, color: u.color,
    avatar: u.avatar || null, avatar_mode: u.avatar_mode || 'auto',
    home_lat: u.home_lat ?? null, home_lng: u.home_lng ?? null
  };
}

// Bonequinhos disponíveis pra escolher como avatar — mantém a mesma lista do front (public/app.js).
const AVATARES_VALIDOS = ['dormindo', 'sentado', 'deitado', 'bike', 'moto', 'carro', 'andando', 'correndo'];

// Distância em metros entre duas coordenadas (fórmula de Haversine).
function distanciaMetros(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Hora local em Cuiabá (UTC-4, sem horário de verão), a partir da hora UTC do servidor.
function horaLocalCuiaba(date = new Date()) {
  return (date.getUTCHours() + 24 - 4) % 24;
}

// Decide o bonequinho automático a partir da velocidade do GPS (km/h), do horário local
// (America/Cuiaba, UTC-4, fixo — não tem horário de verão no Brasil hoje em dia) e de estar
// perto de casa. Devolve null quando não tem dado suficiente pra decidir (mantém o que já tinha).
function avatarAutomatico({ speedKmh, hour, pertoDeCasa }) {
  if (speedKmh == null || speedKmh < 0) return null;
  if (speedKmh < 2) {
    // Parado em casa: deitado de madrugada/noite, sentado durante o dia.
    // Parado fora de casa: sempre sentado.
    if (pertoDeCasa) return (hour >= 22 || hour < 7) ? 'deitado' : 'sentado';
    return 'sentado';
  }
  if (speedKmh < 7) return 'andando';
  if (speedKmh < 15) return 'correndo';
  // Rápido: não dá pra saber se é carro ou moto só pelo GPS, então assume carro.
  return 'carro';
}

// ---------- Auth routes ----------
app.post('/api/register', h(async (req, res) => {
  const { name, username, password, code } = req.body || {};
  if (!name || !username || !password || !code) {
    return res.status(400).json({ error: 'campos_faltando' });
  }
  if (code !== FAMILY_CODE) {
    return res.status(403).json({ error: 'codigo_invalido' });
  }
  const existing = await db.get('SELECT id FROM users WHERE username = ?', [username.toLowerCase()]);
  if (existing) return res.status(409).json({ error: 'usuario_existe' });

  // Paleta neutra e discreta (tons dessaturados) em vez de cores vibrantes por pessoa
  const colors = ['#7c8aa3', '#8a8378', '#7c9389', '#93838a', '#7f8378', '#848a93', '#9a8c7c', '#6f7b84'];
  const countRow = await db.get('SELECT COUNT(*) AS c FROM users', []);
  const color = colors[Number(countRow.c) % colors.length];

  const hash = bcrypt.hashSync(password, 10);
  const info = await db.run(
    'INSERT INTO users (name, username, password_hash, color) VALUES (?, ?, ?, ?)',
    [name.trim(), username.toLowerCase().trim(), hash, color]
  );

  req.session.userId = info.lastInsertRowid;
  const user = await db.get('SELECT id, name, username, color FROM users WHERE id = ?', [info.lastInsertRowid]);
  res.json({ user: publicUser(user) });
}));

app.post('/api/login', h(async (req, res) => {
  const { username, password } = req.body || {};
  const user = await db.get('SELECT * FROM users WHERE username = ?', [(username || '').toLowerCase().trim()]);
  if (!user || !bcrypt.compareSync(password || '', user.password_hash)) {
    return res.status(401).json({ error: 'credenciais_invalidas' });
  }
  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
}));

app.post('/api/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.get('/api/me', ...auth(async (req, res) => {
  res.json({ user: req.user });
}));

app.get('/api/family', ...auth(async (req, res) => {
  const users = await db.all('SELECT id, name, username, color, avatar FROM users ORDER BY name', []);
  res.json({ users });
}));

// Escolher o bonequinho do avatar: um fixo (modo manual), "usar iniciais" (manual, sem bonequinho)
// ou "auto" (volta a deixar o servidor trocar sozinho pela velocidade do GPS).
app.post('/api/me/avatar', ...auth(async (req, res) => {
  let { avatar } = req.body || {};
  if (avatar === 'auto') {
    await db.run("UPDATE users SET avatar_mode = 'auto' WHERE id = ?", [req.user.id]);
    const row = await db.get('SELECT avatar FROM users WHERE id = ?', [req.user.id]);
    return res.json({ ok: true, avatar_mode: 'auto', avatar: row.avatar });
  }
  avatar = avatar || null;
  if (avatar !== null && !AVATARES_VALIDOS.includes(avatar)) {
    return res.status(400).json({ error: 'avatar_invalido' });
  }
  await db.run("UPDATE users SET avatar = ?, avatar_mode = 'manual' WHERE id = ?", [avatar, req.user.id]);
  io.emit('user:update', { id: req.user.id, avatar });
  res.json({ ok: true, avatar_mode: 'manual', avatar });
}));

// Marca a localização atual como "minha casa" — usado só pra decidir o bonequinho "dormindo" automático.
app.post('/api/me/home', ...auth(async (req, res) => {
  const { lat, lng } = req.body || {};
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return res.status(400).json({ error: 'coordenadas_invalidas' });
  }
  await db.run('UPDATE users SET home_lat = ?, home_lng = ? WHERE id = ?', [lat, lng, req.user.id]);
  res.json({ ok: true });
}));

// ---------- Localização (check-in manual) ----------
app.post('/api/location', ...auth(async (req, res) => {
  const { lat, lng, label, accuracy, speed } = req.body || {};
  const now = new Date().toISOString();
  // Pega a posição anterior ANTES de sobrescrever — serve de reserva pra calcular a velocidade
  // quando o aparelho não manda (comum em computador, sem GPS de verdade, só wifi).
  const anterior = await db.get('SELECT lat, lng, updated_at FROM locations WHERE user_id = ?', [req.user.id]);
  // Atualizações automáticas (só GPS, sem label) não apagam o texto do local que a pessoa escolheu.
  await db.run(`
    INSERT INTO locations (user_id, lat, lng, label, accuracy, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, accuracy=excluded.accuracy, updated_at=excluded.updated_at,
      label=COALESCE(excluded.label, locations.label)
  `, [req.user.id, lat ?? null, lng ?? null, label ?? null, accuracy ?? null, now]);
  const row = await db.get('SELECT label FROM locations WHERE user_id = ?', [req.user.id]);
  const payload = { userId: req.user.id, lat, lng, label: row?.label ?? label ?? null, accuracy, updated_at: now };
  io.emit('location:update', payload);

  // Bonequinho automático, só pra quem está no modo "auto" e mandou posição válida.
  if (req.user.avatar_mode === 'auto' && typeof lat === 'number' && typeof lng === 'number') {
    let speedKmh = typeof speed === 'number' && speed >= 0 ? speed * 3.6 : null; // speed chega em m/s
    if (speedKmh == null && anterior && anterior.lat != null && anterior.lng != null) {
      // Sem velocidade do aparelho (comum em computador): calcula pela distância até a posição
      // anterior dividida pelo tempo entre as duas atualizações.
      const segundos = (new Date(now) - new Date(anterior.updated_at)) / 1000;
      if (segundos >= 5 && segundos <= 30 * 60) {
        const metros = distanciaMetros(lat, lng, anterior.lat, anterior.lng);
        speedKmh = (metros / segundos) * 3.6;
      }
    }
    const pertoDeCasa = req.user.home_lat != null && req.user.home_lng != null &&
      distanciaMetros(lat, lng, req.user.home_lat, req.user.home_lng) <= 150;
    const novoAvatar = avatarAutomatico({ speedKmh, hour: horaLocalCuiaba(), pertoDeCasa });
    if (novoAvatar && novoAvatar !== req.user.avatar) {
      await db.run('UPDATE users SET avatar = ? WHERE id = ?', [novoAvatar, req.user.id]);
      io.emit('user:update', { id: req.user.id, avatar: novoAvatar });
    }
  }

  res.json({ ok: true });
}));

app.get('/api/locations', ...auth(async (req, res) => {
  const rows = await db.all(`
    SELECT u.id AS user_id, u.name, u.color, u.avatar, l.lat, l.lng, l.label, l.accuracy, l.updated_at
    FROM users u LEFT JOIN locations l ON l.user_id = u.id
    ORDER BY u.name
  `, []);
  res.json({ locations: rows });
}));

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
app.get('/api/events', ...auth(async (req, res) => {
  const today = todayISO();
  const horizon = addDaysISO(today, 730); // até 2 anos à frente, só pra achar a "próxima"

  const rows = await db.all(`
    SELECT e.*, u.name AS owner_name, u.color AS owner_color
    FROM events e JOIN users u ON u.id = e.owner_id
    WHERE e.visibility = 'shared' OR e.owner_id = ?
  `, [req.user.id]);

  const events = rows.map(ev => {
    if (ev.recurrence === 'once') {
      return { ...ev, effective_date: ev.date, is_recurring: false };
    }
    const next = expandOccurrences(ev, today, horizon)[0];
    return { ...ev, effective_date: next || ev.date, is_recurring: true };
  });
  events.sort((a, b) => (a.effective_date + (a.time || '')).localeCompare(b.effective_date + (b.time || '')));
  res.json({ events });
}));

app.post('/api/events', ...auth(async (req, res) => {
  const { title, notes, date, time, visibility, recurrence, adjustBusinessDay } = req.body || {};
  if (!title || !date) return res.status(400).json({ error: 'campos_faltando' });
  const vis = visibility === 'private' ? 'private' : 'shared';
  const rec = ['once', 'weekly', 'monthly'].includes(recurrence) ? recurrence : 'once';
  const adjust = rec === 'monthly' && !!adjustBusinessDay ? 1 : 0;
  const info = await db.run(`
    INSERT INTO events (owner_id, title, notes, date, time, visibility, recurrence, adjust_business_day)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `, [req.user.id, title.trim(), notes || null, date, time || null, vis, rec, adjust]);
  const event = await db.get(`
    SELECT e.*, u.name AS owner_name, u.color AS owner_color
    FROM events e JOIN users u ON u.id = e.owner_id WHERE e.id = ?
  `, [info.lastInsertRowid]);
  io.emit('event:new', event);
  res.json({ event });
}));

app.delete('/api/events/:id', ...auth(async (req, res) => {
  const event = await db.get('SELECT * FROM events WHERE id = ?', [req.params.id]);
  if (!event) return res.status(404).json({ error: 'nao_encontrado' });
  if (event.owner_id !== req.user.id) return res.status(403).json({ error: 'sem_permissao' });
  await db.run('DELETE FROM events WHERE id = ?', [req.params.id]);
  io.emit('event:delete', { id: Number(req.params.id) });
  res.json({ ok: true });
}));

// ---------- Chat ----------
app.get('/api/messages', ...auth(async (req, res) => {
  const rows = await db.all(`
    SELECT m.*, u.name AS user_name, u.color AS user_color
    FROM messages m JOIN users u ON u.id = m.user_id
    ORDER BY m.id DESC LIMIT 200
  `, []);
  res.json({ messages: rows.reverse() });
}));

app.post('/api/messages', ...auth(async (req, res) => {
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'texto_vazio' });
  const info = await db.run('INSERT INTO messages (user_id, text) VALUES (?, ?)', [req.user.id, text.trim()]);
  const message = await db.get(`
    SELECT m.*, u.name AS user_name, u.color AS user_color
    FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?
  `, [info.lastInsertRowid]);
  io.emit('message:new', message);
  res.json({ message });
}));

// ---------- Fotos (Cloudinary) ----------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) return cb(new Error('tipo_invalido'));
    cb(null, true);
  }
});

function uploadToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: 'familia-app', resource_type: 'image' },
      (err, result) => err ? reject(err) : resolve(result)
    );
    stream.end(buffer);
  });
}

app.get('/api/photos', ...auth(async (req, res) => {
  const rows = await db.all(`
    SELECT p.*, u.name AS user_name, u.color AS user_color
    FROM photos p JOIN users u ON u.id = p.user_id
    ORDER BY p.id DESC LIMIT 100
  `, []);
  res.json({ photos: rows });
}));

app.post('/api/photos', requireAuth, upload.single('photo'), h(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'sem_arquivo' });
  if (!CLOUDINARY_READY) return res.status(503).json({ error: 'cloudinary_nao_configurado' });
  const caption = (req.body && req.body.caption) || null;

  const result = await uploadToCloudinary(req.file.buffer);
  const info = await db.run(
    'INSERT INTO photos (user_id, url, public_id, caption) VALUES (?, ?, ?, ?)',
    [req.user.id, result.secure_url, result.public_id, caption]
  );
  const photo = await db.get(`
    SELECT p.*, u.name AS user_name, u.color AS user_color
    FROM photos p JOIN users u ON u.id = p.user_id WHERE p.id = ?
  `, [info.lastInsertRowid]);
  io.emit('photo:new', photo);
  res.json({ photo });
}));

app.delete('/api/photos/:id', ...auth(async (req, res) => {
  const photo = await db.get('SELECT * FROM photos WHERE id = ?', [req.params.id]);
  if (!photo) return res.status(404).json({ error: 'nao_encontrado' });
  if (photo.user_id !== req.user.id) return res.status(403).json({ error: 'sem_permissao' });
  await db.run('DELETE FROM photos WHERE id = ?', [req.params.id]);
  if (CLOUDINARY_READY && photo.public_id) {
    cloudinary.uploader.destroy(photo.public_id).catch(() => {});
  }
  io.emit('photo:delete', { id: Number(req.params.id) });
  res.json({ ok: true });
}));

// ---------- Static frontend ----------
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

db.migrate()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`App da família rodando em http://localhost:${PORT}`);
      console.log(`Código de convite para registro: ${FAMILY_CODE}`);
      console.log(`Banco: ${process.env.TURSO_DATABASE_URL ? 'Turso (persistente)' : 'arquivo local (descartável)'}`);
      console.log(`Fotos: ${CLOUDINARY_READY ? 'Cloudinary (persistente)' : 'NÃO CONFIGURADO — upload de fotos vai falhar'}`);
    });
  })
  .catch(err => {
    console.error('Falha ao preparar o banco de dados:', err);
    process.exit(1);
  });
