'use strict';

// Saved game logs and visit counts in Postgres (production: the protus Supabase project).
//
// Everything lives in its own schema, "vampires", owned by a login that can't see anything
// else in that database. The server creates its tables on start. Day counts are not stored:
// they are counted from the raw rows when the admin panel asks, so a restart never loses or
// double-counts anything.
//
//   vampires.games    one row per ship game: summary columns + the full record (jsonb)
//   vampires.visits   one row per page load (hashed browser id)
//   vampires.voyages  one row per game a host created (join code)
//   vampires.meta     small settings, e.g. the key that signs admin sessions

const crypto = require('crypto');
const {
  BaseStore, dayKey, dayMinus, hashId, validVid, clampLimit, clampDays, ID_RE, DAY_RE,
} = require('./store');

const S = 'vampires';
const SAVE_MS = 10000; // a running game is written at most this often (each save rewrites the whole record)
const SAVE_RETRIES = [2000, 10000]; // wait before the 2nd and 3rd try of a failed game save

const SETUP = [
  `create table if not exists ${S}.games (
     id text primary key,
     voyage text not null,
     voyage_no int,
     run int,
     ship text,
     day date not null,
     started_at timestamptz not null,
     ended_at timestamptz,
     status text not null,
     winner text,
     rounds int not null default 0,
     crew int not null default 0,
     bots int not null default 0,
     names jsonb not null default '[]',
     players jsonb not null default '[]',
     record jsonb not null,
     updated_at timestamptz not null default now()
   )`,
  `create index if not exists games_day_idx on ${S}.games (day)`,
  `create table if not exists ${S}.visits (
     id bigserial primary key,
     at timestamptz not null default now(),
     day date not null,
     visitor text
   )`,
  `create index if not exists visits_day_idx on ${S}.visits (day)`,
  `create table if not exists ${S}.voyages (
     id bigserial primary key,
     at timestamptz not null default now(),
     day date not null,
     code text
   )`,
  `create index if not exists voyages_day_idx on ${S}.voyages (day)`,
  `create table if not exists ${S}.meta (key text primary key, value text not null)`,
];

const SUMMARY_COLUMNS = `id, voyage, voyage_no as "voyageNo", run, ship, day::text as day,
  floor(extract(epoch from started_at) * 1000)::float8 as "startedAt",
  floor(extract(epoch from ended_at) * 1000)::float8 as "endedAt",
  status, winner, rounds, crew, bots, names`;

class PgStore extends BaseStore {
  /**
   * @param {object} opts
   * @param {string} [opts.url]    postgres connection string
   * @param {function} [opts.query] (text, params) => Promise<{ rows }>, instead of a url (tests)
   * @param {string} [opts.timeZone]
   * @param {function} [opts.now]
   * @param {number} [opts.saveMs]
   * @param {number[]} [opts.retries]  waits before trying a failed game save again
   */
  constructor({ url, query, timeZone, now, saveMs = SAVE_MS, retries = SAVE_RETRIES }) {
    super({ timeZone, now });
    this.saveMs = saveMs;
    this.retries = retries;
    if (query) {
      this.query = query;
    } else {
      const { Pool } = require('pg');
      const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
      this.pool = new Pool({
        connectionString: url,
        max: 3,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
        // Supabase signs its certificates with its own CA; the link is still encrypted.
        ssl: local ? false : { rejectUnauthorized: false },
      });
      this.pool.on('error', (e) => console.error('[ship db] idle connection error:', e.message));
      this.query = (text, params) => this.pool.query(text, params);
    }
    this.pending = new Set(); // writes in flight
    this.chains = new Map(); // record id -> last save of that game (saves of one game run in order)
    this.ready = this.setup().then(
      () => true,
      (e) => { console.error('[ship db] setup failed:', e.message); return false; },
    );
  }

  async setup() {
    const has = await this.query('select 1 from pg_namespace where nspname = $1', [S]);
    if (!has.rows.length) await this.query(`create schema ${S}`);
    for (const sql of SETUP) await this.query(sql);
    // Games still marked as running were cut short by a restart.
    await this.query(
      `update ${S}.games set status = 'interrupted', record = jsonb_set(record, '{status}', '"interrupted"')
       where status = 'playing'`,
    );
  }

  /** Run a write in the background; problems are logged, never thrown. */
  write(text, params) {
    const p = this.ready
      .then(() => this.query(text, params))
      .catch((e) => { console.error('[ship db] write failed:', e.message); return null; });
    this.pending.add(p);
    p.finally(() => this.pending.delete(p));
    return p;
  }

  /** Read for the admin panel (errors reach the caller). */
  async read(text, params) {
    await this.ready;
    return (await this.query(text, params)).rows;
  }

  // ------------------------------------------------------------------ counting
  visit(vid) {
    this.write(`insert into ${S}.visits (day, visitor) values ($1, $2)`, [this.today(), validVid(vid) ? hashId(vid) : null]);
  }

  voyageCreated(code) {
    this.write(`insert into ${S}.voyages (day, code) values ($1, $2)`, [this.today(), typeof code === 'string' ? code : null]);
  }

  // ------------------------------------------------------------------ games
  persistGame(rec, entry) {
    const crew = rec.crew || [];
    const params = [
      rec.id, rec.voyage, rec.voyageNo ?? null, rec.run ?? null, rec.ship ?? null, rec.day,
      rec.startedAt, rec.endedAt || null, rec.status, rec.winner || null, rec.round || 0,
      crew.length, crew.filter((c) => c.isBot).length,
      JSON.stringify(crew.filter((c) => !c.isBot).map((c) => c.name)),
      JSON.stringify((entry && entry.players) || []),
      JSON.stringify(rec),
    ];
    const sql = `insert into ${S}.games
        (id, voyage, voyage_no, run, ship, day, started_at, ended_at, status, winner, rounds, crew, bots, names, players, record, updated_at)
      values ($1, $2, $3, $4, $5, $6::date, to_timestamp($7::float8 / 1000), to_timestamp($8::float8 / 1000),
              $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16::jsonb, now())
      on conflict (id) do update set
        ended_at = excluded.ended_at, status = excluded.status, winner = excluded.winner,
        rounds = excluded.rounds, crew = excluded.crew, bots = excluded.bots, names = excluded.names,
        players = excluded.players, record = excluded.record, updated_at = now()`;

    // Saves of one game go in order, so an older state never overwrites a newer one.
    const prev = this.chains.get(rec.id) || this.ready;
    const p = prev.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try { await this.query(sql, params); return; } catch (e) {
          if (attempt >= this.retries.length) { console.error(`[ship db] game ${rec.id} not saved:`, e.message); return; }
          await new Promise((r) => { const t = setTimeout(r, this.retries[attempt]); if (t.unref) t.unref(); });
        }
      }
    });
    this.chains.set(rec.id, p);
    this.pending.add(p);
    p.finally(() => {
      this.pending.delete(p);
      if (this.chains.get(rec.id) === p) this.chains.delete(rec.id);
    });
  }

  /** Wait for everything to be written (used before the process exits). */
  async flush() {
    this.saveWaiting();
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  async close() {
    await this.flush();
    if (this.pool) await this.pool.end();
  }

  // ------------------------------------------------------------------ admin queries
  /** A row still marked as running that this server isn't playing was cut short. */
  statusFor(id, status) {
    if (this.live.has(id)) return 'playing';
    return status === 'playing' ? 'interrupted' : status;
  }

  async getGame(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    if (this.live.has(id)) return this.record(id);
    const rows = await this.read(`select record, status from ${S}.games where id = $1`, [id]);
    if (!rows.length) return null;
    const rec = typeof rows[0].record === 'string' ? JSON.parse(rows[0].record) : rows[0].record;
    rec.status = this.statusFor(id, rows[0].status);
    return rec;
  }

  /** Newest first. `before` is the id of the last game on the previous page. */
  async listGames({ limit = 50, before = null, day = null, q = '' } = {}) {
    const n = clampLimit(limit);
    const query = String(q || '').trim();
    const like = query ? `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await this.read(
      `select ${SUMMARY_COLUMNS} from ${S}.games
       where ($1::text is null or day = $1::date)
         and ($2::text is null or id < $2)
         and ($3::text is null or voyage = upper($3)
              or exists (select 1 from jsonb_array_elements_text(names) nm where nm ilike $4))
       order by id desc
       limit $5`,
      [day && DAY_RE.test(day) ? day : null, before ? String(before) : null, query || null, like, n + 1],
    );
    const games = rows.slice(0, n).map((r) => ({ ...r, status: this.statusFor(r.id, r.status) }));
    return { games, more: rows.length > n };
  }

  /** Counts for the last `days` days (oldest first), plus totals. */
  async statsView(days = 30) {
    const n = clampDays(days);
    const today = this.today();
    const from = dayMinus(today, n - 1);
    const out = await this.read(
      `with d as (select gs::date as day from generate_series($1::date, $2::date, interval '1 day') gs)
       select d.day::text as date,
         (select count(*) from ${S}.visits v where v.day = d.day)::int as visits,
         (select count(distinct v.visitor) from ${S}.visits v where v.day = d.day)::int as visitors,
         (select count(*) from ${S}.voyages y where y.day = d.day)::int as voyages,
         (select count(*) from ${S}.games g where g.day = d.day)::int as games,
         (select count(*) from ${S}.games g where g.day = d.day and g.status = 'finished')::int as finished,
         (select count(distinct p) from ${S}.games g cross join lateral jsonb_array_elements_text(g.players) p
            where g.day = d.day)::int as players
       from d order by d.day`,
      [from, today],
    );
    const [all] = await this.read(
      `select (select count(*) from ${S}.visits)::int as visits,
              (select count(*) from ${S}.voyages)::int as voyages,
              (select count(*) from ${S}.games)::int as games,
              (select count(*) from ${S}.games where status = 'finished')::int as finished,
              least((select min(day) from ${S}.visits), (select min(day) from ${S}.games))::text as since`,
    );
    return {
      today,
      timeZone: this.tz,
      days: out,
      allTime: { ...all, since: all.since || today, savedGames: all.games },
    };
  }

  /** Key for signing admin sessions: from the environment, else made once and kept in the database. */
  async secret() {
    if (this.envSecret()) return this.envSecret();
    if (this._secret) return this._secret;
    await this.read(
      `insert into ${S}.meta (key, value) values ('session_secret', $1) on conflict (key) do nothing`,
      [crypto.randomBytes(32).toString('hex')],
    );
    const rows = await this.read(`select value from ${S}.meta where key = 'session_secret'`);
    this._secret = rows[0].value;
    return this._secret;
  }
}

module.exports = { PgStore, dayKey };
