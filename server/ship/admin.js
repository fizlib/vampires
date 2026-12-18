'use strict';

// HTTP API for the ship edition's admin panel, mounted at /ship-admin.
//
// Login uses the same account as protus.lt/admin: the e-mail and password are checked against
// that Supabase project and only users whose app_metadata.role is "admin" get in. The panel then
// gets its own signed session token (sent as "Authorization: Bearer …"), so Supabase is only
// asked once per login.
//
// Needs ADMIN_SUPABASE_URL and ADMIN_SUPABASE_KEY (the protus project's URL and publishable key).

const express = require('express');
const crypto = require('crypto');

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;

function sign(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token, secret, now) {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  let data;
  try { data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!data || typeof data.exp !== 'number' || data.exp < now) return null;
  return data;
}

/** Check e-mail + password with Supabase Auth. Resolves to { ok, email } or { ok: false, error }. */
async function checkWithSupabase({ url, key, email, password, fetchImpl }) {
  let res;
  try {
    res = await fetchImpl(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { ok: false, error: 'auth_down' };
  }
  if (res.status === 400 || res.status === 401 || res.status === 422) return { ok: false, error: 'bad_login' };
  if (res.status === 429) return { ok: false, error: 'too_many' };
  if (!res.ok) return { ok: false, error: 'auth_down' };
  const data = await res.json().catch(() => ({}));
  // We only needed to check the password: end this one Supabase session (scope=local leaves
  // the teacher's other sessions, e.g. protus.lt in the browser, alone).
  if (data.access_token) {
    fetchImpl(`${url}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${data.access_token}` },
    }).catch(() => {});
  }
  const user = data.user;
  if (!user || !user.app_metadata || user.app_metadata.role !== 'admin') return { ok: false, error: 'not_admin' };
  return { ok: true, email: user.email };
}

const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';

/**
 * @param {object} opts
 * @param {import('./store').BaseStore|null} opts.store  FileStore or PgStore
 * @param {object} [opts.ship]  what attach() returned (for live counts)
 * @param {string} [opts.supabaseUrl]
 * @param {string} [opts.supabaseKey]
 * @param {function} [opts.fetchImpl]
 * @param {function} [opts.now]
 */
function adminRouter({
  store,
  ship = null,
  supabaseUrl = process.env.ADMIN_SUPABASE_URL,
  supabaseKey = process.env.ADMIN_SUPABASE_KEY,
  fetchImpl = (...a) => fetch(...a),
  now = () => Date.now(),
}) {
  const r = express.Router();
  const url = (supabaseUrl || '').replace(/\/$/, '');
  const fails = new Map(); // ip -> { n, since }

  r.use(express.json({ limit: '10kb' }));
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  r.post('/login', async (req, res) => {
    if (!store) return res.status(503).json({ ok: false, error: 'no_store' });
    if (!url || !supabaseKey) return res.status(503).json({ ok: false, error: 'not_configured' });
    const ip = clientIp(req);
    const f = fails.get(ip);
    if (f && now() - f.since > LOGIN_WINDOW_MS) fails.delete(ip);
    if (fails.get(ip)?.n >= LOGIN_MAX_FAILS) return res.status(429).json({ ok: false, error: 'too_many' });

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 200) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 200) : '';
    if (!email || !password) return res.status(400).json({ ok: false, error: 'bad_login' });

    const check = await checkWithSupabase({ url, key: supabaseKey, email, password, fetchImpl });
    if (!check.ok) {
      if (check.error === 'bad_login' || check.error === 'not_admin') {
        const cur = fails.get(ip) || { n: 0, since: now() };
        cur.n++;
        fails.set(ip, cur);
      }
      const code = check.error === 'auth_down' ? 502 : check.error === 'too_many' ? 429 : 401;
      return res.status(code).json({ ok: false, error: check.error });
    }
    fails.delete(ip);
    const exp = now() + SESSION_MS;
    let secret;
    try { secret = await store.secret(); } catch (e) {
      console.error('[ship admin] no session key:', e.message);
      return res.status(503).json({ ok: false, error: 'db_down' });
    }
    const token = sign({ email: check.email, exp }, secret);
    console.log(`[ship admin] ${check.email} logged in`);
    return res.json({ ok: true, token, email: check.email, exp });
  });

  // Everything below needs a valid session.
  r.use(async (req, res, next) => {
    if (!store) return res.status(503).json({ ok: false, error: 'no_store' });
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ')) return res.status(401).json({ ok: false, error: 'login_needed' });
    let secret;
    try { secret = await store.secret(); } catch (e) {
      console.error('[ship admin] no session key:', e.message);
      return res.status(503).json({ ok: false, error: 'db_down' });
    }
    const session = verify(auth.slice(7), secret, now());
    if (!session) return res.status(401).json({ ok: false, error: 'login_needed' });
    req.admin = session;
    return next();
  });

  // The database store answers asynchronously; a failed query becomes a 503, not a crash.
  const route = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      console.error('[ship admin]', req.path, e.message);
      if (!res.headersSent) res.status(503).json({ ok: false, error: 'db_down' });
    }
  };

  r.get('/me', (req, res) => res.json({ ok: true, email: req.admin.email, exp: req.admin.exp }));

  r.get('/stats', route(async (req, res) => {
    const view = await store.statsView(req.query.days);
    res.json({ ok: true, ...view, live: ship && ship.liveView ? ship.liveView() : null });
  }));

  r.get('/games', route(async (req, res) => {
    const { limit, before, day, q } = req.query;
    res.json({ ok: true, ...(await store.listGames({ limit, before, day, q })) });
  }));

  r.get('/games/:id', route(async (req, res) => {
    const game = await store.getGame(req.params.id);
    if (!game) return res.status(404).json({ ok: false, error: 'not_found' });
    return res.json({ ok: true, game });
  }));

  return r;
}

module.exports = { adminRouter, sign, verify };
