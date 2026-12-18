import React, { useEffect, useState } from 'react';
import ShipScene from './scene/ShipScene.jsx';
import { navigate } from './router.js';
import { call, store, useConnected } from './net.js';

export default function Home() {
  const connected = useConnected();
  // The saved seat is shown only after the server says the game is still on.
  const [saved, setSaved] = useState(null);

  useEffect(() => {
    const seat = store.get('laivas.player');
    if (!connected || !seat || !seat.code) return undefined;
    let alive = true;
    call('player:check', { code: seat.code, playerId: seat.playerId, token: seat.token }).then((res) => {
      if (!alive) return;
      if (res.ok) { setSaved(seat); return; }
      // Game is over or the seat is gone: forget it. Keep it on network trouble.
      if (res.error === 'voyage_not_found' || res.error === 'player_not_found') store.set('laivas.player', null);
      setSaved(null);
    });
    return () => { alive = false; };
  }, [connected]);
  const [code, setCode] = useState('');
  const clean = code.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4);

  const submit = (e) => {
    e.preventDefault();
    if (clean.length === 4) navigate(`/${clean}`);
  };

  return (
    <div className="app mood mood-morning paper-grain">
      <main className="home">
        <div className="home-inner">
          <div className="home-title">
            <h1>Vampyrų laivas</h1>
          </div>
          <div className="home-scene">
            <ShipScene phase="LOBBY" crew={[]} seed={3} labels={false} compact />
          </div>
          <form className="card" onSubmit={submit}>
            <label className="field">
              <span>Žaidimo kodas</span>
              <input
                className="input code"
                value={clean}
                onChange={(e) => setCode(e.target.value)}
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="KODAS"
                aria-label="Žaidimo kodas (4 raidės)"
                maxLength={4}
                autoFocus
              />
            </label>
            <button className="btn primary big block" disabled={clean.length !== 4}>Prisijungti</button>
            {saved && saved.code && (
              <button type="button" className="btn ghost" onClick={() => navigate(`/${saved.code}`)}>
                Grįžti į žaidimą {saved.code} ({saved.name})
              </button>
            )}
          </form>
          <p className="home-foot small muted">
            Mokytojas ar vedėjas? <a href="/vedejas" onClick={(e) => { e.preventDefault(); navigate('/vedejas'); }}>Sukurti žaidimą →</a>
          </p>
        </div>
      </main>
    </div>
  );
}
