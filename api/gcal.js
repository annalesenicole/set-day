const { err, body, need, handler } = require('../lib/core');
const { readCalendar } = require('../lib/ical');
const OK_HOSTS = ['calendar.google.com', 'google.com', 'icloud.com', 'office365.com', 'outlook.com', 'live.com'];
module.exports = handler(async (req, res) => {
  need(req);
  if (req.method !== 'POST') throw err(405, 'method not allowed');
  let url = String(body(req).url || '').trim().replace(/^webcal:\/\//i, 'https://');
  let u; try { u = new URL(url); } catch (e) { throw err(400, 'that doesn\'t look like a calendar link'); }
  if (u.protocol !== 'https:') throw err(400, 'use the https calendar link');
  const host = u.hostname.toLowerCase();
  if (!OK_HOSTS.some(h => host === h || host.endsWith('.' + h))) throw err(400, 'paste the secret address from google calendar (calendar.google.com)');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
  let r;
  try { r = await fetch(u.toString(), { signal: ctl.signal, redirect: 'follow', headers: { accept: 'text/calendar,*/*' } }); }
  catch (e) { throw err(502, 'couldn\'t reach google calendar'); } finally { clearTimeout(t); }
  if (r.status === 404 || r.status === 403) throw err(400, 'google says that link isn\'t valid — copy the secret address again');
  if (!r.ok) throw err(502, 'google calendar answered ' + r.status);
  const text = await r.text();
  if (text.length > 8e6) throw err(400, 'calendar is too big');
  if (!/BEGIN:VCALENDAR/i.test(text)) throw err(400, 'that link isn\'t an ical calendar — use "secret address in ical format"');
  const now = Date.now();
  const events = readCalendar(text, now - 120 * 864e5, now + 400 * 864e5);
  const name = (text.match(/^X-WR-CALNAME:(.*)$/mi) || [])[1] || '';
  res.json({ events, name: name.trim(), at: now });
});
