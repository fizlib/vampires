import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, noteServerTime, store, useConnected, useSocketEvent } from '../net.js';
import { Brand, Loader, useToast } from '../ui.jsx';
import { errorText, sailors } from '../lt.js';
import { navigate } from '../router.js';
import ShipScene from '../scene/ShipScene.jsx';
import PlayerGame from './PlayerGame.jsx';

const KEY = 'laivas.player';

export default function PlayerApp({ code: urlCode }) {
  const connected = useConnected();
  const toast = useToast();
  const code = urlCode;
  const [identity, setIdentity] = useState(() => {
    const s = store.get(KEY);
    return s && s.code === code ? s : null;
  });
  const [state, setState] = useState(null);
  const [status, setStatus] = useState('init'); // init | form | missing | removed | ready
  const [removedReason, setRemovedReason] = useState(null);

  useSocketEvent('player:state', useCallback((st) => {
    noteServerTime(st.serverNow);
    setState(st);
    setStatus('ready');
  }, []));

  useSocketEvent('player:removed', useCallback(({ reason }) => {
    store.set(KEY, null);
    setIdentity(null);
    setState(null);
    setRemovedReason(reason);
    setStatus('removed');
  }, []));

  // Attach on every (re)connect: resume if we have an identity, otherwise check the code.
  useEffect(() => {
    if (!connected || !code) return;
    let alive = true;
    (async () => {
      if (identity) {
        const res = await call('player:resume', { code, playerId: identity.playerId, token: identity.token });
        if (!alive) return;
        if (res.ok) return;
        store.set(KEY, null);
        setIdentity(null);
        if (res.error === 'voyage_not_found') { setStatus('missing'); return; }
      }
      const peek = await call('player:peek', { code });
      if (!alive) return;
      setStatus(peek.ok ? 'form' : 'missing');
    })();
    return () => { alive = false; };
  }, [connected, code, identity]);

  const join = async (name) => {
    const res = await call('player:join', { code, name });
    if (!res.ok) { toast(errorText(res.error), { kind: 'error' }); return false; }
    const id = { code: res.code, playerId: res.playerId, token: res.token, name };
    store.set(KEY, id);
    store.set('laivas.name', name);
    setIdentity(id);
    return true;
  };

  const leave = async () => {
    await call('player:leave');
    store.set(KEY, null);
    navigate('/');
  };

  if (status === 'ready' && state) {
    if (state.game) return <PlayerGame state={state} />;
    return <Waiting state={state} onLeave={leave} />;
  }

  if (status === 'form') return <JoinForm code={code} onJoin={join} />;

  if (status === 'missing' || status === 'removed') {
    const text = status === 'missing'
      ? `Žaidimo su kodu ${code} nėra. Patikrink kodą ekrane.`
      : removedReason === 'kicked' ? 'Vedėjas pašalino tave iš žaidimo.'
      : removedReason === 'closed' ? 'Vedėjas uždarė žaidimą. Ačiū, kad plaukei!'
      : 'Palikai žaidimą.';
    return (
      <div className="app mood mood-morning paper-grain">
        <main className="home">
          <div className="home-inner card center">
            <h2 style={{ marginBottom: '0.6rem' }}>Laivas išplaukė be tavęs</h2>
            <p>{text}</p>
            <button className="btn primary" onClick={() => navigate('/')}>Į pradžią</button>
          </div>
        </main>
      </div>
    );
  }

  return <div className="app mood mood-morning paper-grain"><Loader text={connected ? 'Ieškomas laivas…' : 'Jungiamasi prie serverio…'} /></div>;
}

function JoinForm({ code, onJoin }) {
  const [name, setName] = useState(() => store.get('laivas.name') || '');
  const [busy, setBusy] = useState(false);
  const clean = name.trim();
  return (
    <div className="app mood mood-morning paper-grain">
      <main className="home">
        <div className="home-inner">
          <div className="home-title">
            <h1>Vampyrų laivas</h1>
            <p className="sub">Žaidimas <strong className="caps">{code}</strong></p>
          </div>
          <form
            className="card"
            onSubmit={async (e) => { e.preventDefault(); if (clean.length < 2) return; setBusy(true); await onJoin(clean); setBusy(false); }}
          >
            <label className="field">
              <span>Tavo vardas</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoFocus autoComplete="nickname" placeholder="pvz. Ona" />
            </label>
            <button className="btn primary big block" disabled={clean.length < 2 || busy}>{busy ? 'Lipama…' : 'Lipti į laivą'}</button>
          </form>
          <p className="home-foot small muted"><a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>← Kitas kodas</a></p>
        </div>
      </main>
    </div>
  );
}

function Waiting({ state, onLeave }) {
  const { me, ships, status } = state;
  const myShip = ships.find((s) => s.id === me.shipId);
  const crew = useMemo(
    () => (myShip ? myShip.crew.map((c) => ({ id: c.id, name: c.name, alive: true, highlight: c.id === me.id })) : []),
    [myShip, me.id],
  );
  const prevShip = useRef(me.shipId);
  const toast = useToast();
  useEffect(() => {
    if (prevShip.current && me.shipId && prevShip.current !== me.shipId && myShip) toast(`Vedėjas perkėlė tave į laivą „${myShip.name}“.`);
    prevShip.current = me.shipId;
  }, [me.shipId, myShip, toast]);

  return (
    <div className="app mood mood-morning paper-grain">
      <header className="topbar"><Brand /><div className="spacer" /><span className="caps">{state.code}</span></header>
      <main className="player">
        <div className="player-body">
          {myShip ? (
            <>
              <div className="wait-card">
                <span className="muted">Sveikas, <strong>{me.name}</strong>! Tavo laivas:</span>
                <h1>{myShip.name}</h1>
              </div>
              <div className="player-scene">
                <ShipScene phase="LOBBY" crew={crew} shipName={myShip.name} seed={myShip.seed} labels compact />
              </div>
              <p className="center muted">
                {status === 'SAILING'
                  ? 'Žaidimas jau vyksta. Prisijungsi kitame plaukime.'
                  : `Įgulą sudaro ${sailors(myShip.crew.length)}. Laukiama, kol vedėjas pakels inkarą…`}
              </p>
            </>
          ) : (
            <div className="card wait-card">
              <h2>Laukiama prieplaukoje</h2>
              <p className="muted">
                {status === 'SAILING' ? 'Laivai jau jūroje. Prisijungsi, kai prasidės kitas plaukimas.' : 'Vedėjas netrukus paskirs tau laivą.'}
              </p>
            </div>
          )}

          {ships.length > 1 && (
            <section>
              <div className="ornament small">Kiti laivai</div>
              <div className="other-ships" style={{ marginTop: '0.6rem' }}>
                {ships.filter((s) => s.id !== me.shipId).map((s) => (
                  <div className="os" key={s.id}><b>{s.name}</b> · {s.crew.map((c) => c.name).join(', ') || <span className="muted">tuščias</span>}</div>
                ))}
              </div>
            </section>
          )}
          {status === 'LOBBY' && (
            <div className="center"><button className="btn ghost small" onClick={onLeave}>Palikti žaidimą</button></div>
          )}
        </div>
      </main>
    </div>
  );
}
