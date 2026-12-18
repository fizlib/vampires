'use strict';
// Shared by the record/store tests.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ShipGame } = require('../engine');
const { alignmentOf } = require('../roles');

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ship-store-'));

function fakeClock(start = Date.UTC(2026, 11, 18, 9, 0, 0)) {
  let now = start;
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
    set: (ms) => { now = ms; },
  };
}

const SETTINGS = { nightTime: 30, discussTime: 60, voteTime: 30, revealRoles: true, chatEnabled: true, roleMode: 'auto' };

function makeGame(roles, hooks = {}, clock = fakeClock()) {
  const crew = roles.map((r, i) => ({ id: `p${i}`, name: `P${i}`, isBot: false }));
  const g = new ShipGame({ id: 's1', name: 'Laivas 1', crew, settings: SETTINGS, hooks, clock, rng: () => 0 });
  g.assignRoles = function () {
    this.players.forEach((p, i) => { p.role = roles[i]; p.alignment = alignmentOf(roles[i]); p.healsRemaining = roles[i] === 'Doctor' ? 3 : undefined; });
  };
  g.run = 1;
  return { g, clock };
}

/** Night 1: investigator checks the vampire; day 1: everyone votes the vampire out. */
function playToCrewWin(g, clock) {
  g.nightAction('p1', { type: 'INVESTIGATE', targetId: 'p0' });
  g.nightAction('p2', { type: 'HEAL', targetId: 'p2' });
  g.chatMessage('p0', 'labas');
  clock.advance(30000); // -> day
  clock.advance(60000); // -> vote
  for (const id of ['p1', 'p2', 'p3', 'p4']) g.vote(id, 'p0');
  clock.advance(30000);
}

/** Pretend Supabase: one admin account and one ordinary account. */
function fakeSupabase(calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/logout')) return { ok: true, status: 204, json: async () => ({}) };
    const { email, password } = JSON.parse(init.body);
    const users = { 'teacher@test.lt': { role: 'admin' }, 'student@test.lt': { role: undefined } };
    if (!users[email] || password !== 'right') return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
    return { ok: true, status: 200, json: async () => ({ access_token: 'at', user: { email, app_metadata: { role: users[email].role } } }) };
  };
}

module.exports = { tmpDir, fakeClock, SETTINGS, makeGame, playToCrewWin, fakeSupabase };
