const { nextBusinessDay } = require('./holidays');

function pad2(n) { return String(n).padStart(2, '0'); }
function toISO(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }
function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}
function lastDayOfMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); } // m é 1-12

// Gera as datas de ocorrência de um evento dentro da janela [fromISO, toISO],
// aplicando o ajuste de dia útil quando for mensal e o evento pedir isso.
function expandOccurrences(event, fromISO, toISO_) {
  const { date, recurrence, adjust_business_day } = event;
  if (!date) return [];

  if (recurrence === 'weekly') {
    const occurrences = [];
    let cursor = new Date(date + 'T00:00:00Z');
    const to = new Date(toISO_ + 'T00:00:00Z');
    const from = new Date(fromISO + 'T00:00:00Z');
    let guard = 0;
    while (cursor <= to && guard < 500) {
      if (cursor >= from) {
        occurrences.push(toISO(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, cursor.getUTCDate()));
      }
      cursor.setUTCDate(cursor.getUTCDate() + 7);
      guard++;
    }
    return occurrences;
  }

  if (recurrence === 'monthly') {
    const { y, m, d } = parseISO(date);
    const occurrences = [];
    const to = new Date(toISO_ + 'T00:00:00Z');
    const from = new Date(fromISO + 'T00:00:00Z');
    let year = y, month = m;
    // recua até cobrir o início da janela, no máximo 36 meses pra trás
    for (let guard = 0; guard < 400; guard++) {
      const dayInMonth = Math.min(d, lastDayOfMonth(year, month));
      let iso = toISO(year, month, dayInMonth);
      if (adjust_business_day) iso = nextBusinessDay(iso);
      const occDate = new Date(iso + 'T00:00:00Z');
      if (occDate > to) break;
      if (occDate >= from) occurrences.push(iso);
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
    return occurrences;
  }

  // 'once'
  return (date >= fromISO && date <= toISO_) ? [date] : [];
}

module.exports = { expandOccurrences };
