'use strict';
// The Postgres store, run against PGlite (real Postgres compiled to WebAssembly, in memory).
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const express = require('express');
const { PgStore } = require('../store-pg');
const { createStore, FileStore } = require('../store');
const { adminRouter } = require('../admin');
const { fakeClock, makeGame, playToCrewWin, fakeSupabase } = require('./helpers');

async function freshDb() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  return { db, query: (text, params) => db.query(text, params) };
}

/** A store on `db`, ready to use (tables made). */
async function openStore(db, opts = {}) {
  const store = new PgStore({ query: db.query, retries: [1, 1], ...opts });
  assert.strictEqual(await store.ready, true);
  return store;
}

const players = ['vid-aaaaaaaa', 'vid-bbbbbbbb', 'BKLM:p2', 'BKLM:p3', 'BKLM:p4'];

test('pg: a game is saved while it runs and when it ends, and can be searched', async () => {
  const db = await freshDb();
  const clock = fakeClock();
  const store = await openStore(db, { now: clock.now });
  const { g } = makeGame(['Vampire', 'Investigator', 'Doctor', 'Citizen', 'Citizen'], {
    changed: () => store.gameChanged(g),
    onFinish: (x) => store.gameEnded(x),
    onDispose: (x) => store.gameEnded(x),
  }, clock);
  g.start();
  store.gameStarted({ voyage: { code: 'BKLM', voyageNo: 1 }, game: g, players });
  assert.strictEqual(g.recordId, '20261218-110000-BKLM-1');
  await store.flush();

  let list = await store.listGames();
  assert.deepStrictEqual(list.games.map((s) => [s.id, s.status, s.crew]), [[g.recordId, 'playing', 5]]);
  const row = (await db.query('select status, day::text as day, started_at from vampires.games')).rows[0];
  assert.deepStrictEqual([row.status, row.day], ['playing', '2026-12-18']);
  assert.strictEqual(new Date(row.started_at).getTime(), Date.UTC(2026, 11, 18, 9, 0, 0));

  playToCrewWin(g, clock);
  await store.flush();
  const rec = await store.getGame(g.recordId);
  assert.deepStrictEqual([rec.status, rec.winner, rec.voyage], ['finished', 'GOOD', 'BKLM']);
  assert.ok(rec.events.length > 10);
  g.dispose(); // after the end: nothing changes
  await store.flush();
  assert.strictEqual((await store.getGame(g.recordId)).status, 'finished');

  list = await store.listGames();
  const s = list.games[0];
  assert.deepStrictEqual(
    { status: s.status, winner: s.winner, rounds: s.rounds, bots: s.bots, names: s.names, voyageNo: s.voyageNo },
    { status: 'finished', winner: 'GOOD', rounds: rec.round, bots: 0, names: ['P0', 'P1', 'P2', 'P3', 'P4'], voyageNo: 1 },
  );
  assert.strictEqual(s.startedAt, rec.startedAt);
  assert.strictEqual(s.endedAt, rec.endedAt);

  const day = (await store.statsView(3)).days.at(-1);
  assert.deepStrictEqual({ date: day.date, games: day.games, finished: day.finished, players: day.players }, { date: '2026-12-18', games: 1, finished: 1, players: 5 });

  // Search by player name or code; filter by day. Wildcards in the search are plain text.
  assert.strictEqual((await store.listGames({ q: 'p3' })).games.length, 1);
  assert.strictEqual((await store.listGames({ q: 'bklm' })).games.length, 1);
  assert.strictEqual((await store.listGames({ q: 'nobody' })).games.length, 0);
  assert.strictEqual((await store.listGames({ q: '%' })).games.length, 0);
  assert.strictEqual((await store.listGames({ day: '2026-12-18' })).games.length, 1);
  assert.strictEqual((await store.listGames({ day: '2026-12-17' })).games.length, 0);
  assert.strictEqual((await store.listGames({ day: 'nonsense' })).games.length, 1);

  assert.strictEqual(await store.getGame("x' or 1=1 --"), null);
  assert.strictEqual(await store.getGame('20261218-110000-BKLM-99'), null);
  await db.db.close();
});

test('pg: pages go newest first; "before" continues the list', async () => {
  const db = await freshDb();
  const clock = fakeClock();
  const store = await openStore(db, { now: clock.now });
  for (let run = 1; run <= 5; run++) {
    const { g } = makeGame(['Vampire', 'Investigator', 'Doctor'], {}, clock);
    g.run = run;
    g.start();
    store.gameStarted({ voyage: { code: 'BKLM', voyageNo: 1 }, game: g, players: [] });
    clock.advance(1000);
  }
  await store.flush();
  const first = await store.listGames({ limit: 2 });
  assert.deepStrictEqual(first.games.map((s) => s.run), [5, 4]);
  assert.strictEqual(first.more, true);
  const next = await store.listGames({ limit: 2, before: first.games.at(-1).id });
  assert.deepStrictEqual(next.games.map((s) => s.run), [3, 2]);
  const last = await store.listGames({ limit: 2, before: next.games.at(-1).id });
  assert.deepStrictEqual([last.games.map((s) => s.run), last.more], [[1], false]);
  await db.db.close();
});

test('pg: a game dropped mid-way is "stopped"; one cut by a restart is "interrupted"', async () => {
  const db = await freshDb();
  const clock = fakeClock();
  const store = await openStore(db, { now: clock.now });
  const mk = (run) => {
    const { g } = makeGame(['Vampire', 'Investigator', 'Doctor'], { onDispose: (x) => store.gameEnded(x) }, clock);
    g.run = run;
    g.start();
    store.gameStarted({ voyage: { code: 'BKLM', voyageNo: 1 }, game: g, players: [] });
    return g;
  };
  const a = mk(1);
  const b = mk(2);
  a.dispose(); // host went back to the harbour
  await store.flush();
  assert.strictEqual((await store.getGame(a.recordId)).status, 'stopped');
  assert.strictEqual((await store.getGame(b.recordId)).status, 'playing');

  // The process dies with b still running; the next start marks it.
  const again = await openStore(db, { now: clock.now });
  assert.strictEqual((await again.getGame(b.recordId)).status, 'interrupted');
  assert.strictEqual((await again.getGame(a.recordId)).status, 'stopped');
  assert.deepStrictEqual((await again.listGames()).games.map((s) => s.status), ['interrupted', 'stopped']);
  const row = (await db.query(`select record->>'status' as s from vampires.games where id = $1`, [b.recordId])).rows[0];
  assert.strictEqual(row.s, 'interrupted');
  await db.db.close();
});

test('pg: visitors are counted once a day; days roll over in Vilnius time; a restart loses nothing', async () => {
  const db = await freshDb();
  const clock = fakeClock(Date.UTC(2026, 11, 18, 21, 30)); // 23:30 in Vilnius
  const store = await openStore(db, { now: clock.now });
  store.visit('aaaaaaaa1');
  store.visit('aaaaaaaa1');
  store.visit('bbbbbbbb2');
  store.visit('bad id!');
  store.voyageCreated('BKLM');
  await store.flush();
  let today = (await store.statsView(1)).days[0];
  assert.deepStrictEqual([today.date, today.visits, today.visitors, today.voyages], ['2026-12-18', 4, 2, 1]);

  clock.advance(60 * 60 * 1000); // 00:30 next day
  store.visit('aaaaaaaa1');
  await store.flush();
  const days = (await store.statsView(2)).days;
  assert.deepStrictEqual(days.map((d) => [d.date, d.visits, d.visitors]), [['2026-12-18', 4, 2], ['2026-12-19', 1, 1]]);

  const again = await openStore(db, { now: clock.now });
  again.visit('aaaaaaaa1');
  await again.flush();
  today = (await again.statsView(1)).days[0];
  assert.deepStrictEqual([today.visits, today.visitors], [2, 1]);
  const month = await again.statsView(30);
  assert.strictEqual(month.days.length, 30);
  assert.deepStrictEqual([month.allTime.visits, month.allTime.voyages, month.allTime.since], [6, 1, '2026-12-18']);
  const raw = (await db.query('select visitor from vampires.visits where visitor is not null limit 1')).rows[0];
  assert.match(raw.visitor, /^[0-9a-f]{16}$/); // stored hashed
  await db.db.close();
});

test('pg: saves of one game land in order even when the database is slow', async () => {
  const db = await freshDb();
  let slow = true;
  const query = async (text, params) => {
    if (slow && text.includes('insert into vampires.games')) { slow = false; await new Promise((r) => setTimeout(r, 60)); }
    return db.query(text, params);
  };
  const store = await openStore({ query });
  const { g } = makeGame(['Vampire', 'Investigator', 'Doctor']);
  g.start();
  store.gameStarted({ voyage: { code: 'BKLM', voyageNo: 1 }, game: g, players: [] }); // slow write
  store.gameEnded(g); // fast write, queued after the slow one
  await store.flush();
  assert.strictEqual((await db.query('select status from vampires.games')).rows[0].status, 'stopped');
  await db.db.close();
});

test('pg: a database that is down never breaks a game; the admin panel says so', async () => {
  const down = async () => { throw new Error('connect ECONNREFUSED'); };
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    const store = new PgStore({ query: down, retries: [1, 1] });
    assert.strictEqual(await store.ready, false);
    const { g } = makeGame(['Vampire', 'Investigator', 'Doctor'], { onDispose: (x) => store.gameEnded(x) });
    g.start();
    store.gameStarted({ voyage: { code: 'BKLM', voyageNo: 1 }, game: g, players: [] });
    store.visit('aaaaaaaa1');
    g.dispose();
    await store.flush();
    assert.ok(errors.some((e) => e.includes('not saved')));

    const app = express();
    app.use('/ship-admin', adminRouter({ store, supabaseUrl: 'https://sb.test', supabaseKey: 'pk', fetchImpl: fakeSupabase() }));
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/ship-admin`;
    const login = await fetch(`${base}/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'teacher@test.lt', password: 'right' }),
    });
    assert.deepStrictEqual([login.status, (await login.json()).error], [503, 'db_down']);
    server.close();
  } finally {
    console.error = orig;
  }
});

test('pg: admin login, stats and saved games; the session key is shared by restarts', async () => {
  const db = await freshDb();
  const store = await openStore(db);
  const { g } = makeGame(['Vampire', 'Investigator', 'Doctor'], { onDispose: (x) => store.gameEnded(x) });
  g.start();
  store.gameStarted({ voyage: { code: 'QWER', voyageNo: 2 }, game: g, players: ['vid-aaaaaaaa'] });
  g.dispose();
  await store.flush();

  const app = express();
  app.use('/ship-admin', adminRouter({ store, supabaseUrl: 'https://sb.test', supabaseKey: 'pk', fetchImpl: fakeSupabase() }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/ship-admin`;
  const req = async (p, { method = 'GET', body, token } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    const { token } = (await req('/login', { method: 'POST', body: { email: 'teacher@test.lt', password: 'right' } })).body;
    assert.ok(token);
    const stats = await req('/stats?days=7', { token });
    assert.deepStrictEqual([stats.status, stats.body.days.length, stats.body.allTime.games], [200, 7, 1]);
    const games = (await req('/games?q=qwer', { token })).body.games;
    assert.strictEqual(games.length, 1);
    const one = await req(`/games/${games[0].id}`, { token });
    assert.deepStrictEqual([one.status, one.body.game.voyage, one.body.game.status], [200, 'QWER', 'stopped']);
    assert.strictEqual((await req('/games/20261218-110000-QWER-9', { token })).status, 404);

    // Another server process on the same database accepts the same session.
    const other = await openStore(db);
    assert.strictEqual(await other.secret(), await store.secret());
    assert.strictEqual((await other.secret()).length, 64);
  } finally {
    server.close();
    await db.db.close();
  }
});

test('createStore picks Postgres when SHIP_DATABASE_URL is set, else files', async () => {
  const files = createStore({ SHIP_DATA_DIR: require('os').tmpdir() + '/ship-create-test' });
  assert.ok(files instanceof FileStore);
  const pg = createStore({ SHIP_DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/x' });
  assert.ok(pg instanceof PgStore);
  const orig = console.error;
  console.error = () => {};
  assert.strictEqual(await pg.ready, false); // nothing listens there
  console.error = orig;
  await pg.close();
  require('fs').rmSync(require('os').tmpdir() + '/ship-create-test', { recursive: true, force: true });
});
