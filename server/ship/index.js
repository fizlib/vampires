'use strict';

// Socket.IO namespace "/ship" for "Vampyrų laivas". It shares the HTTP server (and port)
// with the original game but nothing else: separate namespace, separate state.
//
// Client -> server events all take (payload, ack) and ack with { ok, error?, ... }.
// Server -> client: 'host:state', 'player:state', 'player:removed'.

const crypto = require('crypto');
const { Voyage, safeEqual } = require('./voyage');

const CODE_ALPHABET = 'BCDFGHJKLMNPRSTVZ'; // consonants only: no accidental words, no 0/O 1/I
const CODE_LENGTH = 4;
const MAX_VOYAGES = 300;
const IDLE_MS = 6 * 60 * 60 * 1000; // a voyage nobody touched for 6 h is closed
const EMPTY_MS = 45 * 60 * 1000; // ...or one with nobody connected for 45 min
const SWEEP_MS = 5 * 60 * 1000;

function newCode(taken) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(CODE_LENGTH);
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!taken.has(code)) return code;
  }
  throw new Error('no free voyage code');
}

const normCode = (c) => (typeof c === 'string' ? c.trim().toUpperCase().slice(0, 8) : '');

/** The browser's random id (sent in the socket handshake), used only for counting visitors. */
const visitorId = (socket) => {
  const v = socket.handshake && socket.handshake.auth && socket.handshake.auth.vid;
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null;
};

/**
 * @param {object} io  Socket.IO server
 * @param {object} [opts]
 * @param {string} [opts.path]
 * @param {import('./store').ShipStore} [opts.store]  saved logs + daily counts (off when missing)
 */
function attach(io, { path = '/ship', store = null } = {}) {
  const nsp = io.of(path);
  const voyages = new Map();
  const count = (fn) => { if (store) { try { fn(store); } catch (e) { console.error('[ship] stats failed:', e); } } };

  // Very small per-socket rate limiter (protects against runaway clients).
  const allow = (socket) => {
    const now = Date.now();
    const b = socket.data.bucket || (socket.data.bucket = { t: now, n: 0 });
    if (now - b.t > 1000) { b.t = now; b.n = 0; }
    b.n++;
    return b.n <= 30;
  };

  const handle = (socket, event, fn) => {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!allow(socket)) return reply({ ok: false, error: 'too_fast' });
      try {
        const res = await fn(payload && typeof payload === 'object' ? payload : {});
        reply(res || { ok: true });
      } catch (e) {
        console.error(`[ship] ${event} failed:`, e);
        reply({ ok: false, error: 'server_error' });
      }
    });
  };

  const unbind = (socket) => {
    const v = socket.data.code && voyages.get(socket.data.code);
    if (v) {
      v.detach(socket);
      for (const room of socket.rooms) if (room !== socket.id) socket.leave(room);
    }
    socket.data.code = null;
    socket.data.role = null;
    socket.data.playerId = null;
  };

  const hostVoyage = (socket) => {
    const v = socket.data.role === 'host' ? voyages.get(socket.data.code) : null;
    if (!v) throw Object.assign(new Error('not host'), { expose: 'not_host' });
    v.touch();
    return v;
  };

  const playerGame = (socket) => {
    const v = socket.data.role === 'player' ? voyages.get(socket.data.code) : null;
    const g = v && v.gameFor(socket.data.playerId);
    return g;
  };

  nsp.on('connection', (socket) => {
    socket.data = { code: null, role: null, playerId: null, vid: visitorId(socket) };

    handle(socket, 'time:sync', () => ({ ok: true, now: Date.now() }));

    // A page was opened (sent once per page load, not on reconnects).
    handle(socket, 'site:visit', () => {
      if (socket.data.visited) return { ok: true };
      socket.data.visited = true;
      count((s) => s.visit(socket.data.vid));
      return { ok: true };
    });

    // ---------------------------------------------------------------- host
    handle(socket, 'host:create', () => {
      if (voyages.size >= MAX_VOYAGES) return { ok: false, error: 'server_full' };
      unbind(socket);
      const code = newCode(voyages);
      const v = new Voyage({ code, nsp, store });
      voyages.set(code, v);
      count((s) => s.voyageCreated(code));
      socket.data.code = code;
      socket.data.role = 'host';
      v.attachHost(socket);
      console.log(`[ship] voyage ${code} created (${voyages.size} active)`);
      return { ok: true, code, hostToken: v.hostToken };
    });

    handle(socket, 'host:resume', ({ code, hostToken }) => {
      const v = voyages.get(normCode(code));
      if (!v || !safeEqual(hostToken, v.hostToken)) return { ok: false, error: 'voyage_not_found' };
      unbind(socket);
      socket.data.code = v.code;
      socket.data.role = 'host';
      v.attachHost(socket);
      return { ok: true, code: v.code };
    });

    handle(socket, 'host:op', async ({ op, args = {} }) => {
      let v;
      try { v = hostVoyage(socket); } catch (e) { return { ok: false, error: 'not_host' }; }
      const a = args && typeof args === 'object' ? args : {};
      switch (op) {
        case 'settings': return v.status === 'LOBBY' ? v.updateSettings(a.patch) : { ok: false, error: 'already_sailing' };
        case 'addShip': return v.status === 'LOBBY' ? v.addShip() : { ok: false, error: 'already_sailing' };
        case 'removeShip': return v.status === 'LOBBY' ? v.removeShip(a.shipId) : { ok: false, error: 'already_sailing' };
        case 'setShipCount': return v.status === 'LOBBY' ? v.setShipCount(a.count) : { ok: false, error: 'already_sailing' };
        case 'movePlayer': return v.status === 'LOBBY' || !v.gameFor(a.playerId) ? v.movePlayer(a.playerId, a.shipId) : { ok: false, error: 'in_game' };
        case 'shuffle': return v.status === 'LOBBY' ? v.shuffleCrews() : { ok: false, error: 'already_sailing' };
        case 'splitBySize': return v.status === 'LOBBY' ? v.splitBySize(a.size) : { ok: false, error: 'already_sailing' };
        case 'addBot': return v.status === 'LOBBY' ? v.addBot(a.shipId) : { ok: false, error: 'already_sailing' };
        case 'kick': return v.kick(a.playerId);
        case 'renamePlayer': return v.renamePlayer(a.playerId, a.name);
        case 'start': return v.start();
        case 'harbour': return v.returnToHarbour();
        case 'restartShip': return v.restartShip(a.shipId);
        case 'ship': return v.shipControl(a.shipId, a.action, a);
        case 'skipAll': return v.status === 'SAILING' ? v.skipAll() : { ok: false, error: 'not_sailing' };
        case 'close': {
          v.dispose();
          voyages.delete(v.code);
          nsp.to(`v:${v.code}:host`).emit('host:closed');
          for (const p of v.players.values()) nsp.to(v.playerRoom(p.id)).emit('player:removed', { reason: 'closed' });
          return { ok: true };
        }
        default: return { ok: false, error: 'unknown_op' };
      }
    });

    // ---------------------------------------------------------------- player
    handle(socket, 'player:peek', ({ code }) => {
      const v = voyages.get(normCode(code));
      if (!v) return { ok: false, error: 'voyage_not_found' };
      return { ok: true, code: v.code, status: v.status };
    });

    handle(socket, 'player:join', ({ code, name }) => {
      const v = voyages.get(normCode(code));
      if (!v) return { ok: false, error: 'voyage_not_found' };
      const res = v.join(name);
      if (!res.ok) return res;
      res.player.vid = socket.data.vid;
      unbind(socket);
      socket.data.code = v.code;
      socket.data.role = 'player';
      socket.data.playerId = res.player.id;
      v.attachPlayer(socket, res.player);
      return { ok: true, code: v.code, playerId: res.player.id, token: res.player.token };
    });

    // Is this saved seat still in a live voyage? Read-only: does not attach the socket.
    handle(socket, 'player:check', ({ code, playerId, token }) => {
      const v = voyages.get(normCode(code));
      if (!v) return { ok: false, error: 'voyage_not_found' };
      const res = v.resume(playerId, token);
      return res.ok ? { ok: true, code: v.code } : res;
    });

    handle(socket, 'player:resume', ({ code, playerId, token }) => {
      const v = voyages.get(normCode(code));
      if (!v) return { ok: false, error: 'voyage_not_found' };
      const res = v.resume(playerId, token);
      if (!res.ok) return res;
      if (!res.player.vid) res.player.vid = socket.data.vid;
      unbind(socket);
      socket.data.code = v.code;
      socket.data.role = 'player';
      socket.data.playerId = res.player.id;
      v.attachPlayer(socket, res.player);
      return { ok: true, code: v.code, playerId: res.player.id };
    });

    handle(socket, 'player:leave', () => {
      const v = socket.data.role === 'player' ? voyages.get(socket.data.code) : null;
      if (!v) return { ok: true };
      const res = v.leave(socket.data.playerId);
      if (res.ok) unbind(socket);
      return res;
    });

    // ---------------------------------------------------------------- in game
    handle(socket, 'game:night', ({ type, targetId }) => {
      const g = playerGame(socket);
      if (!g) return { ok: false, error: 'no_game' };
      return g.nightAction(socket.data.playerId, { type, targetId: typeof targetId === 'string' ? targetId : null });
    });

    handle(socket, 'game:vote', ({ targetId }) => {
      const g = playerGame(socket);
      if (!g) return { ok: false, error: 'no_game' };
      return g.vote(socket.data.playerId, typeof targetId === 'string' ? targetId : null);
    });

    handle(socket, 'game:chat', ({ text }) => {
      const g = playerGame(socket);
      if (!g) return { ok: false, error: 'no_game' };
      return g.chatMessage(socket.data.playerId, text);
    });

    handle(socket, 'game:jailChat', ({ text }) => {
      const g = playerGame(socket);
      if (!g) return { ok: false, error: 'no_game' };
      return g.jailChatMessage(socket.data.playerId, text);
    });

    socket.on('disconnect', () => {
      const v = socket.data.code && voyages.get(socket.data.code);
      if (v) v.detach(socket);
    });
  });

  // Close abandoned voyages so memory and timers don't pile up.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, v] of voyages) {
      const idle = now - v.lastActivity;
      if (idle > IDLE_MS || (v.connectedCount === 0 && idle > EMPTY_MS)) {
        v.dispose();
        voyages.delete(code);
        console.log(`[ship] voyage ${code} closed after inactivity (${voyages.size} active)`);
      }
    }
  }, SWEEP_MS);
  sweep.unref && sweep.unref();

  /** What is happening right now, for the admin panel. */
  const liveView = () => {
    let sailing = 0, ships = 0, players = 0, hosts = 0;
    for (const v of voyages.values()) {
      if (v.status === 'SAILING') { sailing++; ships += v.games.size; }
      if (v.hostSockets.size) hosts++;
      for (const p of v.players.values()) if (!p.isBot && p.sockets.size) players++;
    }
    return { voyages: voyages.size, sailing, ships, players, hosts };
  };

  return { nsp, voyages, store, liveView, stop: () => clearInterval(sweep) };
}

module.exports = { attach };
