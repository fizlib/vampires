'use strict';

// One ship = one independent game. Same rules as the original Vampires game:
//  - Night 1 starts the game. Vampires may bite only on even nights; the most-voted target is
//    turned into a Vampire unless they are jailed or healed by a Doctor (ties: random).
//  - Investigator learns the exact role (a framed target looks like a Vampire).
//  - Lookout learns who visited their target. Doctor has 3 heals (a heal is spent when the night
//    resolves). Jailor jails one crew member at night, can talk to them and may execute them;
//    executing a good crew member kills the Jailor at dawn. Framer frames every night and may
//    also bite on even nights. Jester wins if voted out.
//  - Day: discussion, then a vote; a crew member with >= half of the living crew's votes is
//    thrown overboard. Crew wins when no evil remains; vampires win at >= half of the living.
//
// The engine never talks to sockets. It calls `hooks.changed()` whenever its state changed and
// the owner (Voyage) re-sends the views. Private information goes into a per-player journal
// (persisted, so it survives reconnects); public events go into `logs`.

const { DOCTOR_HEALS, alignmentOf, isVampireRole, shuffle, composition, countsToPool, ROLES } = require('./roles');

const PHASE = { NIGHT: 'NIGHT', DAY_DISCUSS: 'DAY_DISCUSS', DAY_VOTE: 'DAY_VOTE', GAME_OVER: 'GAME_OVER' };
const VOTE_GRACE_MS = 5000; // when every living crew member has voted, the vote closes after this
const MAX_CHAT = 300;
const MAX_JAIL_CHAT = 200;
const CHAT_KEEP = 150;
const MAX_HISTORY = 6000;

const NIGHT_ROLE_ACTION = {
  Investigator: 'INVESTIGATE',
  Lookout: 'LOOKOUT',
  Doctor: 'HEAL',
};

const ok = (extra) => ({ ok: true, ...extra });
const fail = (error) => ({ ok: false, error });

class ShipGame {
  /**
   * @param {object} opts
   * @param {string} opts.id
   * @param {string} opts.name
   * @param {Array<{id,name,isBot}>} opts.crew
   * @param {object} opts.settings  voyage settings snapshot
   * @param {object} opts.hooks     { changed(), onPhase(game), onChat(game,msg), onJailChat(game,msg) }
   * @param {function} [opts.rng]
   * @param {object} [opts.clock]   { setTimeout, clearTimeout, now } (injectable for tests)
   */
  constructor({ id, name, crew, settings, hooks, rng, clock }) {
    this.id = id;
    this.name = name;
    this.settings = { ...settings };
    this.hooks = hooks || {};
    this.rng = rng || Math.random;
    this.clock = clock || { setTimeout, clearTimeout, now: () => Date.now() };

    this.players = crew.map((c) => ({
      id: c.id,
      name: c.name,
      isBot: !!c.isBot,
      role: null,
      alignment: null,
      alive: true,
      isTurned: false,
      revealedRole: null,
      healsRemaining: undefined,
      journal: [],
      deathRound: null,
      deathCause: null,
    }));
    this.byId = new Map(this.players.map((p) => [p.id, p]));

    this.state = 'READY';
    this.round = 0;
    this.phaseSeq = 0;
    this.phaseEndsAt = null;
    this.pausedRemaining = null; // ms left when paused (null = running)
    this.timer = null;
    this.timeouts = new Set();
    this.disposed = false;

    this.nightActions = {}; // actorId -> { type, targetId }   (main action, incl. BITE)
    this.frames = {}; // framerId -> targetId
    this.votes = {}; // voterId -> targetId
    this.jail = null; // { jailorId, prisonerId, chat: [], execute: false }
    this.chat = [];
    this.logs = [];
    this.winner = null;
    this.journalSeq = 0;
    this.logSeq = 0;
    this.eventSeq = 0; // shared order of public log lines and private notes
    this.chatSeq = 0;
    this.lastChatAt = new Map();
    // Full record for the admin log: every phase, action, vote, chat line and private note.
    this.history = [];
    this.startedAt = null;
    this.endedAt = null;
  }

  // ---------------------------------------------------------------- helpers
  get living() { return this.players.filter((p) => p.alive); }
  get isEvenNight() { return this.round % 2 === 0; }
  get canBite() { return this.state === PHASE.NIGHT && this.isEvenNight; }
  get active() { return this.state !== PHASE.GAME_OVER && this.state !== 'READY'; }

  player(id) { return this.byId.get(id) || null; }
  aliveVampires() { return this.players.filter((p) => p.alive && isVampireRole(p.role)); }

  changed() { if (!this.disposed && this.hooks.changed) this.hooks.changed(); }

  note(playerId, key, params = {}) {
    const p = this.player(playerId);
    if (!p) return;
    p.journal.push({ id: ++this.journalSeq, seq: ++this.eventSeq, round: this.round, phase: this.state, key, params, at: this.clock.now() });
    if (p.journal.length > 80) p.journal.splice(0, p.journal.length - 80);
    this.track('note', { to: p.id, name: p.name, key, params });
  }

  log(key, params = {}) {
    this.logs.push({ id: ++this.logSeq, seq: ++this.eventSeq, round: this.round, phase: this.state, key, params });
    this.track('log', { key, params });
  }

  /** Append to the admin record (never shown to players). */
  track(type, data = {}) {
    if (this.history.length >= MAX_HISTORY) return;
    this.history.push({ t: this.clock.now(), round: this.round, phase: this.state, type, ...data });
  }

  /** Name of a player for the record. */
  nameOf(id) { const p = this.player(id); return p ? p.name : null; }

  /** Schedule a callback that is dropped if the phase changes meanwhile (used by bots). */
  later(ms, fn) {
    const seq = this.phaseSeq;
    const t = this.clock.setTimeout(() => {
      this.timeouts.delete(t);
      if (this.disposed || this.phaseSeq !== seq) return;
      if (this.pausedRemaining !== null) { this.later(1000, fn); return; }
      try { fn(); } catch (e) { console.error(`[ship ${this.id}] delayed task failed:`, e); }
    }, Math.max(0, ms));
    this.timeouts.add(t);
  }

  // ---------------------------------------------------------------- lifecycle
  start() {
    this.startedAt = this.clock.now();
    this.assignRoles();
    for (const p of this.players) p.startRole = p.role;
    for (const p of this.players) this.note(p.id, 'role.assigned', { role: p.role });
    const vamps = this.aliveVampires();
    for (const v of vamps) {
      const allies = vamps.filter((o) => o.id !== v.id).map((o) => o.name);
      if (allies.length) this.note(v.id, 'vampire.allies', { names: allies });
    }
    this.startNight();
  }

  assignRoles() {
    const counts = composition(this.players.length, this.settings, this.rng);
    const pool = shuffle(countsToPool(counts), this.rng);
    this.players.forEach((p, i) => {
      p.role = pool[i] || 'Citizen';
      p.alignment = alignmentOf(p.role);
      p.healsRemaining = p.role === 'Doctor' ? DOCTOR_HEALS : undefined;
    });
  }

  setPhase(state, seconds, onEnd) {
    this.state = state;
    this.phaseSeq++;
    this.clearTimer();
    this.pausedRemaining = null;
    if (seconds) {
      const ms = seconds * 1000;
      this.phaseEndsAt = this.clock.now() + ms;
      this.phaseEnd = onEnd;
      this.armTimer(ms);
    } else {
      this.phaseEndsAt = null;
      this.phaseEnd = null;
    }
    this.track('phase', { seconds: seconds || 0 });
  }

  armTimer(ms) {
    const seq = this.phaseSeq;
    this.clearTimer();
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (this.disposed || seq !== this.phaseSeq || this.pausedRemaining !== null) return;
      const fn = this.phaseEnd;
      this.phaseEnd = null;
      if (fn) this.safely(fn);
    }, ms);
  }

  clearTimer() {
    if (this.timer) { this.clock.clearTimeout(this.timer); this.timer = null; }
  }

  safely(fn) {
    try { fn(); } catch (e) { console.error(`[ship ${this.id}] phase transition failed:`, e); }
    this.changed();
  }

  startNight() {
    this.round++;
    this.nightActions = {};
    this.frames = {};
    this.votes = {};
    this.jail = null;
    this.chat = [];
    this.setPhase(PHASE.NIGHT, this.settings.nightTime, () => this.resolveNight());
    this.log('night.start', { round: this.round });
    this.changed();
    this.hooks.onPhase && this.hooks.onPhase(this);
  }

  startDayDiscuss() {
    // A Jailor who executed an innocent dies of guilt at dawn.
    if (this.pendingGuilt) {
      const jailor = this.player(this.pendingGuilt);
      this.pendingGuilt = null;
      if (jailor && jailor.alive) {
        this.kill(jailor, 'guilt');
        this.log('guilt', { name: jailor.name, role: this.revealFor(jailor) });
        if (this.checkWin()) return;
      }
    }
    this.jail = null;
    this.chat = [];
    this.setPhase(PHASE.DAY_DISCUSS, this.settings.discussTime, () => this.startDayVote());
    this.changed();
    this.hooks.onPhase && this.hooks.onPhase(this);
  }

  startDayVote() {
    this.votes = {};
    this.setPhase(PHASE.DAY_VOTE, this.settings.voteTime, () => this.resolveVoting());
    this.changed();
    this.hooks.onPhase && this.hooks.onPhase(this);
  }

  revealFor(p) { return this.settings.revealRoles ? p.role : null; }

  kill(p, cause) {
    p.alive = false;
    p.deathRound = this.round;
    p.deathCause = cause;
    if (this.settings.revealRoles) p.revealedRole = p.role;
    delete this.votes[p.id];
    for (const [voter, target] of Object.entries(this.votes)) if (target === p.id) delete this.votes[voter];
  }

  // ---------------------------------------------------------------- night
  /**
   * action.type: INVESTIGATE | LOOKOUT | HEAL | BITE | FRAME | JAIL | EXECUTE | CANCEL_EXECUTE
   * action.targetId: target player id, or null to withdraw (INVESTIGATE/LOOKOUT/HEAL/BITE/FRAME)
   */
  nightAction(playerId, action) {
    if (this.state !== PHASE.NIGHT) return fail('not_night');
    const actor = this.player(playerId);
    if (!actor || !actor.alive) return fail('not_alive');
    const type = action && action.type;
    const targetId = action ? action.targetId ?? null : null;
    const target = targetId ? this.player(targetId) : null;
    if (targetId && (!target || !target.alive)) return fail('bad_target');

    // Jail related ---------------------------------------------------------
    if (type === 'JAIL') {
      if (actor.role !== 'Jailor') return fail('not_your_role');
      if (this.jail && this.jail.jailorId === actor.id) return fail('already_jailed');
      if (!target || target.id === actor.id) return fail('bad_target');
      this.jail = { jailorId: actor.id, prisonerId: target.id, chat: [], execute: false };
      const cancelled = this.nightActions[target.id];
      if (cancelled) {
        delete this.nightActions[target.id];
        if (cancelled.type === 'BITE') this.tellVampires('bite.jailedVote', { name: target.name }, target.id);
      }
      delete this.frames[target.id];
      this.note(actor.id, 'jail.jailor', { name: target.name });
      this.note(target.id, 'jail.prisoner', {});
      this.changed();
      this.hooks.onJail && this.hooks.onJail(this);
      return ok();
    }
    if (type === 'EXECUTE' || type === 'CANCEL_EXECUTE') {
      if (actor.role !== 'Jailor' || !this.jail || this.jail.jailorId !== actor.id) return fail('no_prisoner');
      const prisoner = this.player(this.jail.prisonerId);
      const execute = type === 'EXECUTE';
      if (this.jail.execute === execute) return ok();
      this.jail.execute = execute;
      this.note(actor.id, execute ? 'execute.decided' : 'execute.cancelled', { name: prisoner.name });
      this.note(prisoner.id, execute ? 'execute.prisoner' : 'execute.spared', {});
      this.changed();
      return ok();
    }

    if (this.jail && this.jail.prisonerId === actor.id) return fail('jailed');

    // Vampire bite ---------------------------------------------------------
    if (type === 'BITE') {
      if (!isVampireRole(actor.role)) return fail('not_your_role');
      if (!this.isEvenNight) return fail('no_bite_tonight');
      if (target && (isVampireRole(target.role) || target.id === actor.id)) return fail('bad_target');
      const prev = this.nightActions[actor.id];
      if (!target) {
        if (prev && prev.type === 'BITE') {
          delete this.nightActions[actor.id];
          this.tellVampires('bite.unvote', { voter: actor.name }, actor.id);
        }
      } else {
        this.nightActions[actor.id] = { type: 'BITE', targetId: target.id };
        this.tellVampires('bite.vote', { voter: actor.name, name: target.name }, actor.id);
      }
      this.changed();
      return ok();
    }

    if (type === 'FRAME') {
      if (actor.role !== 'Vampire Framer') return fail('not_your_role');
      if (target && (isVampireRole(target.role) || target.id === actor.id)) return fail('bad_target');
      if (target) this.frames[actor.id] = target.id; else delete this.frames[actor.id];
      this.changed();
      return ok();
    }

    // Investigator / Lookout / Doctor --------------------------------------
    const expected = NIGHT_ROLE_ACTION[actor.role];
    if (!expected || expected !== type) return fail('not_your_role');
    if (target && target.id === actor.id && actor.role !== 'Doctor') return fail('bad_target');
    if (type === 'HEAL' && target && (actor.healsRemaining || 0) <= 0) return fail('no_heals');
    if (!target) delete this.nightActions[actor.id];
    else this.nightActions[actor.id] = { type, targetId: target.id };
    this.changed();
    return ok();
  }

  tellVampires(key, params, exceptId) {
    const vamps = this.aliveVampires();
    if (vamps.length < 2) return;
    for (const v of vamps) if (v.id !== exceptId) this.note(v.id, key, params);
  }

  /** What everybody chose tonight, for the admin record. */
  trackNight() {
    const actions = [];
    for (const [by, act] of Object.entries(this.nightActions)) {
      actions.push({ by, name: this.nameOf(by), role: this.player(by)?.role, act: act.type, target: act.targetId, targetName: this.nameOf(act.targetId) });
    }
    for (const [by, target] of Object.entries(this.frames)) {
      actions.push({ by, name: this.nameOf(by), role: this.player(by)?.role, act: 'FRAME', target, targetName: this.nameOf(target) });
    }
    if (this.jail) {
      const { jailorId, prisonerId, execute } = this.jail;
      actions.push({ by: jailorId, name: this.nameOf(jailorId), role: this.player(jailorId)?.role, act: 'JAIL', target: prisonerId, targetName: this.nameOf(prisonerId), execute: !!execute });
    }
    this.track('night', { actions });
  }

  resolveNight() {
    this.trackNight();
    const visits = new Map(); // targetId -> Set(actor names)
    const visit = (actorId, targetId) => {
      const a = this.player(actorId);
      if (!a || !targetId) return;
      if (!visits.has(targetId)) visits.set(targetId, new Set());
      visits.get(targetId).add(a.name);
    };
    for (const [actorId, act] of Object.entries(this.nightActions)) visit(actorId, act.targetId);
    for (const [actorId, targetId] of Object.entries(this.frames)) visit(actorId, targetId);
    if (this.jail) visit(this.jail.jailorId, this.jail.prisonerId);

    // Doctors spend a heal for every heal they sent.
    const heals = [];
    for (const [actorId, act] of Object.entries(this.nightActions)) {
      if (act.type !== 'HEAL') continue;
      const doc = this.player(actorId);
      if (doc && doc.role === 'Doctor' && doc.healsRemaining > 0) {
        doc.healsRemaining--;
        heals.push({ actorId, targetId: act.targetId });
      }
    }

    // Vampire bite (even nights).
    if (this.isEvenNight) {
      const tally = {};
      for (const act of Object.values(this.nightActions)) {
        if (act.type === 'BITE') tally[act.targetId] = (tally[act.targetId] || 0) + 1;
      }
      const max = Math.max(0, ...Object.values(tally));
      const top = Object.keys(tally).filter((t) => tally[t] === max);
      if (top.length) {
        const vamps = this.aliveVampires();
        if (top.length > 1) for (const v of vamps) this.note(v.id, 'bite.tie', {});
        const target = this.player(top[Math.floor(this.rng() * top.length)]);
        if (target && target.alive && !isVampireRole(target.role)) {
          if (this.jail && this.jail.prisonerId === target.id) {
            this.log('bite.blocked', {});
            for (const v of vamps) this.note(v.id, 'bite.blockedJail', { name: target.name });
          } else if (heals.some((h) => h.targetId === target.id)) {
            this.log('bite.healed', {});
            for (const v of vamps) this.note(v.id, 'bite.blockedHeal', { name: target.name });
            for (const h of heals.filter((x) => x.targetId === target.id)) this.note(h.actorId, 'heal.saved', { name: target.name });
          } else {
            target.role = 'Vampire';
            target.alignment = 'evil';
            target.isTurned = true;
            target.healsRemaining = undefined;
            this.log('bite.turned', {});
            const allies = this.aliveVampires().filter((v) => v.id !== target.id).map((v) => v.name);
            this.note(target.id, 'turned', { names: allies });
            for (const v of vamps) this.note(v.id, 'bite.success', { name: target.name });
          }
        }
      }
    }

    // Framing (lasts for this night only).
    const framed = new Set();
    for (const [actorId, targetId] of Object.entries(this.frames)) {
      const framer = this.player(actorId);
      const target = this.player(targetId);
      if (framer && framer.alive && framer.role === 'Vampire Framer' && target) {
        framed.add(targetId);
        this.note(actorId, 'frame.done', { name: target.name });
      }
    }

    // Investigator & Lookout results.
    for (const [actorId, act] of Object.entries(this.nightActions)) {
      const actor = this.player(actorId);
      const target = this.player(act.targetId);
      if (!actor || !target) continue;
      if (act.type === 'INVESTIGATE') {
        const role = framed.has(target.id) ? 'Vampire' : target.role;
        this.note(actorId, 'investigate.result', { name: target.name, role });
      } else if (act.type === 'LOOKOUT') {
        const seen = shuffle([...(visits.get(target.id) || [])].filter((n) => n !== actor.name), this.rng);
        this.note(actorId, seen.length ? 'lookout.result' : 'lookout.none', { name: target.name, names: seen });
      }
    }

    // Jailor's decision.
    if (this.jail) {
      const jailor = this.player(this.jail.jailorId);
      const prisoner = this.player(this.jail.prisonerId);
      if (this.jail.execute && prisoner && prisoner.alive) {
        this.kill(prisoner, 'executed');
        this.log('executed', { name: prisoner.name, role: this.revealFor(prisoner) });
        if (prisoner.alignment === 'good') {
          this.pendingGuilt = jailor ? jailor.id : null;
          if (jailor) this.note(jailor.id, 'execute.innocent', { name: prisoner.name });
        } else if (jailor) {
          this.note(jailor.id, 'execute.guilty', { name: prisoner.name });
        }
      } else if (prisoner) {
        this.note(prisoner.id, 'jail.released', {});
      }
    }

    if (this.checkWin()) return;
    this.startDayDiscuss();
  }

  // ---------------------------------------------------------------- day
  vote(playerId, targetId) {
    if (this.state !== PHASE.DAY_VOTE) return fail('not_voting');
    const voter = this.player(playerId);
    if (!voter || !voter.alive) return fail('not_alive');
    if (targetId === null || targetId === undefined) {
      delete this.votes[voter.id];
    } else {
      const target = this.player(targetId);
      if (!target || !target.alive || target.id === voter.id) return fail('bad_target');
      this.votes[voter.id] = target.id;
    }
    this.maybeCloseVote();
    this.changed();
    return ok();
  }

  /** Once every living crew member has voted, shorten the remaining time to a short grace. */
  maybeCloseVote() {
    if (this.pausedRemaining !== null) return;
    const living = this.living;
    if (!living.length || !living.every((p) => this.votes[p.id])) return;
    const left = this.phaseEndsAt - this.clock.now();
    if (left > VOTE_GRACE_MS) {
      this.phaseEndsAt = this.clock.now() + VOTE_GRACE_MS;
      this.armTimer(VOTE_GRACE_MS);
    }
  }

  voteCounts() {
    const counts = {};
    for (const t of Object.values(this.votes)) counts[t] = (counts[t] || 0) + 1;
    return counts;
  }

  resolveVoting() {
    this.track('votes', {
      votes: Object.entries(this.votes).map(([by, target]) => ({ by, name: this.nameOf(by), target, targetName: this.nameOf(target) })),
      living: this.living.length,
    });
    const counts = this.voteCounts();
    const living = this.living.length;
    const top = Object.entries(counts).filter(([, n]) => n >= living / 2);
    // Two people with exactly half the votes each: nobody goes overboard.
    const victim = top.length === 1 ? this.player(top[0][0]) : null;
    if (victim && victim.alive) {
      this.kill(victim, 'overboard');
      if (victim.role === 'Jester') {
        this.log('ousted', { name: victim.name, role: victim.role });
        this.finish('JESTER', { name: victim.name });
        return;
      }
      this.log('ousted', { name: victim.name, role: this.revealFor(victim) });
    } else {
      this.log('vote.none', {});
    }
    if (this.checkWin()) return;
    this.startNight();
  }

  checkWin() {
    const living = this.living;
    const evil = living.filter((p) => p.alignment === 'evil').length;
    if (evil === 0) { this.finish('GOOD'); return true; }
    if (evil >= living.length / 2) { this.finish('EVIL'); return true; }
    return false;
  }

  finish(winner, params = {}) {
    this.winner = winner;
    this.setPhase(PHASE.GAME_OVER, 0);
    this.jail = null;
    this.endedAt = this.clock.now();
    this.log(`win.${winner.toLowerCase()}`, params);
    this.clearBots();
    this.changed();
    this.hooks.onFinish && this.hooks.onFinish(this);
  }

  // ---------------------------------------------------------------- chat
  chatMessage(playerId, text) {
    const p = this.player(playerId);
    if (!p || !p.alive) return fail('not_alive');
    if (this.settings.chatEnabled === false && !p.isBot) return fail('chat_disabled');
    // Only the vampires write to each other, at night. By day the crew talks out loud in the room.
    if (this.state !== PHASE.NIGHT || !isVampireRole(p.role)) return fail('chat_closed');
    if (this.jail && this.jail.prisonerId === p.id) return fail('jailed');
    const clean = sanitizeText(text, MAX_CHAT);
    if (!clean) return fail('empty');
    if (!this.rateOk(p.id)) return fail('too_fast');
    const msg = { id: ++this.chatSeq, senderId: p.id, senderName: p.name, message: clean, vampire: true, at: this.clock.now() };
    this.chat.push(msg);
    if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
    this.track('chat', { by: p.id, name: p.name, text: clean });
    this.changed();
    if (!p.isBot && this.hooks.onChat) this.hooks.onChat(this, msg);
    return ok();
  }

  jailChatMessage(playerId, text) {
    if (this.state !== PHASE.NIGHT || !this.jail) return fail('no_jail');
    const p = this.player(playerId);
    if (!p || !p.alive) return fail('not_alive');
    const from = p.id === this.jail.jailorId ? 'jailor' : p.id === this.jail.prisonerId ? 'prisoner' : null;
    if (!from) return fail('no_jail');
    const clean = sanitizeText(text, MAX_JAIL_CHAT);
    if (!clean) return fail('empty');
    if (!this.rateOk(p.id)) return fail('too_fast');
    const msg = { id: ++this.chatSeq, from, message: clean, at: this.clock.now() };
    this.jail.chat.push(msg);
    if (this.jail.chat.length > 60) this.jail.chat.shift();
    this.track('jailChat', { by: p.id, name: p.name, from, text: clean });
    this.changed();
    if (!p.isBot && this.hooks.onJailChat) this.hooks.onJailChat(this, msg);
    return ok();
  }

  rateOk(playerId) {
    const now = this.clock.now();
    const last = this.lastChatAt.get(playerId) || 0;
    if (now - last < 600) return false;
    this.lastChatAt.set(playerId, now);
    return true;
  }

  // ---------------------------------------------------------------- host controls
  skip() {
    if (!this.active || !this.phaseEnd) return fail('nothing_to_skip');
    this.track('host', { action: 'skip' });
    const fn = this.phaseEnd;
    this.phaseEnd = null;
    this.clearTimer();
    this.pausedRemaining = null;
    this.safely(fn);
    return ok();
  }

  /** Where the game is in the night/day cycle, for comparing ships (higher = further on). */
  get position() {
    const step = { [PHASE.NIGHT]: 0, [PHASE.DAY_DISCUSS]: 1, [PHASE.DAY_VOTE]: 2 }[this.state];
    return step === undefined ? -1 : this.round * 3 + step;
  }

  /** Set the running phase's clock to match another ship (same time left, same paused state). */
  matchTimer({ remainingMs, paused }) {
    if (!this.active || !this.phaseEndsAt || remainingMs == null) return fail('cannot_extend');
    const ms = Math.max(1000, remainingMs);
    if (paused) {
      this.clearTimer();
      this.pausedRemaining = ms;
    } else {
      this.pausedRemaining = null;
      this.phaseEndsAt = this.clock.now() + ms;
      this.armTimer(ms);
    }
    this.changed();
    return ok();
  }

  pause() {
    if (!this.active || this.pausedRemaining !== null || !this.phaseEndsAt) return fail('cannot_pause');
    this.pausedRemaining = Math.max(0, this.phaseEndsAt - this.clock.now());
    this.clearTimer();
    this.track('host', { action: 'pause' });
    this.changed();
    return ok();
  }

  resume() {
    if (this.pausedRemaining === null) return fail('not_paused');
    const ms = Math.max(1000, this.pausedRemaining);
    this.pausedRemaining = null;
    this.phaseEndsAt = this.clock.now() + ms;
    this.armTimer(ms);
    this.track('host', { action: 'resume' });
    this.changed();
    return ok();
  }

  /** Add (or remove, with negative) seconds to the running phase. */
  addTime(seconds) {
    if (!this.active || !this.phaseEndsAt) return fail('cannot_extend');
    const delta = Math.max(-600, Math.min(600, Number(seconds) || 0)) * 1000;
    this.track('host', { action: 'addTime', seconds: delta / 1000 });
    if (this.pausedRemaining !== null) {
      this.pausedRemaining = Math.max(1000, this.pausedRemaining + delta);
    } else {
      const left = Math.max(1000, this.phaseEndsAt - this.clock.now() + delta);
      this.phaseEndsAt = this.clock.now() + left;
      this.armTimer(left);
    }
    this.changed();
    return ok();
  }

  hostEnd() {
    if (this.state === PHASE.GAME_OVER) return ok();
    this.track('host', { action: 'end' });
    this.finish('HOST');
    return ok();
  }

  hostSetAlive(playerId, alive) {
    const p = this.player(playerId);
    if (!p || this.state === PHASE.GAME_OVER) return fail('bad_target');
    if (p.alive === !!alive) return ok();
    this.track('host', { action: alive ? 'revive' : 'kill', target: p.id, targetName: p.name });
    if (alive) {
      p.alive = true;
      p.deathRound = null;
      p.deathCause = null;
      p.revealedRole = null;
      this.log('host.revived', { name: p.name });
      this.note(p.id, 'host.revived', {});
    } else {
      this.kill(p, 'host');
      this.log('host.killed', { name: p.name, role: this.revealFor(p) });
      this.note(p.id, 'host.killed', {});
      if (this.jail && (this.jail.prisonerId === p.id || this.jail.jailorId === p.id)) this.jail = null;
      delete this.nightActions[p.id];
      delete this.frames[p.id];
    }
    if (!this.checkWin()) this.changed();
    return ok();
  }

  hostSetRole(playerId, role) {
    const p = this.player(playerId);
    if (!p || !ROLES[role] || this.state === PHASE.GAME_OVER) return fail('bad_target');
    this.track('host', { action: 'role', target: p.id, targetName: p.name, from: p.role, role });
    p.role = role;
    p.alignment = alignmentOf(role);
    p.healsRemaining = role === 'Doctor' ? DOCTOR_HEALS : undefined;
    delete this.nightActions[p.id];
    delete this.frames[p.id];
    this.note(p.id, 'host.role', { role });
    if (!this.checkWin()) this.changed();
    return ok();
  }

  clearBots() {
    for (const t of this.timeouts) this.clock.clearTimeout(t);
    this.timeouts.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimer();
    this.clearBots();
    if (this.hooks.onDispose) this.hooks.onDispose(this);
  }

  // ---------------------------------------------------------------- views
  timing() {
    return {
      phaseEndsAt: this.phaseEndsAt,
      paused: this.pausedRemaining !== null,
      remainingMs: this.pausedRemaining !== null ? this.pausedRemaining : this.phaseEndsAt ? Math.max(0, this.phaseEndsAt - this.clock.now()) : null,
    };
  }

  /** What the crew member `playerId` may see. */
  playerView(playerId) {
    const me = this.player(playerId);
    if (!me) return null;
    const over = this.state === PHASE.GAME_OVER;
    const iAmVampire = isVampireRole(me.role);
    const counts = this.state === PHASE.DAY_VOTE ? this.voteCounts() : {};
    const biteCounts = {};
    if (iAmVampire && this.canBite) {
      for (const act of Object.values(this.nightActions)) if (act.type === 'BITE') biteCounts[act.targetId] = (biteCounts[act.targetId] || 0) + 1;
    }
    const showVampChat = this.state !== PHASE.NIGHT || iAmVampire;
    let jail = null;
    if (this.jail && this.state === PHASE.NIGHT && (this.jail.jailorId === me.id || this.jail.prisonerId === me.id)) {
      const isJailor = this.jail.jailorId === me.id;
      jail = {
        as: isJailor ? 'jailor' : 'prisoner',
        otherName: isJailor ? this.player(this.jail.prisonerId)?.name : null, // prisoner doesn't learn the Jailor's name
        prisonerId: this.jail.prisonerId,
        execute: this.jail.execute,
        chat: this.jail.chat,
      };
    }
    const myAction = this.nightActions[me.id] || null;
    return {
      shipId: this.id,
      shipName: this.name,
      phase: this.state,
      round: this.round,
      canBite: this.canBite,
      winner: this.winner,
      ...this.timing(),
      chatEnabled: this.settings.chatEnabled !== false,
      revealRoles: !!this.settings.revealRoles,
      me: {
        id: me.id,
        name: me.name,
        role: me.role,
        alignment: me.alignment,
        alive: me.alive,
        isTurned: me.isTurned,
        healsRemaining: me.healsRemaining,
        jailed: !!(this.jail && this.jail.prisonerId === me.id),
      },
      crew: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        alive: p.alive,
        isBot: p.isBot,
        deathCause: p.deathCause,
        votes: counts[p.id] || 0,
        role: over ? p.role : p.revealedRole || (p.id === me.id ? me.role : null),
        alignment: over ? p.alignment : null,
        isTurned: over ? p.isTurned : undefined,
        isVampire: iAmVampire ? isVampireRole(p.role) : undefined,
        vampireRole: iAmVampire && isVampireRole(p.role) ? p.role : undefined,
        biteVotes: biteCounts[p.id] || 0,
      })),
      myAction: myAction ? { type: myAction.type, targetId: myAction.targetId } : null,
      myFrame: this.frames[me.id] || null,
      myVote: this.votes[me.id] || null,
      votedCount: Object.keys(this.votes).length,
      jail,
      chat: this.chat.filter((m) => (m.vampire ? iAmVampire && showVampChat : true)),
      logs: this.logs,
      journal: me.journal,
    };
  }

  /** Everything, for the host's console. */
  hostView() {
    const counts = this.state === PHASE.DAY_VOTE ? this.voteCounts() : {};
    const acted = new Set([...Object.keys(this.nightActions), ...Object.keys(this.frames)]);
    if (this.jail) acted.add(this.jail.jailorId);
    return {
      id: this.id,
      name: this.name,
      phase: this.state,
      round: this.round,
      canBite: this.canBite,
      winner: this.winner,
      ...this.timing(),
      crew: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        alive: p.alive,
        isBot: p.isBot,
        role: p.role,
        alignment: p.alignment,
        isTurned: p.isTurned,
        deathCause: p.deathCause,
        votes: counts[p.id] || 0,
        acted: this.state === PHASE.NIGHT ? acted.has(p.id) : undefined,
        voted: this.state === PHASE.DAY_VOTE ? !!this.votes[p.id] : undefined,
        jailed: !!(this.jail && this.jail.prisonerId === p.id),
      })),
      votedCount: Object.keys(this.votes).length,
      chat: this.chat.filter((m) => !m.vampire),
      logs: this.logs,
    };
  }

  /** Everything about this game, for the saved log (admin only). */
  recordView() {
    return {
      phase: this.state,
      round: this.round,
      winner: this.winner,
      startedAt: this.startedAt,
      endedAt: this.endedAt || null,
      settings: this.settings,
      crew: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        startRole: p.startRole || p.role,
        role: p.role,
        alive: p.alive,
        isTurned: p.isTurned,
        deathCause: p.deathCause,
        deathRound: p.deathRound,
      })),
      events: this.history,
    };
  }
}

function sanitizeText(text, max) {
  if (typeof text !== 'string') return '';
  // Strip control characters, collapse whitespace.
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

module.exports = { ShipGame, PHASE, sanitizeText };
