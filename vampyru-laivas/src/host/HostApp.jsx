import React, { useCallback, useEffect, useState } from 'react';
import { call, noteServerTime, socket, store, useConnected, useSocketEvent } from '../net.js';
import { Brand, Loader, useToast } from '../ui.jsx';
import { errorText } from '../lt.js';
import { navigate } from '../router.js';
import HostLobby from './HostLobby.jsx';
import Fleet from './Fleet.jsx';
import ShipScene from '../scene/ShipScene.jsx';

const KEY = 'laivas.host';

// ?dev=1 once turns on developer tools (test sailors) for this browser.
function useDevMode() {
  const [dev] = useState(() => {
    const q = new URLSearchParams(window.location.search).get('dev');
    if (q === '1') store.set('laivas.dev', true);
    if (q === '0') store.set('laivas.dev', null);
    return !!store.get('laivas.dev');
  });
  return dev;
}

export default function HostApp() {
  const connected = useConnected();
  const toast = useToast();
  const dev = useDevMode();
  const [state, setState] = useState(null);
  const [phase, setPhase] = useState('init'); // init | resuming | none | lost | ready
  const [creating, setCreating] = useState(false);

  useSocketEvent('host:state', useCallback((st) => {
    noteServerTime(st.serverNow);
    setState(st);
    setPhase('ready');
  }, []));

  useSocketEvent('host:closed', useCallback(() => {
    store.set(KEY, null);
    setState(null);
    setPhase('none');
  }, []));

  // (Re)attach to the saved voyage on every (re)connect.
  useEffect(() => {
    if (!connected) return;
    const saved = store.get(KEY);
    if (!saved || !saved.code) { setPhase((p) => (p === 'ready' ? p : 'none')); return; }
    setPhase((p) => (p === 'ready' ? p : 'resuming'));
    call('host:resume', saved).then((res) => {
      if (!res.ok) {
        store.set(KEY, null);
        setState(null);
        setPhase('lost');
      }
    });
  }, [connected]);

  const create = async () => {
    setCreating(true);
    const res = await call('host:create');
    setCreating(false);
    if (!res.ok) { toast(errorText(res.error), { kind: 'error' }); return; }
    store.set(KEY, { code: res.code, hostToken: res.hostToken });
  };

  if (phase === 'ready' && state) {
    return state.status === 'SAILING'
      ? <Fleet state={state} dev={dev} />
      : <HostLobby state={state} dev={dev} />;
  }

  if (phase === 'none' || phase === 'lost') {
    return (
      <div className="app mood mood-morning paper-grain">
        <header className="topbar"><Brand /></header>
        <main className="home">
          <div className="home-inner" style={{ width: 'min(620px, 100%)' }}>
            <div className="home-title">
              <h1>Vedėjo tiltelis</h1>
              <p className="sub">Sukurk žaidimą, parodyk kodą klasei ir paskirstyk mokinius į laivus.</p>
            </div>
            <div className="home-scene"><ShipScene phase="LOBBY" crew={[]} shipName="" seed={1} labels={false} /></div>
            {phase === 'lost' && <div className="banner outline">Ankstesnis žaidimas nebeegzistuoja (serveris galėjo būti perkrautas).</div>}
            <button className="btn primary big" onClick={create} disabled={creating || !connected}>
              {creating ? 'Kuriama…' : 'Sukurti naują žaidimą'}
            </button>
            <p className="home-foot small muted">
              Žaidėjas? <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Prisijungti prie žaidimo →</a>
            </p>
          </div>
        </main>
      </div>
    );
  }

  return <div className="app mood mood-morning paper-grain"><Loader text={connected ? 'Jungiamasi prie laivyno…' : 'Jungiamasi prie serverio…'} /></div>;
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
