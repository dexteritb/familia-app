(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let me = null;
  let family = [];
  let socket = null;
  let map = null;
  let markers = {}; // userId -> Leaflet marker
  let currentFilter = 'all';
  let eventsCache = [];

  // ---------- fetch helper ----------
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
      body: opts.body instanceof FormData ? opts.body : (opts.body ? JSON.stringify(opts.body) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'erro');
    return data;
  }

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function initials(name) {
    return (name || '?').trim().split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase();
  }

  // ---------- avatares animados ----------
  const AVATAR_OPTIONS = [
    { id: 'dormindo', emoji: '😴', label: 'Dormindo' },
    { id: 'sentado', emoji: '🧘', label: 'Sentado' },
    { id: 'deitado', emoji: '🛌', label: 'Deitado' },
    { id: 'bike', emoji: '🚴', label: 'De bike' },
    { id: 'moto', emoji: '🏍️', label: 'De moto' },
    { id: 'carro', emoji: '🚗', label: 'De carro' },
    { id: 'andando', emoji: '🚶', label: 'Andando' },
    { id: 'correndo', emoji: '🏃', label: 'Correndo' },
  ];
  function avatarById(id) { return AVATAR_OPTIONS.find(a => a.id === id); }
  // Preenche um elemento .avatar com o bonequinho animado da pessoa, ou com as iniciais se não tiver escolhido nenhum.
  function fillAvatar(el, user) {
    const opt = user && user.avatar ? avatarById(user.avatar) : null;
    el.style.background = (user && user.color) || '#4f7cff';
    if (opt) {
      el.innerHTML = `<span class="avatar-emoji anim-${opt.id}">${opt.emoji}</span>`;
    } else {
      el.textContent = initials(user && user.name);
    }
  }
  // Mesma coisa, mas devolve o HTML pronto pra usar dentro de outro elemento (ex: marcador do mapa).
  function avatarInnerHtml(user) {
    const opt = user && user.avatar ? avatarById(user.avatar) : null;
    return opt ? `<span class="avatar-emoji anim-${opt.id}">${opt.emoji}</span>` : escapeHtml(initials(user && user.name));
  }

  // ---------- Auth screens ----------
  $('#tab-login').addEventListener('click', () => {
    $('#tab-login').classList.add('active');
    $('#tab-register').classList.remove('active');
    $('#login-form').classList.remove('hidden');
    $('#register-form').classList.add('hidden');
  });
  $('#tab-register').addEventListener('click', () => {
    $('#tab-register').classList.add('active');
    $('#tab-login').classList.remove('active');
    $('#register-form').classList.remove('hidden');
    $('#login-form').classList.add('hidden');
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const { user } = await api('/api/login', {
        method: 'POST',
        body: { username: $('#login-username').value, password: $('#login-password').value }
      });
      onAuthed(user);
    } catch (err) {
      $('#login-error').textContent = 'Usuário ou senha incorretos.';
    }
  });

  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#register-error').textContent = '';
    try {
      const { user } = await api('/api/register', {
        method: 'POST',
        body: {
          name: $('#reg-name').value,
          username: $('#reg-username').value,
          password: $('#reg-password').value,
          code: $('#reg-code').value
        }
      });
      onAuthed(user);
    } catch (err) {
      const msgs = {
        codigo_invalido: 'Código da família incorreto.',
        usuario_existe: 'Esse nome de usuário já existe.',
        campos_faltando: 'Preencha todos os campos.'
      };
      $('#register-error').textContent = msgs[err.message] || 'Não foi possível criar a conta.';
    }
  });

  async function onAuthed(user) {
    me = user;
    $('#auth-screen').classList.add('hidden');
    $('#app-screen').classList.remove('hidden');
    $('#me-name').textContent = me.name;
    fillAvatar($('#me-avatar'), me);
    await loadFamily();
    initMap();
    await Promise.all([loadLocations(), loadEvents(), loadMessages(), loadPhotos()]);
    connectSocket();
    setupAutoLocation();
    // Avisa o app nativo do iPhone (quando existir) que o login foi feito, pra ele
    // guardar a sessão e conseguir mandar a localização em segundo plano.
    try { window.webkit?.messageHandlers?.familia?.postMessage({ acao: 'logado' }); } catch (e) {}
  }

  // ---------- escolher avatar ----------
  function openAvatarModal() {
    const grid = $('#avatar-grid');
    grid.innerHTML = '';
    const autoOn = me.avatar_mode === 'auto';
    const autoDiv = document.createElement('div');
    autoDiv.className = 'avatar-option' + (autoOn ? ' selected' : '');
    autoDiv.innerHTML = `<span class="avatar-emoji">🔄</span><span class="label">Automático</span>`;
    autoDiv.addEventListener('click', () => saveAvatar('auto'));
    grid.appendChild(autoDiv);
    AVATAR_OPTIONS.forEach(opt => {
      const div = document.createElement('div');
      div.className = 'avatar-option' + (!autoOn && me.avatar === opt.id ? ' selected' : '');
      div.innerHTML = `<span class="avatar-emoji anim-${opt.id}">${opt.emoji}</span><span class="label">${opt.label}</span>`;
      div.addEventListener('click', () => saveAvatar(opt.id));
      grid.appendChild(div);
    });
    $('#avatar-hint').textContent = autoOn
      ? 'No automático, o bonequinho troca sozinho pela sua velocidade (parado em casa à noite = dormindo; andando/correndo pela velocidade; rápido sempre vira carro).'
      : 'Avatar fixo — não troca sozinho até você escolher "Automático" de novo.';
    $('#avatar-modal').classList.remove('hidden');
  }
  async function saveAvatar(avatarId) {
    try {
      const resp = await api('/api/me/avatar', { method: 'POST', body: { avatar: avatarId } });
      me.avatar_mode = resp.avatar_mode;
      me.avatar = resp.avatar;
      fillAvatar($('#me-avatar'), me);
      const mine = family.find(u => u.id === me.id);
      if (mine) { mine.avatar = resp.avatar; }
      $('#avatar-modal').classList.add('hidden');
      renderLocations();
    } catch (e) {}
  }
  $('#me-avatar').addEventListener('click', openAvatarModal);
  $('#avatar-cancel').addEventListener('click', () => $('#avatar-modal').classList.add('hidden'));
  $('#avatar-remove').addEventListener('click', () => saveAvatar(null));

  // Marca a posição atual como "minha casa" — só usado pelo avatar automático pra saber
  // quando a pessoa está parada em casa à noite (bonequinho "dormindo").
  $('#home-btn')?.addEventListener('click', () => {
    if (!navigator.geolocation) return;
    $('#home-btn').textContent = 'Obtendo localização…';
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await api('/api/me/home', { method: 'POST', body: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
          $('#home-btn').textContent = '🏠 Casa marcada!';
        } catch (e) {
          $('#home-btn').textContent = 'Não deu pra marcar, tenta de novo';
        }
        setTimeout(() => { $('#home-btn').textContent = '🏠 Marcar minha casa aqui'; }, 2500);
      },
      () => { $('#home-btn').textContent = 'Sem acesso ao GPS'; setTimeout(() => { $('#home-btn').textContent = '🏠 Marcar minha casa aqui'; }, 2500); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  // ---------- localização automática ----------
  // O iPhone não deixa um app instalado pela web rodar em segundo plano de verdade.
  // Então atualizamos a localização sozinhos sempre que o app é aberto ou volta a ficar
  // visível (sair e voltar, trocar de app e retornar, etc.) — o mais perto que dá de
  // "acordar sozinho" sem um app nativo.
  let autoLocationTimer = null;
  let watchId = null;
  let ultimoEnvioLoc = 0;
  function enviarLocalizacao(pos) {
    const agora = Date.now();
    if (agora - ultimoEnvioLoc < 20 * 1000) return; // evita mandar demais (watchPosition pode disparar muito rápido)
    ultimoEnvioLoc = agora;
    api('/api/location', {
      method: 'POST',
      body: {
        lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy,
        // Velocidade em m/s, quando o GPS consegue estimar (ajuda o avatar automático a saber
        // se a pessoa está parada, andando ou em veículo). null quando não tem essa info.
        speed: typeof pos.coords.speed === 'number' ? pos.coords.speed : null
      }
    }).catch(() => {});
  }
  function silentLocationUpdate() {
    if (!me || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      enviarLocalizacao,
      () => { /* sem permissão ou sem sinal: ignora silenciosamente */ },
      { enableHighAccuracy: true, maximumAge: 30 * 1000, timeout: 15000 }
    );
  }
  function pararWatch() {
    if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  }
  function iniciarWatch() {
    if (!me || !navigator.geolocation || watchId != null) return;
    // Rastreamento contínuo enquanto a tela estiver aberta: atualiza assim que a pessoa se move,
    // em vez de só perguntar de tempos em tempos — é o que dá pra fazer num app pelo navegador
    // (o iPhone não deixa rodar em segundo plano de verdade sem ser app nativo instalado).
    watchId = navigator.geolocation.watchPosition(
      enviarLocalizacao,
      () => {},
      { enableHighAccuracy: true, maximumAge: 15 * 1000, timeout: 20000 }
    );
  }
  function setupAutoLocation() {
    silentLocationUpdate(); // ao abrir o app
    iniciarWatch();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { silentLocationUpdate(); iniciarWatch(); }
      else { pararWatch(); } // economiza bateria quando a tela não está em uso
    });
    window.addEventListener('pageshow', () => { silentLocationUpdate(); iniciarWatch(); });
    if (autoLocationTimer) clearInterval(autoLocationTimer);
    autoLocationTimer = setInterval(() => {
      // reforço: se o watchPosition não disparar nesse aparelho, isso garante uma atualização
      if (document.visibilityState === 'visible') silentLocationUpdate();
    }, 2 * 60 * 1000); // a cada 2min, enquanto o app estiver aberto na tela
  }

  $('#logout-btn').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' });
    try { window.webkit?.messageHandlers?.familia?.postMessage({ acao: 'saiu' }); } catch (e) {}
    location.reload();
  });

  // ---------- try session on load ----------
  (async () => {
    try {
      const { user } = await api('/api/me');
      onAuthed(user);
    } catch (e) { /* not logged in */ }
  })();

  // ---------- nav ----------
  $$('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.view').forEach(v => v.classList.add('hidden'));
      $(`#view-${btn.dataset.view}`).classList.remove('hidden');
    });
  });

  // ---------- family ----------
  async function loadFamily() {
    const { users } = await api('/api/family');
    family = users;
  }
  function userById(id) { return family.find(u => u.id === id); }

  // ---------- socket ----------
  function connectSocket() {
    socket = io();
    socket.on('location:update', (loc) => { upsertLocation(loc); renderLocations(); });
    socket.on('user:update', ({ id, avatar }) => {
      const u = userById(id);
      if (u) u.avatar = avatar;
      const loc = locationsData.find(l => l.user_id === id);
      if (loc) loc.avatar = avatar;
      renderLocations();
    });
    socket.on('event:new', (ev) => { eventsCache.push(ev); renderEvents(); });
    socket.on('event:delete', ({ id }) => { eventsCache = eventsCache.filter(e => e.id !== id); renderEvents(); });
    socket.on('message:new', (msg) => { appendMessage(msg); });
    socket.on('photo:new', (p) => { prependPhoto(p); });
    socket.on('photo:delete', ({ id }) => {
      const el = document.querySelector(`[data-photo-id="${id}"]`);
      if (el) el.remove();
    });
  }

  // ================= LOCALIZAÇÃO =================
  let locationsData = [];

  function initMap() {
    map = L.map('location-map', { zoomControl: false, attributionControl: false }).setView([-4.275, -55.98], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
  }

  function upsertLocation(loc) {
    const idx = locationsData.findIndex(l => l.user_id === loc.userId);
    const u = userById(loc.userId) || {};
    const row = { user_id: loc.userId, name: u.name, color: u.color, avatar: u.avatar, lat: loc.lat, lng: loc.lng, label: loc.label, updated_at: loc.updated_at };
    if (idx >= 0) locationsData[idx] = row; else locationsData.push(row);
  }

  async function loadLocations() {
    const { locations } = await api('/api/locations');
    locationsData = locations;
    renderLocations();
  }

  function renderLocations() {
    const list = $('#location-list');
    list.innerHTML = '';
    const bounds = [];
    Object.values(markers).forEach(m => map.removeLayer(m));
    markers = {};

    locationsData.forEach(loc => {
      const li = document.createElement('li');
      li.className = 'location-item';
      const av = document.createElement('span');
      av.className = 'avatar';
      fillAvatar(av, loc);
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.innerHTML = `<div class="name"></div><div class="label"></div><div class="time"></div>`;
      meta.querySelector('.name').textContent = loc.name || '—';
      const hasFix = typeof loc.lat === 'number' && typeof loc.lng === 'number';
      meta.querySelector('.label').textContent = loc.label || (hasFix ? 'Localização automática' : 'Ainda não fez check-in');
      meta.querySelector('.time').textContent = loc.updated_at ? fmtTime(loc.updated_at) : '';
      li.appendChild(av); li.appendChild(meta);
      list.appendChild(li);

      if (typeof loc.lat === 'number' && typeof loc.lng === 'number') {
        const icon = L.divIcon({
          className: '',
          html: `<div style="background:${loc.color || '#4f7cff'};width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;overflow:hidden;color:#fff;font-size:11px;font-weight:700;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">${avatarInnerHtml(loc)}</div>`,
          iconSize: [30, 30], iconAnchor: [15, 15]
        });
        const marker = L.marker([loc.lat, loc.lng], { icon }).addTo(map)
          .bindPopup(`<b>${escapeHtml(loc.name || '')}</b><br>${escapeHtml(loc.label || '')}<br><small>${fmtTime(loc.updated_at)}</small>`);
        markers[loc.user_id] = marker;
        bounds.push([loc.lat, loc.lng]);
      }
    });

    if (bounds.length) {
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
    }
  }

  $('#checkin-btn').addEventListener('click', () => {
    $('#checkin-status').textContent = 'Obtendo localização do seu celular…';
    $('#checkin-modal').classList.remove('hidden');
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        $('#checkin-form').dataset.lat = pos.coords.latitude;
        $('#checkin-form').dataset.lng = pos.coords.longitude;
        $('#checkin-form').dataset.accuracy = pos.coords.accuracy;
        $('#checkin-status').textContent = `Localização obtida (precisão ~${Math.round(pos.coords.accuracy)}m). Dê um nome pra esse lugar e salve.`;
      },
      (err) => {
        $('#checkin-status').textContent = 'Não foi possível obter o GPS automaticamente. Você ainda pode salvar só o texto do local.';
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
  $('#checkin-cancel').addEventListener('click', () => {
    $('#checkin-modal').classList.add('hidden');
    delete $('#checkin-form').dataset.lat;
    delete $('#checkin-form').dataset.lng;
  });
  $('#checkin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = $('#checkin-form');
    const body = { label: $('#checkin-label').value.trim() };
    if (form.dataset.lat) { body.lat = parseFloat(form.dataset.lat); body.lng = parseFloat(form.dataset.lng); body.accuracy = parseFloat(form.dataset.accuracy); }
    await api('/api/location', { method: 'POST', body });
    $('#checkin-modal').classList.add('hidden');
    $('#checkin-label').value = '';
    delete form.dataset.lat; delete form.dataset.lng;
    await loadLocations();
  });

  // ================= AGENDA =================
  async function loadEvents() {
    const { events } = await api('/api/events');
    eventsCache = events;
    renderEvents();
    agendarAlarmes(events);
  }

  // ---------- alarme sonoro dos eventos ----------
  // Enquanto o app estiver aberto (ou a aba em 2º plano no computador), toca um alarme na
  // hora marcada do evento. Reagenda toda vez que a lista de eventos é recarregada, pra não
  // duplicar e pra já pegar eventos novos/editados.
  const alarmesAgendados = new Map(); // eventId -> timeoutId
  let audioCtx = null;
  let alarmeTocando = null; // intervalId do loop de som, enquanto a pessoa não aperta "Parar"

  function tocarBipe() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const agora = audioCtx.currentTime;
      [0, 0.35, 0.7].forEach((offset) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.frequency.value = 880;
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        const t = agora + offset;
        gain.gain.setValueAtTime(0.35, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        osc.start(t);
        osc.stop(t + 0.3);
      });
    } catch (e) {}
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  }

  function dispararAlarme(evento) {
    $('#alarm-title').textContent = evento.title;
    $('#alarm-time').textContent = (evento.time ? `às ${evento.time}` : 'hoje') + (evento.notes ? ' — ' + evento.notes : '');
    $('#alarm-banner').classList.remove('hidden');
    tocarBipe();
    if (alarmeTocando) clearInterval(alarmeTocando);
    alarmeTocando = setInterval(tocarBipe, 4000); // repete até a pessoa apertar "Parar"
    if (window.Notification && Notification.permission === 'granted') {
      try { new Notification(`⏰ ${evento.title}`, { body: evento.notes || 'Hora marcada chegou!' }); } catch (e) {}
    }
    try { window.webkit?.messageHandlers?.familia?.postMessage({ acao: 'alarme', titulo: evento.title }); } catch (e) {}
  }

  $('#alarm-stop')?.addEventListener('click', () => {
    if (alarmeTocando) { clearInterval(alarmeTocando); alarmeTocando = null; }
    $('#alarm-banner').classList.add('hidden');
  });

  // Pede permissão de notificação na 1ª interação (em navegador que suporta; no iPhone só
  // funciona se o app estiver instalado na tela de início — mesmo sem isso, o som e a
  // vibração funcionam com o app aberto). Também "destrava" o áudio: o celular só deixa tocar
  // som programado se ele já tiver sido iniciado dentro de um toque da pessoa — se o alarme
  // criasse o AudioContext só na hora de tocar (disparado por um timer, sem toque nenhum),
  // o som ficava mudo. Por isso cria e já toca um som bem curtinho aqui, no primeiro toque.
  function primeiraInteracao() {
    if (window.Notification && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      gain.gain.value = 0.0001; // praticamente inaudível, só pra destravar o áudio
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.05);
    } catch (e) {}
    document.removeEventListener('click', primeiraInteracao);
    document.removeEventListener('touchend', primeiraInteracao);
  }
  document.addEventListener('click', primeiraInteracao, { once: true });
  document.addEventListener('touchend', primeiraInteracao, { once: true });

  function agendarAlarmes(events) {
    // Limpa os alarmes agendados antes (evita duplicar quando a lista é recarregada).
    alarmesAgendados.forEach((id) => clearTimeout(id));
    alarmesAgendados.clear();
    const agora = Date.now();
    const JANELA_MAX = 20 * 60 * 60 * 1000; // só agenda o que acontece nas próximas 20h; o resto é pego no próximo recarregamento
    events.forEach((ev) => {
      if (!ev.time || !ev.effective_date) return; // sem hora marcada, não dá pra tocar alarme
      const horario = new Date(`${ev.effective_date}T${ev.time}:00`);
      const faltam = horario.getTime() - agora;
      if (faltam <= 0 || faltam > JANELA_MAX) return;
      const id = setTimeout(() => dispararAlarme(ev), faltam);
      alarmesAgendados.set(ev.id, id);
    });
    // Manda pro app nativo do iPhone (quando existir) agendar notificações de verdade do
    // sistema, que disparam mesmo com o app fechado — o alarme sonoro acima só funciona com
    // a página aberta. Manda todos os eventos com hora marcada, não só os das próximas 20h.
    try {
      const comHora = events.filter(ev => ev.time && ev.effective_date).map(ev => ({
        id: ev.id, title: ev.title, date: ev.effective_date, time: ev.time, notes: ev.notes || ''
      }));
      window.webkit?.messageHandlers?.familia?.postMessage({ acao: 'eventos', lista: comHora });
    } catch (e) {}
  }

  $$('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      renderEvents();
    });
  });

  const RECUR_LABEL = { weekly: 'Toda semana', monthly: 'Todo mês' };

  function renderEvents() {
    const list = $('#event-list');
    list.innerHTML = '';
    const effDate = (e) => e.effective_date || e.date;
    let evs = [...eventsCache].sort((a, b) => (effDate(a) + (a.time || '')).localeCompare(effDate(b) + (b.time || '')));
    if (currentFilter === 'shared') evs = evs.filter(e => e.visibility === 'shared');
    if (currentFilter === 'mine') evs = evs.filter(e => e.owner_id === me.id);

    if (!evs.length) {
      list.innerHTML = '<li class="hint">Nenhum evento por aqui ainda.</li>';
      return;
    }

    evs.forEach(ev => {
      const li = document.createElement('li');
      li.className = 'event-item';
      const d = effDate(ev);
      const dateLabel = (ev.recurrence !== 'once' ? 'Próx.: ' : '') +
        new Date(d + 'T' + (ev.time || '00:00')).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) + (ev.time ? ' · ' + ev.time : '');
      li.innerHTML = `
        <div class="row1">
          <div class="title"></div>
          <div class="date"></div>
        </div>
        <div class="notes"></div>
        <div>
          <span class="tag"></span>
          <span class="tag recur-tag"></span>
          <span class="owner"></span>
        </div>
      `;
      li.querySelector('.title').textContent = ev.title;
      li.querySelector('.date').textContent = dateLabel;
      li.querySelector('.notes').textContent = ev.notes || '';
      li.querySelector('.tag').textContent = ev.visibility === 'shared' ? '👪 Família' : '🔒 Só eu';
      const recurTag = li.querySelector('.recur-tag');
      if (RECUR_LABEL[ev.recurrence]) recurTag.textContent = RECUR_LABEL[ev.recurrence]; else recurTag.remove();
      li.querySelector('.owner').textContent = ev.owner_id === me.id ? '' : `por ${ev.owner_name}`;
      if (ev.owner_id === me.id) {
        const del = document.createElement('button');
        del.className = 'del-btn'; del.textContent = '🗑️';
        del.title = ev.recurrence !== 'once' ? 'Excluir toda a série' : 'Excluir';
        del.addEventListener('click', async () => {
          await api('/api/events/' + ev.id, { method: 'DELETE' });
          eventsCache = eventsCache.filter(x => x.id !== ev.id);
          renderEvents();
        });
        li.querySelector('.row1').appendChild(del);
      }
      list.appendChild(li);
    });
  }

  $('#new-event-btn').addEventListener('click', () => $('#event-modal').classList.remove('hidden'));
  $('#event-cancel').addEventListener('click', () => $('#event-modal').classList.add('hidden'));
  $('#event-recurrence').addEventListener('change', () => {
    const isMonthly = $('#event-recurrence').value === 'monthly';
    $('#event-adjust-row').classList.toggle('hidden', !isMonthly);
  });
  $('#event-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#event-error');
    const saveBtn = $('#event-save');
    errorEl.classList.add('hidden');
    errorEl.textContent = '';
    saveBtn.disabled = true;
    const textoOriginal = saveBtn.textContent;
    saveBtn.textContent = 'Salvando…';
    try {
      const visibility = document.querySelector('input[name=event-visibility]:checked').value;
      const recurrence = $('#event-recurrence').value;
      await api('/api/events', {
        method: 'POST',
        body: {
          title: $('#event-title').value,
          date: $('#event-date').value,
          time: $('#event-time').value,
          notes: $('#event-notes').value,
          visibility,
          recurrence,
          adjustBusinessDay: recurrence === 'monthly' ? $('#event-adjust').checked : false
        }
      });
      $('#event-modal').classList.add('hidden');
      $('#event-form').reset();
      $('#event-adjust-row').classList.add('hidden');
      await loadEvents();
    } catch (err) {
      // Antes essa falha ficava muda (parecia que o botão não fazia nada). Agora mostra o motivo.
      const msgs = { campos_faltando: 'Preencha pelo menos o título e a data.', not_authenticated: 'Sua sessão caiu — atualize a página e entre de novo.' };
      errorEl.textContent = msgs[err.message] || 'Não foi possível salvar o evento. Tenta de novo?';
      errorEl.classList.remove('hidden');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = textoOriginal;
    }
  });

  // ================= CHAT =================
  async function loadMessages() {
    const { messages } = await api('/api/messages');
    $('#chat-list').innerHTML = '';
    messages.forEach(appendMessage);
  }

  function appendMessage(msg) {
    const li = document.createElement('li');
    li.className = 'chat-msg' + (msg.user_id === me.id ? ' mine' : '');
    li.innerHTML = `<div class="who"></div><div class="txt"></div><div class="time"></div>`;
    li.querySelector('.who').textContent = msg.user_name;
    li.querySelector('.txt').textContent = msg.text;
    li.querySelector('.time').textContent = fmtTime(msg.created_at);
    $('#chat-list').appendChild(li);
    $('#chat-list').scrollTop = $('#chat-list').scrollHeight;
  }

  $('#chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    await api('/api/messages', { method: 'POST', body: { text } });
  });

  // ================= FOTOS =================
  async function loadPhotos() {
    const { photos } = await api('/api/photos');
    $('#photo-feed').innerHTML = '';
    photos.forEach(prependPhoto);
  }

  function prependPhoto(p) {
    const existing = document.querySelector(`[data-photo-id="${p.id}"]`);
    if (existing) return;
    const card = document.createElement('div');
    card.className = 'photo-card';
    card.dataset.photoId = p.id;
    card.innerHTML = `
      <img src="${escapeHtml(p.url)}" alt="">
      <div class="photo-body">
        <span class="who"></span>
        <div class="caption"></div>
        <div class="time"></div>
      </div>
    `;
    card.querySelector('.who').textContent = p.user_name;
    card.querySelector('.caption').textContent = p.caption || '';
    card.querySelector('.time').textContent = fmtTime(p.created_at);
    if (p.user_id === me.id) {
      const del = document.createElement('button');
      del.className = 'del-btn'; del.textContent = '🗑️';
      del.addEventListener('click', async () => {
        await api('/api/photos/' + p.id, { method: 'DELETE' });
        card.remove();
      });
      card.querySelector('.photo-body').appendChild(del);
    }
    $('#photo-feed').prepend(card);
  }

  $('#new-photo-btn').addEventListener('click', () => $('#photo-modal').classList.remove('hidden'));
  $('#photo-cancel').addEventListener('click', () => $('#photo-modal').classList.add('hidden'));
  $('#photo-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('#photo-file').files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('photo', file);
    fd.append('caption', $('#photo-caption').value);
    await api('/api/photos', { method: 'POST', body: fd });
    $('#photo-modal').classList.add('hidden');
    $('#photo-form').reset();
  });

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
})();
