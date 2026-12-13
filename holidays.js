// Feriados nacionais brasileiros (datas fixas + móveis baseadas na Páscoa).
// Carnaval e Corpus Christi são ponto facultativo na maioria dos lugares,
// mas entram aqui porque normalmente são tratados como "não é dia útil" no dia a dia.

function pad2(n) { return String(n).padStart(2, '0'); }
function toISO(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }

function easterDate(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=março, 4=abril
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addDaysISO(date, days) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return toISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

const cache = new Map();

function nationalHolidays(year) {
  if (cache.has(year)) return cache.get(year);
  const easter = easterDate(year);
  const set = new Set([
    toISO(year, 1, 1),   // Confraternização Universal
    toISO(year, 4, 21),  // Tiradentes
    toISO(year, 5, 1),   // Dia do Trabalho
    toISO(year, 9, 7),   // Independência
    toISO(year, 10, 12), // N. Sra. Aparecida
    toISO(year, 11, 2),  // Finados
    toISO(year, 11, 15), // Proclamação da República
    toISO(year, 11, 20), // Consciência Negra
    toISO(year, 12, 25), // Natal
    addDaysISO(easter, -48), // Segunda de Carnaval
    addDaysISO(easter, -47), // Terça de Carnaval
    addDaysISO(easter, -2),  // Sexta-feira Santa
    addDaysISO(easter, 60),  // Corpus Christi
  ]);
  cache.set(year, set);
  return set;
}

function isHoliday(iso) {
  const year = parseInt(iso.slice(0, 4), 10);
  return nationalHolidays(year).has(iso);
}

// Sábado/domingo -> segunda-feira. Se cair em feriado, avança pro próximo dia útil
// (e repete a checagem, caso o próximo dia também seja fim de semana/feriado).
function nextBusinessDay(iso) {
  let d = new Date(iso + 'T00:00:00Z');
  for (let guard = 0; guard < 15; guard++) {
    const dow = d.getUTCDay(); // 0=domingo, 6=sábado
    const cur = toISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    if (dow === 0) { d.setUTCDate(d.getUTCDate() + 1); continue; }
    if (dow === 6) { d.setUTCDate(d.getUTCDate() + 2); continue; }
    if (isHoliday(cur)) { d.setUTCDate(d.getUTCDate() + 1); continue; }
    return cur;
  }
  return toISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

module.exports = { nationalHolidays, isHoliday, nextBusinessDay };
