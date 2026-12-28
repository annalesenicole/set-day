// builds the list of set day events (shoots, creating days, to-dos) from saved state — shared by the ics feed and google sync
const pad = n => String(n).padStart(2, '0');
const okDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const hm = t => { if (!/^\d{1,2}:\d{2}/.test(String(t || ''))) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const local = (date, mins) => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d, 0, mins)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:00`; };

// returns [{ uid, allDay, start, end, title, location, desc }] — all-day: start/end 'YYYY-MM-DD' (end exclusive); timed: 'YYYY-MM-DDTHH:MM:00' new york wall time
function buildEvents(d) {
  if (!d || typeof d !== 'object') return [];
  const inc = Object.assign({ shoots: true, days: true, todos: true }, d.feedInc || {});
  const locs = Array.isArray(d.locs) ? d.locs : [], crew = Array.isArray(d.crew) ? d.crew : [];
  const ev = [];
  if (inc.shoots) for (const s of (d.shoots || [])) {
    if (!okDate(s.date)) continue;
    const ls = (s.locs || []).map(x => locs.find(l => l.id === x)).filter(Boolean);
    const loc = ls[0] ? [ls[0].name, ls[0].address].filter(Boolean).join(', ') : '';
    const who = (s.crew || []).map(c => { const p = crew.find(x => x.id === c.who) || {}; return [p.name, c.role || p.role].filter(Boolean).join(' — ') + (c.call ? ' (' + c.call + ')' : ''); }).filter(Boolean);
    const shots = (s.shots || []).length;
    const kind = s.kind || 'shooting';
    const desc = [[kind, s.type, s.status].filter(Boolean).join(' · '), s.client ? 'for ' + s.client : '', s.concept, who.length ? 'crew: ' + who.join(', ') : '', shots ? shots + ' shots on the list' : '', s.mood ? 'moodboard: ' + s.mood : '', s.rain ? 'rain plan: ' + s.rain : ''].filter(Boolean).join('\n');
    const c = hm(s.call), w = hm(s.wrap);
    const e = { uid: 'shoot-' + s.id, title: (kind === 'shooting' ? 'shoot' : kind) + ' · ' + (s.name || 'untitled'), location: loc, desc };
    if (c != null) { const end = w != null ? (w > c ? w : w + 1440) : c + 180; ev.push({ ...e, allDay: false, start: local(s.date, c), end: local(s.date, end) }); }
    else ev.push({ ...e, allDay: true, start: s.date, end: addDays(s.date, 1) });
  }
  if (inc.days) for (const x of (d.days || [])) {
    if (!okDate(x.date)) continue;
    const plan = (x.plan || []).map(p => (p.c ? '✓ ' : '· ') + p.t).join('\n');
    ev.push({ uid: 'day-' + x.id, allDay: true, start: x.date, end: addDays(x.date, 1), title: 'creating · ' + [x.kind, x.name].filter(Boolean).join(' — ') + (x.done ? ' ✓' : ''), location: '', desc: [x.hours ? x.hours + ' hrs' : '', plan, x.notes].filter(Boolean).join('\n') });
  }
  if (inc.todos) for (const t of (d.todos || [])) {
    if (!okDate(t.due)) continue;
    ev.push({ uid: 'todo-' + t.id, allDay: true, start: t.due, end: addDays(t.due, 1), title: (t.done ? '✓ ' : '') + 'to do · ' + (t.t || ''), location: '', desc: t.cat || '' });
  }
  return ev;
}
module.exports = { buildEvents };
