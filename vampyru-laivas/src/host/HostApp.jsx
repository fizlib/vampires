import React, { useCallback, useEffect, useRef, useState } from 'react';
import { call, noteServerTime, socket, store, useConnected, useSocketEvent } from '../net.js';
import { Brand, Loader, useToast } from '../ui.jsx';
import { errorText } from '../lt.js';
import { navigate } from '../router.js';
import HostLobby from './HostLobby.jsx';
import Fleet from './Fleet.jsx';
import ShipScene from '../scene/ShipScene.jsx';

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

  useSocketEvent('host:closed', useCallback(() => {
    store.set(KEY, null);
    setState(null);
    setPhase('closed');
  }, []));

  // No game to resume: make one straight away, so "Sukurti žaidimą" is a single click.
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

  // (Re)attach to the saved voyage on every (re)connect.
  useEffect(() => {
    if (!connected) return;
    const saved = store.get(KEY);
    if (!saved || !saved.code) {
      if (phaseRef.current === 'init') create(); // not after the host closed a game on purpose
      return;
    }
    setPhase((p) => (p === 'ready' ? p : 'resuming'));
    call('host:resume', saved).then((res) => {
      if (!res.ok) {
        store.set(KEY, null);
        setState(null);
        create({ lost: true });
      }
    });
  }, [connected, create]);

  if (phase === 'ready' && state) {
    return state.status === 'SAILING'
      ? <Fleet state={state} />
      : <HostLobby state={state} />;
  }

  if (phase === 'closed' || phase === 'failed') {
    return (
      <div className="app mood mood-morning paper-grain">
        <header className="topbar"><Brand /></header>
        <main className="home">
          <div className="home-inner" style={{ width: 'min(620px, 100%)' }}>
            <div className="home-title">
              <h1>Vedėjo tiltelis</h1>
              <p className="sub">Sukurk žaidimą, parodyk kodą klasei ir paskirstyk mokinius į laivus.</p>
            </div>
            <div className="home-scene"><ShipScene phase="LOBBY" crew={[]} seed={1} labels={false} /></div>
            {phase === 'failed' && <div className="banner outline">Nepavyko sukurti žaidimo: {error}</div>}
            <button className="btn primary big" onClick={() => create()} disabled={!connected}>
              {phase === 'failed' ? 'Bandyti dar kartą' : 'Sukurti naują žaidimą'}
            </button>
            <p className="home-foot small muted">
              Žaidėjas? <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Prisijungti prie žaidimo →</a>
            </p>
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
