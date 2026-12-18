'use strict';
// End-to-end over real sockets: several voyages, several ships each, running at the same time.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { Server } = require('socket.io');
const ioc = require('socket.io-client');
const { attach } = require('..');

let server, io, url, ship;
const clients = [];

test.before(async () => {
  server = http.createServer();
  io = new Server(server);
  ship = attach(io);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/ship`;
});

test.after(() => {
  for (const c of clients) c.close();
  ship.stop();
  for (const v of ship.voyages.values()) v.dispose();
  io.close();
  server.close();
});

function connect() {
  const s = ioc(url, { transports: ['websocket'], forceNew: true });
  s.states = [];
  s.on('host:state', (st) => { s.last = st; s.states.push(st); });
  s.on('player:state', (st) => { s.last = st; s.states.push(st); });
  clients.push(s);
  return s;
}
const call = (s, ev, payload) => new Promise((resolve) => s.emit(ev, payload, resolve));
const waitFor = async (pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timeout waiting for condition');
};

async function voyageWith(shipCount, names) {
  const host = connect();
  const created = await call(host, 'host:create', {});
  assert.ok(created.ok);
  await call(host, 'host:op', { op: 'setShipCount', args: { count: shipCount } });
  const players = [];
  for (const name of names) {
    const s = connect();
    const res = await call(s, 'player:join', { code: created.code.toLowerCase(), name });
    assert.ok(res.ok, `join ${name}: ${res.error}`);
    s.playerId = res.playerId;
    s.token = res.token;
    s.name = name;
    players.push(s);
  }
  await waitFor(() => host.last && host.last.ships.reduce((n, sh) => n + sh.crew.length, 0) === names.length);
  return { host, code: created.code, hostToken: created.hostToken, players };
}

test('three voyages with several ships run concurrently and stay isolated', async () => {
  const names = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
  const [A, B, C] = await Promise.all([
    voyageWith(2, names('Ana', 10)),
    voyageWith(3, names('Bea', 12)),
    voyageWith(1, names('Cid', 5)),
  ]);
  assert.notStrictEqual(A.code, B.code);

  // Auto-assign spread players evenly.
  assert.deepStrictEqual(A.host.last.ships.map((s) => s.crew.length), [5, 5]);
  assert.deepStrictEqual(B.host.last.ships.map((s) => s.crew.length), [4, 4, 4]);

  // Duplicate names are refused, case-insensitively.
  const dup = await call(connect(), 'player:join', { code: A.code, name: 'ana1' });
  assert.strictEqual(dup.error, 'name_taken');

  // Host moves a player; the player sees their new ship.
  const mover = A.players[0];
  const target = A.host.last.ships.find((s) => !s.crew.some((c) => c.id === mover.playerId));
  assert.ok((await call(A.host, 'host:op', { op: 'movePlayer', args: { playerId: mover.playerId, shipId: target.id } })).ok);
  await waitFor(() => mover.last && mover.last.me.shipId === target.id);

  // Ships below the minimum crew cannot sail.
  await call(C.host, 'host:op', { op: 'setShipCount', args: { count: 3 } });
  await call(C.host, 'host:op', { op: 'shuffle' });
  const bad = await call(C.host, 'host:op', { op: 'start' });
  assert.strictEqual(bad.error, 'crew_too_small');
  await call(C.host, 'host:op', { op: 'setShipCount', args: { count: 1 } });

  // Everyone sets sail.
  for (const V of [A, B, C]) assert.ok((await call(V.host, 'host:op', { op: 'start' })).ok);
  for (const V of [A, B, C]) {
    for (const p of V.players) await waitFor(() => p.last && p.last.game && p.last.game.me.role);
    assert.strictEqual(V.host.last.games.length, V.host.last.ships.filter((s) => s.crew.length).length);
  }
  // Isolation: nobody ever got a state of another voyage.
  for (const V of [A, B, C]) for (const p of V.players) assert.ok(p.states.every((st) => st.code === V.code));

  // Each ship has at least one vampire, and crews only see their own ship.
  for (const g of B.host.last.games) {
    assert.ok(g.crew.some((c) => c.role === 'Vampire' || c.role === 'Vampire Framer'));
    for (const c of g.crew) {
      const p = B.players.find((x) => x.playerId === c.id);
      assert.strictEqual(p.last.game.shipId, g.id);
      assert.strictEqual(p.last.game.crew.length, g.crew.length);
    }
  }

  // Joining during a game puts you on the dock.
  const late = connect();
  const lateRes = await call(late, 'player:join', { code: A.code, name: 'Vėlius' });
  assert.ok(lateRes.ok);
  await waitFor(() => late.last && late.last.status === 'SAILING');
  assert.strictEqual(late.last.me.shipId, null);
  assert.strictEqual(late.last.game, undefined);
});

test('a full game over sockets: the crew finds the vampire', async () => {
  const V = await voyageWith(1, ['Ona', 'Jonas', 'Rasa', 'Tomas', 'Eglė']);
  assert.ok((await call(V.host, 'host:op', { op: 'start' })).ok);
  for (const p of V.players) await waitFor(() => p.last && p.last.game && p.last.game.me.role);
  const game = () => V.players[0].last.game;
  assert.strictEqual(game().phase, 'NIGHT');

  // A reconnecting player gets their role back.
  const old = V.players[1];
  old.close();
  const again = connect();
  const res = await call(again, 'player:resume', { code: V.code, playerId: old.playerId, token: old.token });
  assert.ok(res.ok);
  await waitFor(() => again.last && again.last.game);
  assert.strictEqual(again.last.game.me.role, old.last.game.me.role);
  again.playerId = old.playerId;
  again.token = old.token;
  V.players[1] = again;
  // Wrong token is refused.
  assert.strictEqual((await call(connect(), 'player:resume', { code: V.code, playerId: old.playerId, token: 'x'.repeat(32) })).error, 'player_not_found');

  const shipId = V.host.last.games[0].id;
  const skip = () => call(V.host, 'host:op', { op: 'ship', args: { shipId, action: 'skip' } });
  await skip(); // night -> discuss
  await waitFor(() => game().phase === 'DAY_DISCUSS');
  // No written chat by day: the crew talks out loud.
  assert.strictEqual((await call(V.players[0], 'game:chat', { text: 'Labas, įgula!' })).error, 'chat_closed');
  await skip(); // discuss -> vote
  await waitFor(() => game().phase === 'DAY_VOTE');

  const vampire = V.players.find((p) => p.last.game.me.role === 'Vampire');
  const scapegoat = V.players.find((p) => p !== vampire);
  for (const p of V.players) {
    const target = p === vampire ? scapegoat : vampire;
    assert.ok((await call(p, 'game:vote', { targetId: target.playerId })).ok);
  }
  // Everybody voted -> closes after the grace period.
  await waitFor(() => game().phase !== 'DAY_VOTE', 8000);
  const end = game();
  assert.strictEqual(end.phase, 'GAME_OVER');
  assert.strictEqual(end.winner, 'GOOD');
  assert.ok(end.crew.every((c) => c.role));

  // Back to the harbour keeps everyone aboard.
  assert.ok((await call(V.host, 'host:op', { op: 'harbour' })).ok);
  await waitFor(() => V.players[0].last.status === 'LOBBY' && !V.players[0].last.game);
  assert.strictEqual(V.host.last.ships[0].crew.length, 5);
});

test('only the host can run host operations', async () => {
  const V = await voyageWith(1, ['Ona', 'Jonas', 'Rasa']);
  const res = await call(V.players[0], 'host:op', { op: 'start' });
  assert.strictEqual(res.error, 'not_host');
  const stranger = connect();
  assert.strictEqual((await call(stranger, 'host:resume', { code: V.code, hostToken: 'nope' })).error, 'voyage_not_found');
  const again = connect();
  assert.ok((await call(again, 'host:resume', { code: V.code, hostToken: V.hostToken })).ok);
});

test('dock players join manned ships on start, not empty ones', async () => {
  const V = await voyageWith(3, ['Ona', 'Jonas', 'Rasa', 'Tomas', 'Eglė', 'Lukas', 'Ieva']);
  const [s1, s2, s3] = V.host.last.ships;
  // Put everybody on ship 1 except two who wait on the dock; ships 2 and 3 stay empty.
  const everyone = [...s1.crew, ...s2.crew, ...s3.crew];
  for (const [i, p] of everyone.entries()) {
    await call(V.host, 'host:op', { op: 'movePlayer', args: { playerId: p.id, shipId: i < 5 ? s1.id : null } });
  }
  await waitFor(() => V.host.last.dock.length === 2);
  assert.ok((await call(V.host, 'host:op', { op: 'start' })).ok);
  await waitFor(() => V.host.last.games.length === 1);
  assert.strictEqual(V.host.last.games[0].crew.length, 7);
});

test('a finished ship can play again while the other ship is still at sea', async () => {
  const V = await voyageWith(2, ['Ona', 'Jonas', 'Rasa', 'Tomas', 'Eglė', 'Lukas']);
  assert.ok((await call(V.host, 'host:op', { op: 'start' })).ok);
  await waitFor(() => V.host.last.games.length === 2);
  const [a, b] = V.host.last.games;
  const op = (args) => call(V.host, 'host:op', { op: 'restartShip', args });

  // Only a finished ship may start over.
  assert.strictEqual((await op({ shipId: a.id })).error, 'ship_not_finished');
  assert.ok((await call(V.host, 'host:op', { op: 'ship', args: { shipId: a.id, action: 'end' } })).ok);
  await waitFor(() => V.host.last.games.find((g) => g.id === a.id).phase === 'GAME_OVER');

  // A latecomer waiting on the dock comes aboard the restarting ship.
  const late = connect();
  assert.ok((await call(late, 'player:join', { code: V.code, name: 'Vėlius' })).ok);
  await waitFor(() => V.host.last.dock.length === 1);

  assert.ok((await op({ shipId: a.id })).ok);
  await waitFor(() => V.host.last.games.find((g) => g.id === a.id).phase === 'NIGHT');
  const again = V.host.last.games.find((g) => g.id === a.id);
  assert.notStrictEqual(again.run, a.run);
  assert.strictEqual(again.crew.length, a.crew.length + 1);
  assert.strictEqual(V.host.last.status, 'SAILING');
  // The other ship sails on untouched.
  const other = V.host.last.games.find((g) => g.id === b.id);
  assert.strictEqual(other.run, b.run);
  assert.strictEqual(other.phase, 'NIGHT');
  await waitFor(() => late.last && late.last.game && late.last.game.me.role);
  assert.strictEqual(late.last.game.run, again.run);
});

test('player:check tells the home page if a saved seat is still live, without joining', async () => {
  const V = await voyageWith(1, ['Ona']);
  const p = V.players[0];
  const probe = connect();
  const seat = { code: V.code, playerId: p.playerId, token: p.token };
  assert.ok((await call(probe, 'player:check', seat)).ok);
  assert.strictEqual((await call(probe, 'player:check', { ...seat, token: 'x'.repeat(32) })).error, 'player_not_found');
  // The probe did not take the seat: it gets no state.
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(probe.states.length, 0);
  // Once the host closes the voyage, the seat is gone.
  assert.ok((await call(V.host, 'host:op', { op: 'close' })).ok);
  assert.strictEqual((await call(probe, 'player:check', seat)).error, 'voyage_not_found');
});

test('the host hands a lost seat back to a player who joined again', async () => {
  const V = await voyageWith(1, ['Ona', 'Jonas', 'Rasa']);
  assert.ok((await call(V.host, 'host:op', { op: 'start' })).ok);
  for (const p of V.players) await waitFor(() => p.last && p.last.game && p.last.game.me.role);
  const ona = V.players[0];
  const role = ona.last.game.me.role;
  const onaInGame = () => V.host.last.games[0].crew.find((c) => c.id === ona.playerId);
  assert.strictEqual(onaInGame().connected, true);

  // Ona's phone lost its seat, so she joins again under a new name and waits on the dock.
  const fresh = connect();
  const joined = await call(fresh, 'player:join', { code: V.code, name: 'Ona2' });
  assert.ok(joined.ok);
  await waitFor(() => V.host.last.dock.length === 1);
  const args = { playerId: joined.playerId, seatId: ona.playerId };
  const handover = () => call(V.host, 'host:op', { op: 'handover', args });

  // Only the host can do it, and only for a seat that is offline.
  assert.strictEqual((await call(fresh, 'host:op', { op: 'handover', args })).error, 'not_host');
  assert.strictEqual((await handover()).error, 'seat_online');

  ona.close();
  await waitFor(() => onaInGame().connected === false);
  const seat = new Promise((r) => fresh.once('player:seat', r));
  assert.ok((await handover()).ok);
  const id = await seat;
  assert.strictEqual(id.playerId, ona.playerId);
  assert.strictEqual(id.name, 'Ona');

  // The phone resumes into Ona's seat and gets her role back.
  assert.ok((await call(fresh, 'player:resume', id)).ok);
  await waitFor(() => fresh.last && fresh.last.game);
  assert.strictEqual(fresh.last.game.me.role, role);
  await waitFor(() => V.host.last.dock.length === 0 && onaInGame().connected);
  // The old key no longer opens the seat.
  assert.strictEqual((await call(connect(), 'player:resume', { code: V.code, playerId: ona.playerId, token: ona.token })).error, 'player_not_found');
});
