const { err, body, need, handler } = require('../lib/core');
const G = require('../lib/google');
module.exports = handler(async (req, res) => {
  const u = need(req);
  if (req.method === 'GET') return res.json(await G.status(u.u));
  if (req.method === 'POST') { const r = await G.sync(u.u); return res.json({ ...(await G.status(u.u)), result: r }); }
  if (req.method === 'DELETE') { await G.disconnect(u.u, !!body(req).remove); return res.json(await G.status(u.u)); }
  throw err(405, 'method not allowed');
});
