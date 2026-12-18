'use strict';
// Saved game logs, daily counts and the admin API.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const ioc = require('socket.io-client');
const { ShipStore, dayMinus } = require('../store');
const { adminRouter } = require('../admin');
const { attach } = require('..');
const { tmpDir, fakeClock, makeGame, playToCrewWin, fakeSupabase } = require('./helpers');

test('the engine keeps a full record: phases, actions, votes, chat, private notes, host moves', () => {
  const { g, clock } = makeGame(['Vampire', 'Investigator', 'Doctor', 'Citizen', 'Citizen']);
  g.start();
  g.pause();
  g.resume();
  playToCrewWin(g, clock);
  assert.strictEqual(g.state, 'GAME_OVER');
  const rec = g.recordView();
  assert.strictEqual(rec.winner, 'GOOD');
  assert.ok(rec.startedAt && rec.endedAt >= rec.startedAt);
  const types = new Set(rec.events.map((e) => e.type));
  for (const t of ['phase', 'night', 'votes', 'chat', 'note', 'log', 'host']) assert.ok(types.has(t), `missing ${t}`);
  const night = rec.events.find((e) => e.type === 'night');
  assert.deepStrictEqual(
    night.actions.map((a) => [a.name, a.act, a.targetName]).sort(),
    [['P1', 'INVESTIGATE', 'P0'], ['P2', 'HEAL', 'P2']],
  );
  const votes = rec.events.find((e) => e.type === 'votes');
  assert.strictEqual(votes.votes.length, 4);
  assert.ok(rec.events.some((e) => e.type === 'note' && e.name === 'P1' && e.key === 'investigate.result' && e.params.role === 'Vampire'));
  assert.deepStrictEqual(rec.events.filter((e) => e.type === 'host').map((e) => e.action), ['pause', 'resume']);
  assert.strictEqual(rec.crew[0].startRole, 'Vampire');
  assert.strictEqual(rec.crew[0].deathCause, 'overboard');
});

test('turned players keep their starting role in the record', () => {
  const { g, clock } = makeGame(['Vampire', 'Investigator', 'Doctor', 'Citizen', 'Citizen', 'Citizen', 'Citizen']);
  g.start();
  clock.advance(30000 + 60000 + 30000); // night 1, day 1, nobody voted
  g.nightAction('p0', { type: 'BITE', targetId: 'p1' });
  clock.advance(30000);
  const p1 = g.recordView().crew[1];
  assert.strictEqual(p1.startRole, 'Investigator');
  assert.strictEqual(p1.role, 'Vampire');
  assert.strictEqual(p1.isTurned, true);
});

test('store: a game is saved while it runs and when it ends, and listed newest first', () => {
  const dir = tmpDir();
  const clock = fakeClock();
  const store = new ShipStore({ dir, now: clock.now });
  const { g } = makeGame(['Vampire', 'Investigator', 'Doctor', 'Citizen', 'Citizen'], {
    changed: () => store.gameChanged(g),
    onFinish: (x) => store.gameEnded(x),
    onDispose: (x) => store.gameEnded(x),
  }, clock);
  g.start();
  store.gameStarted({ voyage: { code: 'BKLM', voyageNo: 1 }, game: g, players: ['vid-aaaaaaaa', 'vid-bbbbbbbb', 'BKLM:p2', 'BKLM:p3', 'BKLM:p4'] });
  assert.match(g.recordId, /^20261218-110000-BKLM-1$/); // 09:00 UTC = 11:00 in Vilnius

  // Saved straight away, status "playing".
  let list = store.listGames();
  assert.strictEqual(list.games.length, 1);
  assert.strictEqual(list.games[0].status, 'playing');
  assert.ok(fs.existsSync(store.gameFile(g.recordId)));

  playToCrewWin(g, clock);
  const rec = store.getGame(g.recordId);
  assert.strictEqual(rec.status, 'finished');
  assert.strictEqual(rec.winner, 'GOOD');
  assert.strictEqual(rec.voyage, 'BKLM');
  assert.ok(rec.events.length > 10);
  g.dispose(); // after the end: nothing changes
  assert.strictEqual(store.getGame(g.recordId).status, 'finished');

  const day = store.statsView(3).days.at(-1);
  assert.deepStrictEqual({ games: day.games, finished: day.finished, players: day.players }, { games: 1, finished: 1, players: 5 });

  // Search by player name, by code; filter by day.
  assert.strictEqual(store.listGames({ q: 'p3' }).games.length, 1);
  assert.strictEqual(store.listGames({ q: 'bklm' }).games.length, 1);
  assert.strictEqual(store.listGames({ q: 'nobody' }).games.length, 0);
  assert.strictEqual(store.listGames({ day: '2026-12-18' }).games.length, 1);
  assert.strictEqual(store.listGames({ day: '2026-12-17' }).games.length, 0);

  // Bad ids never touch the disk.
  assert.strictEqual(store.getGame('../../etc/passwd'), null);
  assert.strictEqual(store.getGame('20261218-110000-BKLM-99'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a game dropped mid-way is "stopped"; one cut by a restart is "interrupted"', () => {
  const dir = tmpDir();
  const clock = fakeClock();
  const store = new ShipStore({ dir, now: clock.now });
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
  assert.strictEqual(store.getGame(a.recordId).status, 'stopped');
  store.flush();

  // The process dies with b still running; a new store finds it.
  const again = new ShipStore({ dir, now: clock.now });
  assert.strictEqual(again.getGame(b.recordId).status, 'interrupted');
  assert.strictEqual(again.getGame(a.recordId).status, 'stopped');
  assert.strictEqual(again.listGames().games.length, 2);

  // The index can be rebuilt from the game files.
  fs.rmSync(again.indexFile);
  const rebuilt = new ShipStore({ dir, now: clock.now });
  assert.strictEqual(rebuilt.listGames().games.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: visitors are counted once a day; days roll over in Vilnius time', () => {
  const dir = tmpDir();
  const clock = fakeClock(Date.UTC(2026, 11, 18, 21, 30)); // 23:30 in Vilnius
  const store = new ShipStore({ dir, now: clock.now });
  store.visit('aaaaaaaa1');
  store.visit('aaaaaaaa1');
  store.visit('bbbbbbbb2');
  store.visit('bad id!');
  store.voyageCreated();
  let today = store.statsView(1).days[0];
  assert.deepStrictEqual([today.date, today.visits, today.visitors, today.voyages], ['2026-12-18', 4, 2, 1]);

  clock.advance(60 * 60 * 1000); // 00:30 next day
  store.visit('aaaaaaaa1');
  const days = store.statsView(2).days;
  assert.deepStrictEqual(days.map((d) => [d.date, d.visits, d.visitors]), [['2026-12-18', 4, 2], ['2026-12-19', 1, 1]]);

  // Counts survive a restart, and so does "already counted today".
  store.flush();
  const again = new ShipStore({ dir, now: clock.now });
  again.visit('aaaaaaaa1');
  today = again.statsView(1).days[0];
  assert.deepStrictEqual([today.visits, today.visitors], [2, 1]);
  assert.strictEqual(again.statsView(30).days.length, 30);
  assert.strictEqual(again.statsView(30).allTime.visits, 6);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dayMinus walks calendar days across DST changes', () => {
  assert.strictEqual(dayMinus('2026-03-30', 1), '2026-03-29');
  assert.strictEqual(dayMinus('2026-03-30', 2), '2026-03-28');
  assert.strictEqual(dayMinus('2026-01-01', 1), '2025-12-31');
});

// ------------------------------------------------------------------ admin API
async function withAdmin(opts, fn) {
  const dir = tmpDir();
  const store = opts.store === null ? null : new ShipStore({ dir });
  const app = express();
  app.use('/ship-admin', adminRouter({ store, supabaseUrl: 'https://sb.test', supabaseKey: 'pk', ...opts }));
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
  try { await fn({ req, store }); } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('admin: protus admin account logs in; others do not; data needs a session', async () => {
  const calls = [];
  await withAdmin({ fetchImpl: fakeSupabase(calls) }, async ({ req }) => {
    assert.strictEqual((await req('/stats')).status, 401);
    assert.strictEqual((await req('/stats', { token: 'nonsense.token' })).status, 401);

    const wrong = await req('/login', { method: 'POST', body: { email: 'teacher@test.lt', password: 'nope' } });
    assert.deepStrictEqual([wrong.status, wrong.body.error], [401, 'bad_login']);
    const student = await req('/login', { method: 'POST', body: { email: 'student@test.lt', password: 'right' } });
    assert.deepStrictEqual([student.status, student.body.error], [401, 'not_admin']);

    const good = await req('/login', { method: 'POST', body: { email: 'teacher@test.lt', password: 'right' } });
    assert.strictEqual(good.status, 200);
    assert.ok(good.body.token);
    // Only this one Supabase session is closed, not the teacher's other ones.
    assert.ok(calls.some((c) => c.url === 'https://sb.test/auth/v1/logout?scope=local'));

    const token = good.body.token;
    assert.strictEqual((await req('/me', { token })).body.email, 'teacher@test.lt');
    const stats = await req('/stats?days=7', { token });
    assert.strictEqual(stats.body.days.length, 7);
    assert.deepStrictEqual((await req('/games', { token })).body.games, []);
    assert.strictEqual((await req('/games/20261218-110000-BKLM-1', { token })).status, 404);
    assert.strictEqual((await req('/games/..%2F..%2Fsecret', { token })).status, 404);

    // A token signed with another key is refused.
    const forged = token.split('.')[0] + '.AAAA';
    assert.strictEqual((await req('/me', { token: forged })).status, 401);
  });
});

test('admin: too many wrong passwords are blocked for a while', async () => {
  await withAdmin({ fetchImpl: fakeSupabase() }, async ({ req }) => {
    for (let i = 0; i < 10; i++) await req('/login', { method: 'POST', body: { email: 'x@test.lt', password: 'no' } });
    const blocked = await req('/login', { method: 'POST', body: { email: 'teacher@test.lt', password: 'right' } });
    assert.deepStrictEqual([blocked.status, blocked.body.error], [429, 'too_many']);
  });
});

test('admin: without the Supabase settings the login says so', async () => {
  await withAdmin({ supabaseUrl: '', supabaseKey: '' }, async ({ req }) => {
    const res = await req('/login', { method: 'POST', body: { email: 'a@b.lt', password: 'x' } });
    assert.deepStrictEqual([res.status, res.body.error], [503, 'not_configured']);
  });
});

// ------------------------------------------------------------------ over sockets
test('sockets: visits are counted and a played game is saved with the voyage code', async () => {
  const dir = tmpDir();
  const store = new ShipStore({ dir });
  const server = http.createServer();
  const io = new Server(server);
  const ship = attach(io, { store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/ship`;
  const sockets = [];
  const connect = (vid) => { const s = ioc(url, { transports: ['websocket'], forceNew: true, auth: vid ? { vid } : {} }); sockets.push(s); return s; };
  const call = (s, ev, payload) => new Promise((resolve) => s.emit(ev, payload, resolve));
  try {
    const host = connect('hostvid-123');
    await call(host, 'site:visit', {});
    await call(host, 'site:visit', {}); // same page load: counted once
    const { code } = await call(host, 'host:create', {});
    await call(host, 'host:op', { op: 'setShipCount', args: { count: 1 } });
    const players = [];
    for (const [i, name] of ['Ona', 'Jonas', 'Rūta'].entries()) {
      const s = connect(`playervid-${i}`);
      await call(s, 'site:visit', {});
      assert.ok((await call(s, 'player:join', { code, name })).ok);
      players.push(s);
    }
    assert.ok((await call(host, 'host:op', { op: 'start' })).ok);
    const v = ship.voyages.get(code);
    const game = [...v.games.values()][0];
    assert.ok(game.recordId.endsWith(`-${code}-1`));

    let day = store.statsView(1).days[0];
    assert.deepStrictEqual([day.visits, day.visitors, day.voyages, day.games, day.players], [4, 4, 1, 1, 3]);

    // The host ends the game; it is saved as stopped by the host.
    await call(host, 'host:op', { op: 'ship', args: { shipId: game.id, action: 'end' } });
    const rec = store.getGame(game.recordId);
    assert.strictEqual(rec.status, 'stopped');
    assert.strictEqual(rec.winner, 'HOST');
    assert.deepStrictEqual(rec.crew.map((c) => c.name).sort(), ['Jonas', 'Ona', 'Rūta']);
    assert.ok(rec.events.some((e) => e.type === 'host' && e.action === 'end'));
    day = store.statsView(1).days[0];
    assert.strictEqual(day.finished, 0);
    assert.deepStrictEqual(ship.liveView(), { voyages: 1, sailing: 1, ships: 1, players: 3, hosts: 1 });
  } finally {
    for (const s of sockets) s.close();
    ship.stop();
    for (const v of ship.voyages.values()) v.dispose();
    io.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
