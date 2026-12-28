const crypto = require('crypto');
const { db, handler } = require('../lib/core');
const { writeCalendar } = require('../lib/ical');
const pad = n => String(n).padStart(2, '0');
const ymd = s => String(s || '').replace(/-/g, '');
const nextDay = s => { const [y, m, d] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + 1)); return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`; };
const hm = t => { const [h, m] = String(t).split(':').map(Number); return isNaN(h) ? null : h * 60 + (m || 0); };
const stamp = (date, mins) => { let [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d, 0, mins)); return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00`; };
module.exports = handler(async (req, res) => {
  const id = parseInt(req.query.u, 10), key = String(req.query.k || '');
  const nope = () => { res.status(404).send('not found'); };
  if (!id || key.length < 12) return nope();
  const q = await db();
  const r = await q`select data from setday_state where user_id = ${id}`;
  const d = r[0] && r[0].data;
  const fk = d && String(d.feedKey || '');
  if (!fk || fk.length !== key.length || !crypto.timingSafeEqual(Buffer.from(fk), Buffer.from(key))) return nope();
  const inc = Object.assign({ shoots: true, days: true, todos: true }, d.feedInc || {});
  const locs = Array.isArray(d.locs) ? d.locs : [], crew = Array.isArray(d.crew) ? d.crew : [];
  const ev = [];
  const okDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  if (inc.shoots) for (const s of (d.shoots || [])) {
    if (!okDate(s.date)) continue;
    const ls = (s.locs || []).map(x => locs.find(l => l.id === x)).filter(Boolean);
    const loc = ls[0] ? [ls[0].name, ls[0].address].filter(Boolean).join(', ') : '';
    const who = (s.crew || []).map(c => { const p = crew.find(x => x.id === c.who) || {}; return [p.name, c.role || p.role].filter(Boolean).join(' — '); }).filter(Boolean);
    const shots = (s.shots || []).length;
    const desc = [[s.kind, s.type, s.status].filter(Boolean).join(' · '), s.client ? 'for ' + s.client : '', s.concept, who.length ? 'crew: ' + who.join(', ') : '', shots ? shots + ' shots on the list' : '', s.mood ? 'moodboard: ' + s.mood : ''].filter(Boolean).join('\n');
    const c = hm(s.call), w = hm(s.wrap);
    const e = { uid: 'shoot-' + s.id + '@setday', title: ((s.kind && s.kind !== 'shooting') ? s.kind : 'shoot') + ' · ' + (s.name || 'untitled'), location: loc, desc };
    if (c != null) { let end = w != null ? (w > c ? w : w + 1440) : c + 180; ev.push({ ...e, allDay: false, start: stamp(s.date, c), end: stamp(s.date, end) }); }
    else ev.push({ ...e, allDay: true, start: ymd(s.date), end: nextDay(s.date) });
  }
  if (inc.days) for (const x of (d.days || [])) {
    if (!okDate(x.date)) continue;
    const plan = (x.plan || []).map(p => (p.c ? '✓ ' : '· ') + p.t).join('\n');
    ev.push({ uid: 'day-' + x.id + '@setday', allDay: true, start: ymd(x.date), end: nextDay(x.date), title: 'creating · ' + [x.kind, x.name].filter(Boolean).join(' — ') + (x.done ? ' ✓' : ''), desc: [x.hours ? x.hours + ' hrs' : '', plan, x.notes].filter(Boolean).join('\n') });
  }
  if (inc.todos) for (const t of (d.todos || [])) {
    if (!okDate(t.due)) continue;
    ev.push({ uid: 'todo-' + t.id + '@setday', allDay: true, start: ymd(t.due), end: nextDay(t.due), title: (t.done ? '✓ ' : '') + 'to do · ' + (t.t || ''), desc: [t.cat].filter(Boolean).join('') });
  }
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="set-day.ics"');
  res.setHeader('Cache-Control', 'no-cache, max-age=0');
  res.status(200).send(writeCalendar('set day', ev));
});
