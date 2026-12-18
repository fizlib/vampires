import React, { useCallback, useEffect, useRef, useState } from 'react';
import { call, noteServerTime, socket, store, useConnected, useSocketEvent } from '../net.js';
import { Loader, useToast } from '../ui.jsx';
import { errorText } from '../lt.js';
import { navigate } from '../router.js';
import HostLobby from './HostLobby.jsx';
import Fleet from './Fleet.jsx';

const KEY = 'laivas.host';

export default function HostApp() {
  const connected = useConnected();
  const toast = useToast();
  const [state, setState] = useState(null);
  // init | resuming | creating | ready | closed (host closed the game) | failed (could not create)
  const [phase, setPhase] = useState('init');
  const [error, setError] = useState(null);
  const creatingRef = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useSocketEvent('host:state', useCallback((st) => {
    noteServerTime(st.serverNow);
    setState(st);
    setPhase('ready');
  }, []));

  // The host closed the game: back to the home page (replacing this page in the history,
  // so "back" doesn't land here and make a new game).
  useSocketEvent('host:closed', useCallback(() => {
    store.set(KEY, null);
    setState(null);
    setPhase('closed');
    navigate('/', true);
  }, []));

  // No game to resume: make one straight away, so "Sukurti naują žaidimą" is a single click.
  const create = useCallback(async ({ lost = false } = {}) => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setPhase('creating');
    setError(null);
    const res = await call('host:create');
    creatingRef.current = false;
    if (!res.ok) { setError(errorText(res.error)); setPhase('failed'); return; }
    store.set(KEY, { code: res.code, hostToken: res.hostToken });
    if (lost) toast('Ankstesnis žaidimas nebeegzistuoja, todėl sukurtas naujas.');
  }, [toast]);

  // (Re)attach to the saved voyage on every (re)connect. A new game is made only when the
  // server says the old one is gone; network trouble just retries, so a blip on the host's
  // connection never throws away the class's game.
  useEffect(() => {
    if (!connected) return undefined;
    const saved = store.get(KEY);
    if (!saved || !saved.code) {
      if (phaseRef.current === 'init') create(); // not after the host closed a game on purpose
      return undefined;
    }
    setPhase((p) => (p === 'ready' ? p : 'resuming'));
    let alive = true;
    let retry = null;
    const attach = async () => {
      const res = await call('host:resume', saved);
      if (!alive || res.ok) return;
      if (res.error !== 'voyage_not_found') { retry = setTimeout(attach, 2000); return; }
      store.set(KEY, null);
      setState(null);
      create({ lost: true });
    };
    attach();
    return () => { alive = false; clearTimeout(retry); };
  }, [connected, create]);

  if (phase === 'ready' && state) {
    return state.status === 'SAILING'
      ? <Fleet state={state} />
      : <HostLobby state={state} />;
  }

  if (phase === 'failed') {
    return (
      <div className="app mood mood-morning paper-grain">
        <main className="home">
          <div className="home-inner card center">
            <h2 style={{ marginBottom: '0.6rem' }}>Nepavyko sukurti žaidimo</h2>
            <p>{error}</p>
            <button className="btn primary" onClick={() => create()} disabled={!connected}>Bandyti dar kartą</button>
            <p className="small"><a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>← Į pradžią</a></p>
          </div>
        </main>
      </div>
    );
  }

  return <div className="app mood mood-morning paper-grain"><Loader text={!connected ? 'Jungiamasi prie serverio…' : phase === 'creating' ? 'Kuriamas žaidimas…' : 'Jungiamasi prie laivyno…'} /></div>;
}

/** Host operations helper (shows errors as toasts). */
export function useHostOp() {
  const toast = useToast();
  return useCallback(async (op, args) => {
    const res = await call('host:op', { op, args });
    if (!res.ok) toast(errorText(res.error) + (res.ships ? ` (${res.ships.join(', ')})` : ''), { kind: 'error' });
    return res;
  }, [toast]);
}

export { socket };
