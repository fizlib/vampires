'use strict';

// Saved game logs and daily counts for the ship edition's admin panel.
//
// Two places to keep them, with the same methods:
//  - PgStore (store-pg.js): a Postgres database, used in production (SHIP_DATABASE_URL).
//  - FileStore (below): JSON files in a folder, used for local development and tests.
//      <dir>/games/<YYYY-MM>/<id>.json   one file per ship game: crew, roles and every event
//      <dir>/games/index.json            one short summary per game (for the list)
//      <dir>/stats.json                  counts per day (visits, games, players…)
//      <dir>/secret                      key that signs admin sessions
//
// Storage problems are logged and swallowed: a full disk or a dropped database connection
// must never stop a game.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID_RE = /^\d{8}-\d{6}-[A-Z]{4}-\d{1,6}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const VID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const GAME_SAVE_MS = 3000; // a running game is written at most this often (files)
const META_SAVE_MS = 1500; // stats.json / index.json

const fmtCache = new Map();
function clockParts(ms, timeZone) {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    fmtCache.set(timeZone, f);
  }
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
const dayKey = (ms, tz) => { const p = clockParts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
const stampKey = (ms, tz) => { const p = clockParts(ms, tz); return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`; };

/** Calendar day `n` days before `day` ('YYYY-MM-DD'), without time-zone surprises. */
function dayMinus(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const hashId = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const validVid = (vid) => typeof vid === 'string' && VID_RE.test(vid);
const emptyDay = () => ({ visits: 0, visitors: 0, voyages: 0, games: 0, finished: 0, players: 0 });
const clampLimit = (limit) => Math.max(1, Math.min(200, parseInt(limit, 10) || 50));
const clampDays = (days) => Math.max(1, Math.min(366, parseInt(days, 10) || 30));

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function statusOf(game) {
  if (game.state !== 'GAME_OVER') return 'stopped';
  return game.winner === 'HOST' ? 'stopped' : 'finished';
}

function summarize(rec) {
  const crew = rec.crew || [];
  return {
    id: rec.id,
    voyage: rec.voyage,
    voyageNo: rec.voyageNo,
    run: rec.run,
    ship: rec.ship,
    day: rec.day,
    startedAt: rec.startedAt,
    endedAt: rec.endedAt || null,
    status: rec.status,
    winner: rec.winner || null,
    rounds: rec.round || 0,
    crew: crew.length,
    bots: crew.filter((c) => c.isBot).length,
    names: crew.filter((c) => !c.isBot).map((c) => c.name),
  };
}

/**
 * What both stores share: following running games, giving each one an id, and deciding when
 * to save it. Subclasses say how a record is written and how days are counted.
 */
class BaseStore {
  constructor({ timeZone = 'Europe/Vilnius', now = () => Date.now() } = {}) {
    this.tz = timeZone;
    this.now = now;
    this.live = new Map(); // record id -> { game, meta, players, status? }
    this.gameTimers = new Map(); // record id -> timeout
    this.saveMs = GAME_SAVE_MS;
  }

  today() { return dayKey(this.now(), this.tz); }

  /** Session-signing key from the environment, if set. */
  envSecret() { return process.env.ADMIN_SESSION_SECRET || null; }

  // Hooks for subclasses.
  countGameStart() {}
  countFinished() {}
  persistGame() {}

  /**
   * A ship game has started.
   * @param {object} opts
   * @param {object} opts.voyage  { code, voyageNo }
   * @param {object} opts.game    ShipGame (already started)
   * @param {string[]} opts.players  one id per human crew member (browser id when known)
   */
  gameStarted({ voyage, game, players = [] }) {
    const startedAt = game.startedAt || this.now();
    const id = `${stampKey(startedAt, this.tz)}-${voyage.code}-${game.run}`;
    const meta = { id, voyage: voyage.code, voyageNo: voyage.voyageNo, run: game.run, ship: game.name, day: dayKey(startedAt, this.tz) };
    game.recordId = id;
    const hashed = [...new Set(players.map(hashId))];
    this.live.set(id, { game, meta, players: hashed });
    this.countGameStart(meta.day, hashed);
    this.saveGame(id);
  }

  /** Something happened in a running game: save it soon. */
  gameChanged(game) {
    const id = game && game.recordId;
    if (!id || !this.live.has(id) || this.gameTimers.has(id)) return;
    const t = setTimeout(() => this.saveGame(id), this.saveMs);
    if (t.unref) t.unref();
    this.gameTimers.set(id, t);
  }

  /** The game finished or was dropped (host went back to the harbour, voyage closed…). */
  gameEnded(game) {
    const id = game && game.recordId;
    const entry = id && this.live.get(id);
    if (!entry) return;
    entry.status = statusOf(game);
    if (entry.status === 'finished') this.countFinished(entry.meta.day);
    this.saveGame(id);
    this.live.delete(id);
  }

  record(id) {
    const entry = this.live.get(id);
    if (!entry) return null;
    const view = entry.game.recordView();
    return { v: 1, ...entry.meta, status: entry.status || 'playing', ...view };
  }

  saveGame(id) {
    const t = this.gameTimers.get(id);
    if (t) { clearTimeout(t); this.gameTimers.delete(id); }
    const rec = this.record(id);
    if (!rec) return;
    this.persistGame(rec, this.live.get(id));
  }

  /** Save running games that are waiting for their timer. */
  saveWaiting() {
    for (const id of [...this.gameTimers.keys()]) this.saveGame(id);
  }
}

// ==================================================================== files
class FileStore extends BaseStore {
  /**
   * @param {object} opts
   * @param {string} opts.dir        where everything is kept
   * @param {string} [opts.timeZone] days are counted in this zone
   * @param {function} [opts.now]
   */
  constructor({ dir, timeZone, now }) {
    super({ timeZone, now });
    this.dir = dir;
    this.gamesDir = path.join(dir, 'games');
    this.indexFile = path.join(this.gamesDir, 'index.json');
    this.statsFile = path.join(dir, 'stats.json');
    this.metaTimer = null;
    this.dirtyIndex = false;
    this.dirtyStats = false;

    try { fs.mkdirSync(this.gamesDir, { recursive: true }); } catch (e) { console.error('[ship store] cannot create', dir, e.message); }
    this.index = this.loadIndex();
    this.stats = this.loadStats();

    // Games still marked as running were cut short by a restart.
    for (const s of this.index) {
      if (s.status !== 'playing') continue;
      s.status = 'interrupted';
      const rec = readJson(this.gameFile(s.id));
      if (rec) { rec.status = 'interrupted'; this.safely(() => writeAtomic(this.gameFile(s.id), JSON.stringify(rec))); }
      this.dirtyIndex = true;
    }
    if (this.dirtyIndex) this.flushMeta();
    this.ready = Promise.resolve(true);
  }

  safely(fn) {
    try { return fn(); } catch (e) { console.error('[ship store]', e.message); return undefined; }
  }

  gameFile(id) { return path.join(this.gamesDir, `${id.slice(0, 4)}-${id.slice(4, 6)}`, `${id}.json`); }

  // ------------------------------------------------------------------ loading
  loadIndex() {
    const saved = readJson(this.indexFile);
    if (Array.isArray(saved)) return saved;
    // Missing or damaged: rebuild it from the game files.
    const list = [];
    this.safely(() => {
      for (const month of fs.readdirSync(this.gamesDir, { withFileTypes: true })) {
        if (!month.isDirectory()) continue;
        for (const f of fs.readdirSync(path.join(this.gamesDir, month.name))) {
          if (!f.endsWith('.json')) continue;
          const rec = readJson(path.join(this.gamesDir, month.name, f));
          if (rec && rec.id && ID_RE.test(rec.id)) list.push(summarize(rec));
        }
      }
    });
    list.sort((a, b) => a.startedAt - b.startedAt);
    if (list.length) this.dirtyIndex = true;
    return list;
  }

  loadStats() {
    const saved = readJson(this.statsFile);
    const days = saved && saved.days && typeof saved.days === 'object' ? saved.days : {};
    const seen = saved && saved.seen && saved.seen.day ? saved.seen : { day: null };
    return {
      days,
      seen: { day: seen.day, visitors: new Set(seen.visitors || []), players: new Set(seen.players || []) },
    };
  }

  // ------------------------------------------------------------------ saving
  scheduleMeta() {
    if (this.metaTimer) return;
    this.metaTimer = setTimeout(() => { this.metaTimer = null; this.flushMeta(); }, META_SAVE_MS);
    if (this.metaTimer.unref) this.metaTimer.unref();
  }

  flushMeta() {
    if (this.metaTimer) { clearTimeout(this.metaTimer); this.metaTimer = null; }
    if (this.dirtyIndex) {
      this.dirtyIndex = false;
      this.safely(() => writeAtomic(this.indexFile, JSON.stringify(this.index)));
    }
    if (this.dirtyStats) {
      this.dirtyStats = false;
      const { seen } = this.stats;
      const out = { days: this.stats.days, seen: { day: seen.day, visitors: [...seen.visitors], players: [...seen.players] } };
      this.safely(() => writeAtomic(this.statsFile, JSON.stringify(out)));
    }
  }

  /** Write everything now (used before the process exits). */
  async flush() {
    this.saveWaiting();
    this.flushMeta();
  }

  persistGame(rec) {
    this.safely(() => writeAtomic(this.gameFile(rec.id), JSON.stringify(rec)));
    const summary = summarize(rec);
    const at = this.index.findIndex((s) => s.id === rec.id);
    if (at >= 0) this.index[at] = summary; else this.index.push(summary);
    this.dirtyIndex = true;
    this.scheduleMeta();
  }

  // ------------------------------------------------------------------ daily counts
  day(key = this.today()) {
    if (!this.stats.days[key]) this.stats.days[key] = emptyDay();
    this.dirtyStats = true;
    this.scheduleMeta();
    return this.stats.days[key];
  }

  /** Who was already counted today (hashed ids). Starts empty each new day. */
  seenToday() {
    const { seen } = this.stats;
    const key = this.today();
    if (seen.day !== key) { seen.day = key; seen.visitors = new Set(); seen.players = new Set(); }
    return seen;
  }

  /** A page was opened. `vid` is the browser's random id (kept in localStorage). */
  visit(vid) {
    const d = this.day();
    d.visits++;
    if (validVid(vid)) {
      const seen = this.seenToday();
      const h = hashId(vid);
      if (!seen.visitors.has(h)) { seen.visitors.add(h); d.visitors++; }
    }
  }

  voyageCreated() { this.day().voyages++; }

  countGameStart(day, players) {
    const d = this.day(day);
    d.games++;
    const seen = this.seenToday();
    for (const h of players) {
      if (!seen.players.has(h)) { seen.players.add(h); d.players++; }
    }
  }

  countFinished(day) { this.day(day).finished++; }

  // ------------------------------------------------------------------ admin queries
  getGame(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    if (this.live.has(id)) return this.record(id);
    const rec = readJson(this.gameFile(id));
    if (!rec) return null;
    const s = this.index.find((x) => x.id === id);
    if (s && s.status !== rec.status) rec.status = s.status;
    return rec;
  }

  /** Newest first. `before` is the id of the last game on the previous page. */
  listGames({ limit = 50, before = null, day = null, q = '' } = {}) {
    const n = clampLimit(limit);
    const query = String(q || '').trim().toLowerCase();
    let list = this.index.slice().sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    if (day && DAY_RE.test(day)) list = list.filter((s) => s.day === day);
    if (before) list = list.filter((s) => s.id < String(before));
    if (query) {
      list = list.filter((s) => s.voyage.toLowerCase() === query || (s.names || []).some((nm) => nm.toLowerCase().includes(query)));
    }
    const page = list.slice(0, n).map((s) => (this.live.has(s.id) ? { ...s, status: 'playing' } : s));
    return { games: page, more: list.length > n };
  }

  /** Counts for the last `days` days (oldest first), plus totals. */
  statsView(days = 30) {
    const n = clampDays(days);
    const today = this.today();
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const key = dayMinus(today, i);
      out.push({ date: key, ...emptyDay(), ...(this.stats.days[key] || {}) });
    }
    const all = emptyDay();
    for (const d of Object.values(this.stats.days)) for (const k of Object.keys(all)) all[k] += d[k] || 0;
    const firstDay = Object.keys(this.stats.days).sort()[0] || today;
    return { today, timeZone: this.tz, days: out, allTime: { ...all, since: firstDay, savedGames: this.index.length } };
  }

  /** Key for signing admin sessions: from the environment, else made once and kept on disk. */
  secret() {
    if (this.envSecret()) return this.envSecret();
    if (this._secret) return this._secret;
    const file = path.join(this.dir, 'secret');
    let s = fs.existsSync(file) ? this.safely(() => fs.readFileSync(file, 'utf8').trim()) : null;
    if (!s || s.length < 32) {
      s = crypto.randomBytes(32).toString('hex');
      this.safely(() => { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, s, { mode: 0o600 }); });
    }
    this._secret = s;
    return s;
  }
}

/**
 * Pick the store from the environment: Postgres when SHIP_DATABASE_URL is set, else files in
 * SHIP_DATA_DIR (default server/data/ship).
 */
function createStore(env = process.env) {
  const opts = { timeZone: env.SHIP_TIMEZONE || 'Europe/Vilnius' };
  if (env.SHIP_DATABASE_URL) {
    const { PgStore } = require('./store-pg');
    return new PgStore({ url: env.SHIP_DATABASE_URL, ...opts });
  }
  return new FileStore({ dir: env.SHIP_DATA_DIR || path.join(__dirname, '..', 'data', 'ship'), ...opts });
}

module.exports = {
  BaseStore, FileStore, ShipStore: FileStore, createStore,
  dayKey, dayMinus, hashId, validVid, clampLimit, clampDays, emptyDay, ID_RE, DAY_RE,
};
