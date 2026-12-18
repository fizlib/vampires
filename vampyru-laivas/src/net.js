import { io } from 'socket.io-client';
import { useEffect, useState, useSyncExternalStore } from 'react';

// Backend: same server as the original game, namespace "/ship".
// Dev: Vite proxies /socket.io to localhost:3001. Prod: set VITE_SERVER_URL.
const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

// A random id for this browser, used only to count unique visitors per day.
function visitorId() {
  try {
    let id = localStorage.getItem('laivas.vid');
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('laivas.vid', id);
    }
    return id;
  } catch { return null; }
}

export const socket = io(`${SERVER_URL}/ship`, {
  transports: ['websocket', 'polling'],
  reconnectionDelay: 500,
  reconnectionDelayMax: 4000,
  auth: { vid: visitorId() },
});

// Count this page load once (not on reconnects). Admin pages are not counted.
if (!window.location.pathname.startsWith('/admin')) {
  socket.once('connect', () => socket.emit('site:visit', {}));
}

/** Emit with acknowledgement. Resolves to { ok, error, ... }; never rejects. */
export function call(event, payload = {}, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!socket.connected) {
      resolve({ ok: false, error: 'offline' });
      return;
    }
    socket.timeout(timeoutMs).emit(event, payload, (err, res) => {
      if (err) resolve({ ok: false, error: 'timeout' });
      else resolve(res || { ok: false, error: 'server_error' });
    });
  });
}

// ------------------------------------------------------------------ connection status
let connected = socket.connected;
const listeners = new Set();
const setConnected = (v) => { connected = v; listeners.forEach((l) => l()); };
socket.on('connect', () => setConnected(true));
socket.on('disconnect', () => setConnected(false));

export function useConnected() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => connected,
  );
}

// ------------------------------------------------------------------ server clock
// States carry `serverNow`; we keep the offset so countdowns agree on every device.
let clockOffset = 0;
export function noteServerTime(serverNow) {
  if (typeof serverNow === 'number') clockOffset = serverNow - Date.now();
}
export const serverNow = () => Date.now() + clockOffset;

/** Seconds left in a phase, re-rendering every 250 ms. */
export function useCountdown(timing) {
  const [, tick] = useState(0);
  const running = timing && timing.phaseEndsAt && !timing.paused;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [running]);
  if (!timing) return null;
  if (timing.paused) return Math.ceil((timing.remainingMs || 0) / 1000);
  if (!timing.phaseEndsAt) return null;
  return Math.max(0, Math.ceil((timing.phaseEndsAt - serverNow()) / 1000));
}

/** Subscribe to a server event while mounted. */
export function useSocketEvent(event, handler) {
  useEffect(() => {
    socket.on(event, handler);
    return () => socket.off(event, handler);
  }, [event, handler]);
}

// ------------------------------------------------------------------ local storage
export const store = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try {
      if (value === null || value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* private mode etc. */ }
  },
};
