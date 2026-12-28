const { db, blobToken, handler } = require('../lib/core');
const G = require('../lib/google');
module.exports = handler(async (req, res) => {
  const missing = [];
  if (!process.env.DATABASE_URL) missing.push('DATABASE_URL — connect the neon database');
  if (!process.env.AUTH_SECRET) missing.push('AUTH_SECRET — add it in environment variables');
  if (!blobToken()) missing.push('BLOB_READ_WRITE_TOKEN — needed for photos');
  if (process.env.DATABASE_URL) { try { await db(); } catch (e) { missing.push('database: ' + e.message); } }
  const google = G.configured() ? (G.idProblem() || 'keys look right') : 'not set up';
  res.json({ ok: true, app: "setday", missing, google, build: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) });
});
