// direct google calendar sync: set day keeps its own "set day" calendar in her google account up to date
const crypto = require('crypto');
const { db, err } = require('./core');
const { buildEvents } = require('./events');
const API = () => process.env.GOOGLE_API_BASE || 'https://www.googleapis.com';
const TOKEN_URL = () => process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPES = 'openid email https://www.googleapis.com/auth/calendar.app.created';
const TZ = 'America/New_York';
const clean = v => String(v || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
const CID = () => clean(process.env.GOOGLE_CLIENT_ID), CSEC = () => clean(process.env.GOOGLE_CLIENT_SECRET);
const configured = () => !!(CID() && CSEC());
function idProblem() {
  const id = CID(), sec = CSEC();
  if (!id || !sec) return 'setup: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in vercel environment variables';
  if (/^GOCSPX-/i.test(id) || sec.endsWith('.apps.googleusercontent.com')) return 'setup: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET look swapped in vercel — the id ends in .apps.googleusercontent.com, the secret starts with GOCSPX-';
  if (!/^GOCSPX-/.test(sec)) return `setup: GOOGLE_CLIENT_SECRET looks wrong — it should start with GOCSPX-. set day is reading something that starts with "${sec.slice(0, 4)}" (${sec.length} characters)`;
  if (!id.endsWith('.apps.googleusercontent.com')) return `setup: GOOGLE_CLIENT_ID looks wrong — it should end in .apps.googleusercontent.com. set day is reading: "${id.length > 24 ? id.slice(0, 14) + '…' + id.slice(-10) : id}" (${id.length} characters, deployed ${process.env.VERCEL_GIT_COMMIT_SHA ? 'build ' + process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) : 'now'})`;
  return null;
}
function redirectUri(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || (host.startsWith('localhost') ? 'http' : 'https')).split(',')[0].trim();
  return `${proto}://${host}/api/gauth`;
}
function authUrl(req, state) {
  const q = new URLSearchParams({ client_id: CID(), redirect_uri: redirectUri(req), response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'select_account consent', include_granted_scopes: 'true', state });
  return AUTH_URL + '?' + q.toString();
}
async function tokenCall(params) {
  const r = await fetch(TOKEN_URL(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CID(), client_secret: CSEC(), ...params }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = j.error === 'invalid_client' ? 'google rejected the client secret — in google cloud open the set-day client, add a new secret, paste it into GOOGLE_CLIENT_SECRET in vercel and redeploy'
      : j.error === 'redirect_uri_mismatch' ? 'the redirect address in google cloud doesn\'t match — it must be exactly https://' + (params.redirect_uri || '').replace(/^https?:\/\//, '')
      : j.error === 'invalid_grant' && params.code ? 'google sign-in expired — tap connect google again'
      : (j.error_description || j.error || 'google sign-in failed');
    console.error('google token error', r.status, j.error, j.error_description);
    const e = err(r.status === 400 || r.status === 401 ? 400 : 502, why); e.g = j.error; throw e;
  }
  return j;
}
const exchange = (code, req) => tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(req) });
const refresh = rt => tokenCall({ grant_type: 'refresh_token', refresh_token: rt });
function emailFrom(idToken) { try { return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString()).email || ''; } catch (e) { return ''; } }

async function gapi(access, method, path, body) {
  const r = await fetch(API() + '/calendar/v3' + path, { method, headers: { authorization: 'Bearer ' + access, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 204) return { status: 204, json: null };
  const json = await r.json().catch(() => null);
  return { status: r.status, json };
}
const gid = uid => 'sd' + Buffer.from(String(uid)).toString('hex');
function toGoogle(e) {
  const body = {
    id: gid(e.uid), summary: e.title, location: e.location || '', description: e.desc || '',
    start: e.allDay ? { date: e.start } : { dateTime: e.start, timeZone: TZ },
    end: e.allDay ? { date: e.end } : { dateTime: e.end, timeZone: TZ },
  };
  const h = crypto.createHash('sha1').update(JSON.stringify([body.summary, body.location, body.description, body.start, body.end])).digest('hex').slice(0, 16);
  body.extendedProperties = { private: { sdh: h, sd: '1' } };
  return body;
}
async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } })); return out; }

async function status(userId) {
  const q = await db();
  const r = await q`select email, cal_id, last_sync, last_error from setday_google where user_id = ${userId}`;
  const g = r[0];
  return { configured: configured(), connected: !!g, email: g ? g.email : '', last_sync: g ? g.last_sync : null, last_error: g ? g.last_error : null };
}

async function sync(userId) {
  const q = await db();
  const row = (await q`select refresh_token, cal_id from setday_google where user_id = ${userId}`)[0];
  if (!row) return { skipped: 'not connected' };
  const fail = async msg => { await q`update setday_google set last_error = ${msg}, updated_at = now() where user_id = ${userId}`; return { error: msg }; };
  let access;
  try { access = (await refresh(row.refresh_token)).access_token; }
  catch (e) { return fail(e.g === 'invalid_grant' ? 'google access ended — connect google again' : ('google sign-in failed: ' + e.message)); }
  // make sure the set day calendar exists
  let cal = row.cal_id;
  if (cal) { const c = await gapi(access, 'GET', '/calendars/' + encodeURIComponent(cal)); if (c.status === 404 || c.status === 410) cal = null; else if (c.status >= 400) return fail('google calendar error ' + c.status); }
  if (!cal) {
    const c = await gapi(access, 'POST', '/calendars', { summary: 'set day', description: 'shoots, editing + creating days and to-dos from set day', timeZone: TZ });
    if (c.status >= 300 || !c.json || !c.json.id) { const m = c.json && c.json.error && c.json.error.message || ''; console.error('google calendar create', c.status, m); return fail(/has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(JSON.stringify(c.json || {})) ? 'the google calendar api isn\'t turned on — in google cloud search "google calendar api" (project personal-mode-app) and click enable, then tap sync now' : 'couldn\'t create the set day calendar (' + c.status + (m ? ': ' + m : '') + ')'); }
    cal = c.json.id;
    await q`update setday_google set cal_id = ${cal} where user_id = ${userId}`;
  }
  const C = '/calendars/' + encodeURIComponent(cal) + '/events';
  // what google has now
  const have = new Map(); let page = '';
  for (let guard = 0; guard < 20; guard++) {
    const r = await gapi(access, 'GET', C + '?maxResults=2500&showDeleted=false' + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    if (r.status >= 400) return fail('couldn\'t read the set day calendar (' + r.status + ')');
    for (const it of (r.json.items || [])) { const pv = (it.extendedProperties && it.extendedProperties.private) || {}; if (pv.sd === '1' || String(it.id).startsWith('sd')) have.set(it.id, pv.sdh || ''); }
    page = r.json.nextPageToken; if (!page) break;
  }
  // what set day has
  const st = (await q`select data from setday_state where user_id = ${userId}`)[0];
  const want = buildEvents(st && st.data).map(toGoogle);
  const wantIds = new Set(want.map(w => w.id));
  const ins = want.filter(w => !have.has(w.id)), upd = want.filter(w => have.has(w.id) && have.get(w.id) !== w.extendedProperties.private.sdh);
  const del = [...have.keys()].filter(id => !wantIds.has(id));
  const errors = [];
  await pool(ins, 4, async w => { let r = await gapi(access, 'POST', C, w); if (r.status === 409) r = await gapi(access, 'PUT', C + '/' + w.id, { ...w, status: 'confirmed' }); if (r.status >= 300) errors.push(r.status); });
  await pool(upd, 4, async w => { const r = await gapi(access, 'PUT', C + '/' + w.id, { ...w, status: 'confirmed' }); if (r.status >= 300) errors.push(r.status); });
  await pool(del, 4, async id => { const r = await gapi(access, 'DELETE', C + '/' + id); if (r.status >= 300 && r.status !== 404 && r.status !== 410) errors.push(r.status); });
  const msg = errors.length ? `${errors.length} event${errors.length > 1 ? 's' : ''} didn't sync (google said ${errors[0]})` : null;
  await q`update setday_google set last_sync = now(), last_error = ${msg}, updated_at = now() where user_id = ${userId}`;
  return { added: ins.length, updated: upd.length, removed: del.length, errors: errors.length };
}

async function disconnect(userId, removeCalendar) {
  const q = await db();
  const row = (await q`select refresh_token, cal_id from setday_google where user_id = ${userId}`)[0];
  if (!row) return;
  try {
    if (removeCalendar && row.cal_id) { const a = (await refresh(row.refresh_token)).access_token; await gapi(a, 'DELETE', '/calendars/' + encodeURIComponent(row.cal_id)); }
    await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(row.refresh_token), { method: 'POST' }).catch(() => {});
  } catch (e) {}
  await q`delete from setday_google where user_id = ${userId}`;
}
module.exports = { idProblem, configured, authUrl, exchange, emailFrom, sync, status, disconnect, redirectUri };
