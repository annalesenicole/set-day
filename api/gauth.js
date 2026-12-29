// start: GET /api/gauth?start=1 (signed in) -> { url } ; callback: google redirects here with ?code&state
const crypto = require('crypto');
const { db, err, need, handler, sign, verify } = require('../lib/core');
const G = require('../lib/google');
module.exports = handler(async (req, res) => {
  const back = (k, m) => { res.statusCode = 302; res.setHeader('Location', '/?google=' + k + (m ? '&m=' + encodeURIComponent(m) : '')); res.end(); };
  if (req.query.start) {
    const u = need(req);
    const bad = G.idProblem(); if (bad) throw err(500, bad);
    const state = sign({ u: u.u, x: Date.now() + 15 * 60e3, n: crypto.randomBytes(6).toString('hex'), g: 1 });
    return res.json({ url: G.authUrl(req, state), redirect: G.redirectUri(req) });
  }
  // c&c signs in to google through this already-approved address: hand its sign-ins straight back to c&c
  if (String(req.query.state || '').startsWith('cnc.')) {
    const q = new URLSearchParams();
    for (const k of ['code', 'state', 'error', 'scope']) if (req.query[k]) q.set(k, String(req.query[k]));
    res.statusCode = 302; res.setHeader('Location', 'https://c-c-ochre.vercel.app/api/gauth?' + q.toString()); return res.end();
  }
  if (req.query.error) return back(req.query.error === 'access_denied' ? 'denied' : 'error', String(req.query.error));
  const st = verify(String(req.query.state || ''));
  if (!st || !st.g || !req.query.code) return back('error', 'sign-in link expired — try again');
  let tok;
  try { tok = await G.exchange(String(req.query.code), req); } catch (e) { return back('error', e.message); }
  if (!tok.refresh_token) return back('error', 'google didn\'t give set day lasting access — remove set day at myaccount.google.com/permissions and connect again');
  const q = await db();
  const email = G.emailFrom(tok.id_token);
  await q`insert into setday_google (user_id, refresh_token, email, updated_at) values (${st.u}, ${tok.refresh_token}, ${email}, now())
          on conflict (user_id) do update set refresh_token = excluded.refresh_token, email = excluded.email, last_error = null, updated_at = now()`;
  try { const r = await G.sync(st.u); if (r && r.error) return back('error', r.error); } catch (e) { return back('error', e.message); }
  back('connected');
});
