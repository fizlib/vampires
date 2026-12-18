'use strict';

// A Voyage is one hosted session (one join code). In the harbour (lobby) the host arranges
// players into ships; when the voyage sets sail each ship becomes an independent ShipGame
// with its own phases and timers. Many voyages run side by side on one server.

const crypto = require('crypto');
const { ShipGame } = require('./engine');
const { BotDriver, botName } = require('./bots');
const { composition, CONFIGURABLE_ROLES, shuffle } = require('./roles');
const { sanitizeText } = require('./engine');

const LIMITS = {
  maxShips: 8,
  maxPlayers: 120,
  maxCrew: 16,
  minCrew: 3,
  nameLength: 20,
};

// Ships are simply numbered (Laivas 1, Laivas 2, …) so players can find theirs at a glance.
const shipName = (n) => `Laivas ${n}`;

const DEFAULT_SETTINGS = {
  nightTime: 30,
  discussTime: 90,
  voteTime: 15,
  revealRoles: true,
  chatEnabled: true,
  roleMode: 'auto', // 'auto' | 'custom'
  roleCounts: { Investigator: 1, Lookout: 1, Doctor: 1, Jailor: 1, Vampire: 2, 'Vampire Framer': 0, Jester: 1 },
  autoAssign: true, // newcomers go to the smallest ship automatically
};

const token = () => crypto.randomBytes(16).toString('hex');
const shortId = () => crypto.randomBytes(5).toString('hex');
const clampInt = (v, lo, hi, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const ok = (extra) => ({ ok: true, ...extra });
const fail = (error, extra) => ({ ok: false, error, ...extra });

function cleanName(raw) {
  return sanitizeText(raw, LIMITS.nameLength);
}

class Voyage {
  constructor({ code, nsp, store = null }) {
    this.code = code;
    this.nsp = nsp;
    this.store = store; // saved logs + daily counts (optional)
    this.hostToken = token();
    this.createdAt = Date.now();
    this.lastActivity = Date.now();
    this.status = 'LOBBY'; // LOBBY | SAILING
    this.voyageNo = 0;
    this.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    this.players = new Map(); // id -> { id, token, name, shipId, isBot, sockets:Set, joinedAt }
    this.ships = [];
    this.games = new Map(); // shipId -> ShipGame
    this.gameSeq = 0; // every ShipGame gets its own run number (a ship can play again mid-voyage)
    this.hostSockets = new Set();
    this.pending = null; // broadcast scheduled
    this.dirtyAll = false;
    this.dirtyShips = new Set();
    this.disposed = false;
    this.bots = new BotDriver();
    this.addShip(); // one ship to start; the host adds more from the lobby
  }

  touch() { this.lastActivity = Date.now(); }

  // ------------------------------------------------------------- rooms & broadcast
  get hostRoom() { return `v:${this.code}:host`; }
  playerRoom(id) { return `v:${this.code}:p:${id}`; }

  attachHost(socket) {
    this.hostSockets.add(socket.id);
    socket.join(this.hostRoom);
    this.touch();
    this.broadcast();
  }

  attachPlayer(socket, player) {
    player.sockets.add(socket.id);
    socket.join(this.playerRoom(player.id));
    this.touch();
    this.broadcast();
  }

  detach(socket) {
    this.hostSockets.delete(socket.id);
    for (const p of this.players.values()) {
      if (p.sockets.delete(socket.id)) this.broadcast();
    }
  }

  get connectedCount() {
    let n = this.hostSockets.size;
    for (const p of this.players.values()) n += p.sockets.size;
    return n;
  }

  /** Coalesce many state changes in one tick into one round of emits. */
  broadcast(shipId) {
    if (this.disposed) return;
    if (shipId) this.dirtyShips.add(shipId); else this.dirtyAll = true;
    if (this.pending) return;
    this.pending = setImmediate(() => {
      this.pending = null;
      try { this.flush(); } catch (e) { console.error(`[voyage ${this.code}] broadcast failed:`, e); }
    });
  }

  flush() {
    const all = this.dirtyAll;
    const ships = this.dirtyShips;
    this.dirtyAll = false;
    this.dirtyShips = new Set();
    const now = Date.now();
    if (this.hostSockets.size) this.nsp.to(this.hostRoom).emit('host:state', { ...this.hostView(), serverNow: now });
    for (const p of this.players.values()) {
      if (p.isBot || !p.sockets.size) continue;
      if (!all && !(p.shipId && ships.has(p.shipId))) continue;
      this.nsp.to(this.playerRoom(p.id)).emit('player:state', { ...this.playerView(p), serverNow: now });
    }
  }

  // ------------------------------------------------------------- views
  shipLobbyView(ship) {
    const crew = this.crewOf(ship.id);
    return {
      id: ship.id,
      name: ship.name,
      seed: ship.seed,
      crew: crew.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot, connected: p.isBot || p.sockets.size > 0 })),
    };
  }

  hostView() {
    const shipsLobby = this.ships.map((s) => {
      const v = this.shipLobbyView(s);
      v.plan = v.crew.length ? composition(v.crew.length, this.settings) : {};
      return v;
    });
    const dock = [...this.players.values()].filter((p) => !p.shipId).map((p) => ({ id: p.id, name: p.name, isBot: p.isBot, connected: p.isBot || p.sockets.size > 0 }));
    return {
      code: this.code,
      status: this.status,
      voyageNo: this.voyageNo,
      settings: this.settings,
      limits: LIMITS,
      ships: shipsLobby,
      dock,
      games: this.status === 'SAILING' ? this.ships.filter((s) => this.games.has(s.id)).map((s) => {
        const game = this.games.get(s.id);
        const view = game.hostView();
        // Who is offline right now, so the host can hand a lost seat back.
        const crew = view.crew.map((c) => ({ ...c, connected: c.isBot || this.isConnected(c.id) }));
        return { ...view, crew, seed: s.seed, run: game.run };
      }) : [],
    };
  }

  isConnected(playerId) {
    const p = this.players.get(playerId);
    return !!(p && p.sockets.size);
  }

  playerView(p) {
    const base = {
      code: this.code,
      status: this.status,
      voyageNo: this.voyageNo,
      me: { id: p.id, name: p.name, shipId: p.shipId },
      ships: this.ships.map((s) => this.shipLobbyView(s)),
    };
    const game = p.shipId && this.status === 'SAILING' ? this.games.get(p.shipId) : null;
    if (game && game.player(p.id)) {
      const ship = this.ships.find((s) => s.id === p.shipId);
      return { ...base, game: { ...game.playerView(p.id), seed: ship ? ship.seed : 0, run: game.run } };
    }
    return base;
  }

  // ------------------------------------------------------------- players
  crewOf(shipId) {
    return [...this.players.values()].filter((p) => p.shipId === shipId).sort((a, b) => a.joinedAt - b.joinedAt);
  }

  nameTaken(name, exceptId) {
    const n = name.toLowerCase();
    for (const p of this.players.values()) if (p.id !== exceptId && p.name.toLowerCase() === n) return true;
    return false;
  }

  /** Ship with the fewest crew (that still has room). With mannedOnly, empty ships are skipped if any ship has crew. */
  smallestShip(mannedOnly = false) {
    let pool = this.ships;
    if (mannedOnly) {
      const manned = this.ships.filter((s) => this.crewOf(s.id).length > 0);
      if (manned.length) pool = manned;
    }
    let best = null;
    for (const s of pool) {
      const n = this.crewOf(s.id).length;
      if (n >= LIMITS.maxCrew) continue;
      if (!best || n < best.n) best = { ship: s, n };
    }
    return best ? best.ship : null;
  }

  join(rawName) {
    const name = cleanName(rawName);
    if (name.length < 2) return fail('name_short');
    if (this.players.size >= LIMITS.maxPlayers) return fail('voyage_full');
    if (this.nameTaken(name)) return fail('name_taken');
    const p = { id: shortId(), token: token(), name, shipId: null, isBot: false, sockets: new Set(), joinedAt: Date.now() };
    // During a game newcomers wait on the dock for the next voyage.
    if (this.status === 'LOBBY' && this.settings.autoAssign) {
      const s = this.smallestShip();
      if (s) p.shipId = s.id;
    }
    this.players.set(p.id, p);
    this.touch();
    this.broadcast();
    return ok({ player: p });
  }

  resume(playerId, playerToken) {
    const p = this.players.get(playerId);
    if (!p || p.isBot) return fail('player_not_found');
    if (!safeEqual(p.token, playerToken)) return fail('player_not_found');
    return ok({ player: p });
  }

  leave(playerId) {
    const p = this.players.get(playerId);
    if (!p) return ok();
    if (this.status === 'SAILING' && p.shipId && this.games.has(p.shipId)) {
      // Leaving mid-game: stay in the game record (so roles stay consistent) but drop the seat.
      return fail('in_game');
    }
    this.players.delete(playerId);
    this.nsp.to(this.playerRoom(playerId)).emit('player:removed', { reason: 'left' });
    this.broadcast();
    return ok();
  }

  /**
   * Someone lost their seat (another browser, a cleared phone) and joined again as a
   * newcomer. The host gives them their old seat back: the newcomer's phone becomes that
   * player and the newcomer entry is dropped. The seat gets a new key, so only the phone
   * the host chose can use it. Only an offline seat can be handed over.
   */
  handover(newcomerId, seatId) {
    const from = this.players.get(newcomerId);
    const seat = this.players.get(seatId);
    if (!from || !seat || from === seat || from.isBot || seat.isBot) return fail('player_not_found');
    if (this.gameFor(from.id)) return fail('in_game');
    if (seat.sockets.size) return fail('seat_online');
    if (!from.sockets.size) return fail('player_offline');
    seat.token = token();
    if (!seat.vid) seat.vid = from.vid;
    this.players.delete(from.id);
    // The phone saves its new seat and resumes into it (see PlayerApp).
    this.nsp.to(this.playerRoom(from.id)).emit('player:seat', { code: this.code, playerId: seat.id, token: seat.token, name: seat.name });
    this.touch();
    this.broadcast();
    return ok();
  }

  // ------------------------------------------------------------- host: harbour
  addShip() {
    if (this.ships.length >= LIMITS.maxShips) return fail('too_many_ships');
    const name = shipName(this.ships.length + 1);
    const usedSeeds = new Set(this.ships.map((s) => s.seed));
    let seed = 0;
    while (usedSeeds.has(seed)) seed++;
    const ship = { id: shortId(), name, seed };
    this.ships.push(ship);
    this.broadcast();
    return ok({ ship });
  }

  removeShip(shipId) {
    if (this.ships.length <= 1) return fail('last_ship');
    const idx = this.ships.findIndex((s) => s.id === shipId);
    if (idx < 0) return fail('no_ship');
    this.ships.splice(idx, 1);
    this.ships.forEach((s, i) => { s.name = shipName(i + 1); });
    // Crew of the removed ship are spread over the remaining ships (or the dock).
    for (const p of this.players.values()) {
      if (p.shipId !== shipId) continue;
      const s = this.settings.autoAssign ? this.smallestShip() : null;
      p.shipId = s ? s.id : null;
    }
    this.broadcast();
    return ok();
  }

  setShipCount(count) {
    const n = clampInt(count, 1, LIMITS.maxShips, this.ships.length);
    while (this.ships.length < n) this.addShip();
    while (this.ships.length > n) this.removeShip(this.ships[this.ships.length - 1].id);
    return ok();
  }

  movePlayer(playerId, shipId) {
    const p = this.players.get(playerId);
    if (!p) return fail('player_not_found');
    if (shipId) {
      const ship = this.ships.find((s) => s.id === shipId);
      if (!ship) return fail('no_ship');
      if (p.shipId !== shipId && this.crewOf(shipId).length >= LIMITS.maxCrew) return fail('ship_full');
    }
    p.shipId = shipId || null;
    this.broadcast();
    return ok();
  }

  /** Spread everybody randomly and evenly over the ships. */
  shuffleCrews() {
    const everyone = shuffle([...this.players.values()]);
    // Keep humans evenly spread first, then bots, so bots don't cluster on one ship.
    const humans = everyone.filter((p) => !p.isBot);
    const bots = everyone.filter((p) => p.isBot);
    const order = [...humans, ...bots];
    const counts = new Map(this.ships.map((s) => [s.id, 0]));
    for (const p of order) {
      const target = [...counts.entries()].filter(([, n]) => n < LIMITS.maxCrew).sort((a, b) => a[1] - b[1])[0];
      p.shipId = target ? target[0] : null;
      if (target) counts.set(target[0], target[1] + 1);
    }
    this.broadcast();
    return ok();
  }

  addBot(shipId) {
    const ship = shipId ? this.ships.find((s) => s.id === shipId) : this.smallestShip();
    if (!ship) return fail('no_ship');
    if (this.crewOf(ship.id).length >= LIMITS.maxCrew) return fail('ship_full');
    if (this.players.size >= LIMITS.maxPlayers) return fail('voyage_full');
    const name = botName([...this.players.values()].map((p) => p.name));
    const p = { id: shortId(), token: null, name, shipId: ship.id, isBot: true, sockets: new Set(), joinedAt: Date.now() };
    this.players.set(p.id, p);
    this.broadcast();
    return ok();
  }

  kick(playerId) {
    const p = this.players.get(playerId);
    if (!p) return ok();
    if (this.status === 'SAILING' && p.shipId && this.games.get(p.shipId)?.player(p.id)) return fail('in_game');
    this.players.delete(playerId);
    this.nsp.to(this.playerRoom(playerId)).emit('player:removed', { reason: 'kicked' });
    this.broadcast();
    return ok();
  }

  renamePlayer(playerId, rawName) {
    const p = this.players.get(playerId);
    const name = cleanName(rawName);
    if (!p || name.length < 2) return fail('name_short');
    if (this.nameTaken(name, p.id)) return fail('name_taken');
    if (this.status === 'SAILING' && this.games.get(p.shipId)?.player(p.id)) return fail('in_game');
    p.name = name;
    this.broadcast();
    return ok();
  }

  updateSettings(patch) {
    if (!patch || typeof patch !== 'object') return fail('bad_settings');
    const s = this.settings;
    if ('nightTime' in patch) s.nightTime = clampInt(patch.nightTime, 15, 600, s.nightTime);
    if ('discussTime' in patch) s.discussTime = clampInt(patch.discussTime, 15, 900, s.discussTime);
    if ('voteTime' in patch) s.voteTime = clampInt(patch.voteTime, 10, 300, s.voteTime);
    for (const key of ['revealRoles', 'chatEnabled', 'autoAssign']) {
      if (key in patch) s[key] = !!patch[key];
    }
    if ('roleMode' in patch) s.roleMode = patch.roleMode === 'custom' ? 'custom' : 'auto';
    if (patch.roleCounts && typeof patch.roleCounts === 'object') {
      for (const role of CONFIGURABLE_ROLES) {
        if (role in patch.roleCounts) s.roleCounts[role] = clampInt(patch.roleCounts[role], 0, 8, s.roleCounts[role]);
      }
    }
    this.broadcast();
    return ok();
  }

  // ------------------------------------------------------------- sailing
  start() {
    if (this.status !== 'LOBBY') return fail('already_sailing');
    // Anyone left on the dock joins the smallest ship that already has a crew.
    for (const p of this.players.values()) {
      if (!p.shipId) {
        const s = this.smallestShip(true);
        if (s) p.shipId = s.id;
      }
    }
    const manned = this.ships.filter((s) => this.crewOf(s.id).length > 0);
    if (!manned.length) return fail('no_crew');
    const tooSmall = manned.filter((s) => this.crewOf(s.id).length < LIMITS.minCrew);
    if (tooSmall.length) return fail('crew_too_small', { ships: tooSmall.map((s) => s.name) });

    this.status = 'SAILING';
    this.voyageNo++;
    for (const ship of manned) this.games.set(ship.id, this.newGame(ship));
    for (const game of this.games.values()) { game.start(); this.recordStart(game); }
    this.broadcast();
    return ok();
  }

  newGame(ship) {
    const crew = this.crewOf(ship.id).map((p) => ({ id: p.id, name: p.name, isBot: p.isBot }));
    const game = new ShipGame({
      id: ship.id,
      name: ship.name,
      crew,
      settings: this.settings,
      hooks: {
        changed: () => { this.touch(); this.broadcast(ship.id); this.saveLater(game); },
        onFinish: (g) => this.recordEnd(g),
        onDispose: (g) => this.recordEnd(g),
        onPhase: (g) => this.bots.onPhase(g),
        onChat: (g, m) => this.bots.onChat(g, m),
        onJail: (g) => this.bots.onJail(g),
        onJailChat: (g, m) => this.bots.onJailChat(g, m),
      },
    });
    game.run = ++this.gameSeq;
    return game;
  }

  // ------------------------------------------------------------- saved logs
  /** Never let a logging problem break a game. */
  withStore(fn) {
    if (!this.store) return;
    try { fn(this.store); } catch (e) { console.error(`[voyage ${this.code}] log failed:`, e); }
  }

  recordStart(game) {
    this.withStore((store) => {
      const players = game.players.filter((p) => !p.isBot).map((p) => {
        const vp = this.players.get(p.id);
        return (vp && vp.vid) || `${this.code}:${p.id}`;
      });
      store.gameStarted({ voyage: this, game, players });
    });
  }

  saveLater(game) { this.withStore((store) => store.gameChanged(game)); }
  recordEnd(game) { this.withStore((store) => store.gameEnded(game)); }

  /**
   * One finished ship plays again straight away (same crew, new roles) while the other
   * ships are still at sea. Players waiting on the dock come aboard if there is room.
   */
  restartShip(shipId) {
    if (this.status !== 'SAILING') return fail('not_sailing');
    const ship = this.ships.find((s) => s.id === shipId);
    const old = ship && this.games.get(shipId);
    if (!old) return fail('no_ship');
    if (old.state !== 'GAME_OVER') return fail('ship_not_finished');
    if (this.settings.autoAssign) {
      for (const p of [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt)) {
        if (!p.shipId && this.crewOf(shipId).length < LIMITS.maxCrew) p.shipId = shipId;
      }
    }
    if (this.crewOf(shipId).length < LIMITS.minCrew) return fail('crew_too_small', { ships: [ship.name] });
    old.dispose();
    const game = this.newGame(ship);
    this.games.set(shipId, game);
    game.start();
    this.recordStart(game);
    this.broadcast();
    return ok();
  }

  /** Back to the harbour: same players, same ships, new game. */
  returnToHarbour() {
    if (this.status !== 'SAILING') return ok();
    for (const g of this.games.values()) g.dispose();
    this.games.clear();
    this.status = 'LOBBY';
    // Place latecomers who waited on the dock.
    if (this.settings.autoAssign) {
      for (const p of this.players.values()) if (!p.shipId) { const s = this.smallestShip(); if (s) p.shipId = s.id; }
    }
    this.broadcast();
    return ok();
  }

  gameFor(playerId) {
    const p = this.players.get(playerId);
    if (!p || !p.shipId || this.status !== 'SAILING') return null;
    const g = this.games.get(p.shipId);
    return g && g.player(playerId) ? g : null;
  }

  /** Host control of one ship (or all ships when shipId === '*'). */
  shipControl(shipId, op, args = {}) {
    const games = shipId === '*' ? [...this.games.values()] : [this.games.get(shipId)].filter(Boolean);
    if (!games.length) return fail('no_ship');
    let last = ok();
    for (const g of games) {
      switch (op) {
        case 'skip': last = g.skip(); break;
        case 'pause': last = g.pause(); break;
        case 'resume': last = g.resume(); break;
        case 'addTime': last = g.addTime(args.seconds); break;
        case 'end': last = g.hostEnd(); break;
        case 'setAlive': last = g.hostSetAlive(args.playerId, args.alive); break;
        case 'setRole': last = g.hostSetRole(args.playerId, args.role); break;
        default: return fail('unknown_op');
      }
    }
    return shipId === '*' ? ok() : last;
  }

  /**
   * Skip the phase on every ship at once so they stay in step. If the ships have drifted
   * apart, the ones behind are first moved up to the ship that is furthest on (and given
   * its clock); only when all are level does everyone move on together.
   */
  skipAll() {
    const games = [...this.games.values()].filter((g) => g.active && g.position >= 0);
    if (!games.length) return fail('nothing_to_skip');
    const lead = Math.max(...games.map((g) => g.position));
    const behind = games.filter((g) => g.position < lead);
    if (!behind.length) {
      for (const g of games) g.skip();
      return ok();
    }
    const leader = games.find((g) => g.position === lead);
    const clock = leader.timing();
    for (const g of behind) {
      for (let i = 0; i < 12 && g.active && g.position >= 0 && g.position < lead; i++) {
        if (!g.skip().ok) break;
      }
      if (g.active && g.position === lead) g.matchTimer(clock);
    }
    return ok({ caughtUp: behind.length });
  }

  dispose() {
    this.disposed = true;
    if (this.pending) clearImmediate(this.pending);
    for (const g of this.games.values()) g.dispose();
    this.games.clear();
  }
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

module.exports = { Voyage, LIMITS, DEFAULT_SETTINGS, safeEqual };
