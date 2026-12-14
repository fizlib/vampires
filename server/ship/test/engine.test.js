'use strict';
// Run: node --test ship/test   (from the server folder)
const test = require('node:test');
const assert = require('node:assert');
const { ShipGame } = require('../engine');
const { composition } = require('../roles');

function fakeClock() {
  let now = 1000;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
  };
}

const SETTINGS = { nightTime: 30, discussTime: 60, voteTime: 30, revealRoles: true, chatEnabled: true, roleMode: 'auto' };

function makeGame(roles, settings = {}) {
  const clock = fakeClock();
  const crew = roles.map((r, i) => ({ id: `p${i}`, name: `P${i}`, isBot: false }));
  const g = new ShipGame({ id: 's1', name: 'Test', crew, settings: { ...SETTINGS, ...settings }, hooks: {}, clock, rng: () => 0 });
  g.assignRoles = function () {
    this.players.forEach((p, i) => { p.role = roles[i]; p.alignment = require('../roles').alignmentOf(roles[i]); p.healsRemaining = roles[i] === 'Doctor' ? 3 : undefined; });
  };
  g.start();
  return { g, clock, p: (i) => `p${i}` };
}

const lastNote = (g, id) => g.player(id).journal[g.player(id).journal.length - 1];

test('auto composition always has the right size and at least one vampire', () => {
  for (let n = 1; n <= 20; n++) {
    const c = composition(n, { roleMode: 'auto' });
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    assert.strictEqual(total, n, `n=${n}`);
    assert.ok(c.Vampire >= 1, `n=${n}`);
  }
  assert.deepStrictEqual(composition(5, { roleMode: 'auto' }), { Vampire: 1, Investigator: 1, Doctor: 1, Lookout: 1, Jester: 1 });
});

test('auto composition adds a Vampire Framer from 8 crew up', () => {
  assert.strictEqual(composition(7, { roleMode: 'auto' })['Vampire Framer'], undefined);
  assert.deepStrictEqual(composition(8, { roleMode: 'auto' }), {
    Vampire: 1, 'Vampire Framer': 1, Investigator: 1, Doctor: 1, Lookout: 1, Jester: 1, Jailor: 1, Citizen: 1,
  });
  assert.strictEqual(composition(10, { roleMode: 'auto' })['Vampire Framer'], 1);
  assert.strictEqual(composition(20, { roleMode: 'auto' })['Vampire Framer'], 1);
});

test('custom composition trims to crew size keeping a vampire and good majority', () => {
  const c = composition(4, { roleMode: 'custom', roleCounts: { Vampire: 3, Jester: 1, Investigator: 1, Doctor: 1 } });
  assert.strictEqual(Object.values(c).reduce((a, b) => a + b, 0), 4);
  assert.strictEqual(c.Vampire, 1);
});

test('night 1: no biting; investigator learns exact role', () => {
  const { g, clock, p } = makeGame(['Vampire', 'Investigator', 'Doctor', 'Citizen', 'Citizen']);
  assert.strictEqual(g.state, 'NIGHT');
  assert.strictEqual(g.nightAction(p(0), { type: 'BITE', targetId: p(3) }).error, 'no_bite_tonight');
  assert.ok(g.nightAction(p(1), { type: 'INVESTIGATE', targetId: p(0) }).ok);
  clock.advance(30000);
  assert.strictEqual(g.state, 'DAY_DISCUSS');
  assert.deepStrictEqual(lastNote(g, p(1)).params, { name: 'P0', role: 'Vampire' });
});

test('night 2 bite turns the target unless healed or jailed', () => {
  const { g, clock, p } = makeGame(['Vampire', 'Investigator', 'Doctor', 'Citizen', 'Citizen', 'Citizen', 'Citizen']);
  clock.advance(30000 + 60000 + 30000); // night 1, discuss, vote (no votes)
  assert.strictEqual(g.state, 'NIGHT');
  assert.strictEqual(g.round, 2);
  assert.ok(g.nightAction(p(0), { type: 'BITE', targetId: p(3) }).ok);
  assert.ok(g.nightAction(p(2), { type: 'HEAL', targetId: p(3) }).ok);
  clock.advance(30000);
  assert.strictEqual(g.player(p(3)).role, 'Citizen');
  assert.strictEqual(g.player(p(2)).healsRemaining, 2);
  assert.strictEqual(lastNote(g, p(2)).key, 'heal.saved');
  // Round 4: bite unprotected.
  clock.advance(60000 + 30000 + 30000 + 60000 + 30000);
  assert.strictEqual(g.round, 4);
  assert.ok(g.nightAction(p(0), { type: 'BITE', targetId: p(4) }).ok);
  clock.advance(30000);
  assert.strictEqual(g.player(p(4)).role, 'Vampire');
  assert.strictEqual(g.player(p(4)).alignment, 'evil');
});

test('framed target looks like a vampire; lookout sees visitors', () => {
  const { g, clock, p } = makeGame(['Vampire Framer', 'Investigator', 'Lookout', 'Citizen', 'Citizen', 'Vampire']);
  g.nightAction(p(0), { type: 'FRAME', targetId: p(3) });
  g.nightAction(p(1), { type: 'INVESTIGATE', targetId: p(3) });
  g.nightAction(p(2), { type: 'LOOKOUT', targetId: p(3) });
  clock.advance(30000);
  assert.strictEqual(lastNote(g, p(1)).params.role, 'Vampire');
  assert.deepStrictEqual(lastNote(g, p(2)).params.names.sort(), ['P0', 'P1']);
});

test('jailor executing an innocent dies at dawn; prisoner action is cancelled', () => {
  const { g, clock, p } = makeGame(['Vampire', 'Jailor', 'Investigator', 'Citizen', 'Citizen', 'Citizen']);
  assert.ok(g.nightAction(p(2), { type: 'INVESTIGATE', targetId: p(0) }).ok);
  assert.ok(g.nightAction(p(1), { type: 'JAIL', targetId: p(2) }).ok);
  assert.strictEqual(g.nightAction(p(2), { type: 'INVESTIGATE', targetId: p(0) }).error, 'jailed');
  assert.ok(g.jailChatMessage(p(2), 'I am innocent').ok);
  assert.ok(g.nightAction(p(1), { type: 'EXECUTE' }).ok);
  clock.advance(30000);
  assert.strictEqual(g.player(p(2)).alive, false);
  assert.strictEqual(g.player(p(1)).alive, false, 'jailor died of guilt');
  assert.ok(!g.player(p(2)).journal.some((n) => n.key === 'investigate.result'));
});

test('majority vote throws someone overboard; jester wins when ousted', () => {
  const { g, clock, p } = makeGame(['Vampire', 'Jester', 'Citizen', 'Citizen', 'Citizen']);
  clock.advance(30000 + 60000);
  assert.strictEqual(g.state, 'DAY_VOTE');
  for (const v of [0, 2, 3]) assert.ok(g.vote(p(v), p(1)).ok);
  assert.strictEqual(g.vote(p(1), p(1)).error, 'bad_target');
  clock.advance(30000);
  assert.strictEqual(g.state, 'GAME_OVER');
  assert.strictEqual(g.winner, 'JESTER');
});

test('everyone voted -> vote closes after grace period', () => {
  const { g, clock, p } = makeGame(['Vampire', 'Citizen', 'Citizen', 'Citizen', 'Citizen']);
  clock.advance(30000 + 60000);
  for (let i = 0; i < 5; i++) g.vote(p(i), p(i === 0 ? 1 : 0));
  clock.advance(5000);
  assert.strictEqual(g.state, 'GAME_OVER');
  assert.strictEqual(g.winner, 'GOOD');
});

test('vampires win at half of the living', () => {
  const { g, clock, p } = makeGame(['Vampire', 'Citizen', 'Citizen']);
  clock.advance(30000 + 60000);
  g.vote(p(0), p(1)); g.vote(p(2), p(1));
  clock.advance(30000);
  assert.strictEqual(g.player(p(1)).alive, false);
  assert.strictEqual(g.state, 'GAME_OVER');
  assert.strictEqual(g.winner, 'EVIL');
});

test('pause freezes the timer; resume continues; skip advances', () => {
  const { g, clock } = makeGame(['Vampire', 'Citizen', 'Citizen', 'Citizen', 'Citizen']);
  clock.advance(10000);
  g.pause();
  clock.advance(100000);
  assert.strictEqual(g.state, 'NIGHT');
  assert.strictEqual(g.timing().remainingMs, 20000);
  g.resume();
  clock.advance(20000);
  assert.strictEqual(g.state, 'DAY_DISCUSS');
  g.skip();
  assert.strictEqual(g.state, 'DAY_VOTE');
});

test('views never leak roles to other players', () => {
  const { g, p } = makeGame(['Vampire', 'Citizen', 'Investigator', 'Citizen', 'Vampire']);
  const v = g.playerView(p(1));
  assert.strictEqual(v.me.role, 'Citizen');
  for (const c of v.crew) if (c.id !== p(1)) { assert.strictEqual(c.role, null); assert.strictEqual(c.isVampire, undefined); }
  const vv = g.playerView(p(0));
  assert.strictEqual(vv.crew.find((c) => c.id === p(4)).isVampire, true);
  assert.strictEqual(vv.crew.find((c) => c.id === p(2)).isVampire, false);
});

test('night chat is vampires-only', () => {
  const { g, p } = makeGame(['Vampire', 'Citizen', 'Investigator', 'Citizen', 'Vampire']);
  assert.ok(g.chatMessage(p(0), 'who tonight?').ok);
  assert.strictEqual(g.chatMessage(p(1), 'hello').error, 'chat_closed');
  assert.strictEqual(g.playerView(p(1)).chat.length, 0);
  assert.strictEqual(g.playerView(p(4)).chat.length, 1);
  assert.strictEqual(g.hostView().chat.length, 0);
  // No written chat by day: the crew talks out loud.
  g.skip();
  assert.strictEqual(g.state, 'DAY_DISCUSS');
  assert.strictEqual(g.chatMessage(p(1), 'hello').error, 'chat_closed');
  assert.strictEqual(g.chatMessage(p(0), 'hello').error, 'chat_closed');
});

test('skip for all ships keeps them in step and catches up ships that fell behind', () => {
  const { Voyage } = require('../voyage');
  const crew = ['Vampire', 'Citizen', 'Citizen', 'Citizen', 'Citizen'];
  const a = makeGame(crew);
  const b = makeGame(crew);
  const fleet = { games: new Map([['a', a.g], ['b', b.g]]) };
  const skipAll = () => Voyage.prototype.skipAll.call(fleet);

  // Level: both move on together.
  assert.ok(skipAll().ok);
  assert.deepStrictEqual([a.g.state, b.g.state], ['DAY_DISCUSS', 'DAY_DISCUSS']);

  // Ship A gets ahead (skipped on its own) and has 20 s left of its vote.
  a.g.skip();
  a.clock.advance(10000);
  assert.strictEqual(a.g.state, 'DAY_VOTE');
  // Ship B is brought up to A, with A's clock; A is left alone.
  assert.strictEqual(skipAll().caughtUp, 1);
  assert.deepStrictEqual([a.g.state, b.g.state], ['DAY_VOTE', 'DAY_VOTE']);
  assert.strictEqual(b.g.timing().remainingMs, a.g.timing().remainingMs);

  // Level again: both go to the next night together; a finished ship is ignored.
  b.g.hostEnd();
  assert.ok(skipAll().ok);
  assert.strictEqual(a.g.state, 'NIGHT');
  assert.strictEqual(b.g.state, 'GAME_OVER');
});
