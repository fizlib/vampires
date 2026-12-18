import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { store } from '../net.js';
import { plural } from '../lt.js';

// Admin API on the game server (/ship-admin). Same server as the game: VITE_SERVER_URL in
// production, the Vite proxy in development.
const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');
const KEY = 'laivas.admin';

// ------------------------------------------------------------------ session
let session = store.get(KEY);
if (session && session.exp && session.exp < Date.now()) session = null;
const listeners = new Set();

export function setSession(next) {
  session = next;
  store.set(KEY, next);
  listeners.forEach((l) => l());
}

export function useSession() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => session,
  );
}

// ------------------------------------------------------------------ requests
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${SERVER_URL}/ship-admin${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    return { ok: false, error: 'offline' };
  }
  const data = await res.json().catch(() => ({ ok: false, error: res.status === 404 ? 'no_admin_api' : 'server_error' }));
  if (res.status === 401 && data.error === 'login_needed' && session) setSession(null);
  return data;
}

export async function login(email, password) {
  const res = await api('/login', { method: 'POST', body: { email, password } });
  if (res.ok) setSession({ token: res.token, email: res.email, exp: res.exp });
  return res;
}

/** Load `path` (null = wait). Returns { data, error, loading, reload }. */
export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, loading: !!path });
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api(path).then((res) => {
      if (!live) return;
      setState(res.ok ? { data: res, error: null, loading: false } : { data: null, error: res.error, loading: false });
    });
    return () => { live = false; };
  }, [path, n]);
  return { ...state, reload };
}

const ERRORS = {
  bad_login: 'Neteisingas el. paštas arba slaptažodis.',
  not_admin: 'Ši paskyra neturi administratoriaus teisių.',
  too_many: 'Per daug bandymų. Pabandyk po 15 minučių.',
  auth_down: 'Nepavyko patikrinti prisijungimo. Bandyk vėliau.',
  not_configured: 'Serveryje nenustatytas prisijungimas.',
  no_store: 'Serveris nesaugo žaidimų.',
  no_admin_api: 'Serveris dar neatnaujintas.',
  not_found: 'Žaidimas nerastas.',
  offline: 'Nėra ryšio su serveriu.',
  server_error: 'Serverio klaida.',
};
export const adminError = (code) => ERRORS[code] || 'Kažkas nepavyko.';

// ------------------------------------------------------------------ dates (Lithuanian time)
export const TZ = 'Europe/Vilnius';
const fmt = (opts) => new Intl.DateTimeFormat('lt-LT', { timeZone: TZ, ...opts });
const dayFmt = fmt({ month: 'long', day: 'numeric', weekday: 'long' });
const dayYearFmt = fmt({ year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
const timeFmt = fmt({ hour: '2-digit', minute: '2-digit' });
const shortDayFmt = fmt({ month: 'short', day: 'numeric' });

const thisYear = new Date().getFullYear();
/** 'YYYY-MM-DD' -> "gruodžio 18 d., penktadienis" (year added when not this year). */
export function dayName(day) {
  const d = new Date(`${day}T12:00:00Z`);
  const text = (d.getUTCFullYear() === thisYear ? dayFmt : dayYearFmt).format(d);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export const shortDay = (day) => shortDayFmt.format(new Date(`${day}T12:00:00Z`));
export const timeOf = (ms) => timeFmt.format(new Date(ms));

export function duration(from, to) {
  if (!from || !to) return '';
  const min = Math.max(1, Math.round((to - from) / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} val. ${min % 60} min`;
}

const count = (n, one, few, many) => `${n} ${plural(n, one, few, many)}`;

/** "3 žaidėjai + 4 botai · 4 naktys" */
export function crewLine(humans, bots, rounds) {
  let t = count(humans, 'žaidėjas', 'žaidėjai', 'žaidėjų');
  if (bots) t += ` + ${count(bots, 'botas', 'botai', 'botų')}`;
  if (rounds) t += ` · ${count(rounds, 'naktis', 'naktys', 'naktų')}`;
  return t;
}

export const RESULT = {
  GOOD: 'Laimėjo įgula',
  EVIL: 'Laimėjo vampyrai',
  JESTER: 'Laimėjo juokdarys',
};

/** Short result text + a tone for the badge. */
export function resultOf(g) {
  if (g.status === 'playing') return { text: 'Vyksta', tone: 'live' };
  if (g.status === 'interrupted') return { text: 'Nutrūko', tone: 'off' };
  if (g.status === 'stopped' || g.winner === 'HOST' || !g.winner) return { text: 'Nutraukta', tone: 'off' };
  return { text: RESULT[g.winner] || g.winner, tone: g.winner.toLowerCase() };
}
