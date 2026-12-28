// tiny iCal (.ics) reader + writer for set day — no dependencies
const DEF_TZ = 'America/New_York';

function unfold(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function parseLine(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const left = line.slice(0, i), value = line.slice(i + 1);
  const parts = left.split(';');
  const name = parts.shift().toUpperCase();
  const params = {};
  for (const p of parts) { const j = p.indexOf('='); if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, ''); }
  return { name, params, value };
}
const unesc = s => String(s || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

// wall-clock time in a zone -> UTC ms
function tzOffset(ms, tz) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = {}; for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - ms;
  } catch (e) { return tz === DEF_TZ ? 0 : tzOffset(ms, DEF_TZ); }
}
function wallToUtc(wall, tz) { // wall = ms of the wall time as if it were UTC
  let g = wall - tzOffset(wall, tz);
  g = wall - tzOffset(g, tz);
  return g;
}
const WINZONES = { 'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'SA Pacific Standard Time': 'America/Bogota' };
const zone = z => WINZONES[z] || z || DEF_TZ;

// value -> { allDay, wall (ms, wall clock as UTC), utc (ms) | null, tz }
function parseDT(prop) {
  if (!prop) return null;
  const v = prop.value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (!m[4] || prop.params.VALUE === 'DATE') return { allDay: true, wall, tz: null };
  if (m[7]) return { allDay: false, wall: null, utc: wall, tz: 'UTC' };
  const tz = zone(prop.params.TZID);
  return { allDay: false, wall, tz };
}
function durMs(s) {
  const m = String(s || '').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const v = ((+m[2] || 0) * 7 * 864e5) + ((+m[3] || 0) * 864e5) + ((+m[4] || 0) * 36e5) + ((+m[5] || 0) * 6e4) + ((+m[6] || 0) * 1e3);
  return m[1] === '-' ? -v : v;
}
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// expand an RRULE into wall-clock starts (ms), between dtstart and windowEnd
function expand(rule, startWall, endWall, max = 1500) {
  const r = {};
  for (const kv of String(rule).split(';')) { const [k, v] = kv.split('='); if (k) r[k.toUpperCase()] = v; }
  const freq = r.FREQ, iv = Math.max(1, +r.INTERVAL || 1), count = r.COUNT ? +r.COUNT : Infinity;
  let until = Infinity;
  if (r.UNTIL) { const d = parseDT({ value: r.UNTIL, params: {} }); if (d) until = d.utc != null ? d.utc + 14 * 36e5 : d.wall + 864e5 - 1; }
  const s = new Date(startWall), hh = s.getUTCHours(), mi = s.getUTCMinutes(), ss = s.getUTCSeconds();
  const at = (y, mo, d) => Date.UTC(y, mo, d, hh, mi, ss);
  const byday = (r.BYDAY || '').split(',').filter(Boolean).map(x => { const m = x.match(/^([+-]?\d+)?([A-Z]{2})$/); return m ? { n: m[1] ? +m[1] : 0, d: DAYS.indexOf(m[2]) } : null; }).filter(x => x && x.d >= 0);
  const bymd = (r.BYMONTHDAY || '').split(',').filter(Boolean).map(Number);
  const out = []; let n = 0;
  const push = t => { if (t < startWall) return true; if (t > until || n >= count) return false; n++; if (t <= endWall) out.push(t); return out.length < max; };
  const stop = t => t > endWall || t > until || n >= count;
  if (freq === 'DAILY') {
    for (let i = 0; ; i += iv) { const t = startWall + i * 864e5; if (stop(t) || !push(t)) break; if (i > 40000) break; }
  } else if (freq === 'WEEKLY') {
    const days = byday.length ? byday.map(b => b.d) : [s.getUTCDay()];
    const wk0 = startWall - ((s.getUTCDay() + 6) % 7) * 864e5; // monday of first week
    outer: for (let w = 0; w < 6000; w += iv) {
      const base = wk0 + w * 7 * 864e5;
      if (base - 7 * 864e5 > endWall || base > until) break;
      const ts = days.map(d => base + ((d + 6) % 7) * 864e5).sort((a, b) => a - b);
      for (const t of ts) { if (t < startWall) continue; if (stop(t) || !push(t)) break outer; }
    }
  } else if (freq === 'MONTHLY') {
    for (let k = 0; k < 2400; k += iv) {
      const y = s.getUTCFullYear() + Math.floor((s.getUTCMonth() + k) / 12), mo = (s.getUTCMonth() + k) % 12;
      if (at(y, mo, 1) > endWall || at(y, mo, 1) > until) break;
      const dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      let ts = [];
      if (byday.length) {
        for (const b of byday) {
          const all = []; for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, mo, d)).getUTCDay() === b.d) all.push(d);
          if (!b.n) all.forEach(d => ts.push(at(y, mo, d))); else { const d = b.n > 0 ? all[b.n - 1] : all[all.length + b.n]; if (d) ts.push(at(y, mo, d)); }
        }
      } else (bymd.length ? bymd : [s.getUTCDate()]).forEach(d => { const dd = d < 0 ? dim + d + 1 : d; if (dd >= 1 && dd <= dim) ts.push(at(y, mo, dd)); });
      ts.sort((a, b) => a - b);
      let go = true; for (const t of ts) { if (t < startWall) continue; if (stop(t) || !push(t)) { go = false; break; } }
      if (!go) break;
    }
  } else if (freq === 'YEARLY') {
    for (let k = 0; k < 300; k += iv) {
      const y = s.getUTCFullYear() + k, mo = s.getUTCMonth(), dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      if (s.getUTCDate() > dim) continue;
      const t = at(y, mo, s.getUTCDate()); if (stop(t) || !push(t)) break;
    }
  } else out.push(startWall);
  return out;
}

const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

function readCalendar(text, fromMs, toMs) {
  const lines = unfold(text);
  const evs = []; let cur = null, depth = 0;
  for (const ln of lines) {
    if (/^BEGIN:VEVENT/i.test(ln)) { cur = { props: {}, multi: {} }; depth = 0; continue; }
    if (!cur) continue;
    if (/^BEGIN:/i.test(ln)) { depth++; continue; }
    if (/^END:VEVENT/i.test(ln)) { evs.push(cur); cur = null; continue; }
    if (/^END:/i.test(ln)) { depth--; continue; }
    if (depth > 0) continue;
    const p = parseLine(ln); if (!p) continue;
    if (p.name === 'EXDATE') (cur.multi.EXDATE = cur.multi.EXDATE || []).push(p);
    else if (!cur.props[p.name]) cur.props[p.name] = p;
  }
  const overrides = new Set();
  for (const e of evs) if (e.props['RECURRENCE-ID'] && e.props.UID) { const d = parseDT(e.props['RECURRENCE-ID']); if (d) overrides.add(e.props.UID.value + '|' + (d.allDay ? isoDay(d.wall) : (d.utc != null ? d.utc : wallToUtc(d.wall, d.tz)))); }
  const out = [];
  for (const e of evs) {
    const P = e.props;
    if (P.STATUS && /CANCELLED/i.test(P.STATUS.value)) continue;
    const st = parseDT(P.DTSTART); if (!st) continue;
    const en = parseDT(P.DTEND);
    let len;
    if (en) len = st.allDay ? (en.wall - st.wall) : ((en.utc != null ? en.utc : wallToUtc(en.wall, en.tz)) - (st.utc != null ? st.utc : wallToUtc(st.wall, st.tz)));
    else if (P.DURATION) len = durMs(P.DURATION.value);
    else len = st.allDay ? 864e5 : 0;
    if (!(len >= 0)) len = 0;
    const uid = P.UID ? P.UID.value : '';
    const ex = new Set();
    (e.multi.EXDATE || []).forEach(x => x.value.split(',').forEach(v => { const d = parseDT({ value: v, params: x.params }); if (d) ex.add(d.allDay ? isoDay(d.wall) : (d.utc != null ? d.utc : wallToUtc(d.wall, d.tz || st.tz))); }));
    const base = { title: unesc(P.SUMMARY && P.SUMMARY.value) || '(no title)', location: unesc(P.LOCATION && P.LOCATION.value), desc: unesc(P.DESCRIPTION && P.DESCRIPTION.value).slice(0, 400), allDay: st.allDay };
    // starts as wall clock (all-day / zoned) or utc
    let starts;
    const winEndWall = toMs + 2 * 864e5;
    if (P.RRULE && !P['RECURRENCE-ID']) {
      const sw = st.utc != null ? st.utc : st.wall;
      starts = expand(P.RRULE.value, sw, winEndWall);
    } else starts = [st.utc != null ? st.utc : st.wall];
    for (const w of starts) {
      if (st.allDay) {
        const day = isoDay(w);
        if (ex.has(day) || (P.RRULE && overrides.has(uid + '|' + day))) continue;
        const endDay = isoDay(w + Math.max(864e5, len));
        if (w + Math.max(864e5, len) < fromMs || w > toMs) continue;
        out.push({ ...base, id: uid + '|' + day, start: day, end: endDay });
      } else {
        const u = st.utc != null ? w : wallToUtc(w, st.tz);
        if (ex.has(u) || (P.RRULE && overrides.has(uid + '|' + u))) continue;
        if (u + len < fromMs || u > toMs) continue;
        out.push({ ...base, id: uid + '|' + u, start: new Date(u).toISOString(), end: new Date(u + len).toISOString() });
      }
    }
  }
  out.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return out.slice(0, 3000);
}

// ---------- writer ----------
const escTxt = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const b = Buffer.from(line, 'utf8'); if (b.length <= 74) return line;
  const out = []; let cur = ''; let n = 0;
  for (const ch of line) { const l = Buffer.byteLength(ch); if (n + l > (out.length ? 73 : 74)) { out.push(cur); cur = ''; n = 0; } cur += ch; n += l; }
  out.push(cur); return out.join('\r\n ');
}
const NY_TZ = ['BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT', 'BEGIN:STANDARD', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD', 'END:VTIMEZONE'];
function writeCalendar(name, events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//set day//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + escTxt(name), 'X-WR-TIMEZONE:America/New_York', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H', ...NY_TZ];
  for (const e of events) {
    L.push('BEGIN:VEVENT', 'UID:' + e.uid, 'DTSTAMP:' + stamp);
    if (e.allDay) { L.push('DTSTART;VALUE=DATE:' + e.start, 'DTEND;VALUE=DATE:' + e.end); }
    else { L.push('DTSTART;TZID=America/New_York:' + e.start, 'DTEND;TZID=America/New_York:' + e.end); }
    L.push('SUMMARY:' + escTxt(e.title));
    if (e.location) L.push('LOCATION:' + escTxt(e.location));
    if (e.desc) L.push('DESCRIPTION:' + escTxt(e.desc));
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

module.exports = { readCalendar, writeCalendar };
