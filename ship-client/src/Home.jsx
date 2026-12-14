import React, { useState } from 'react';
import ShipScene from './scene/ShipScene.jsx';
import { navigate } from './router.js';
import { store } from './net.js';

export default function Home() {
  const saved = store.get('laivas.player');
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
            <p className="sub">Kažkas iš įgulos – ne tas, kuo dedasi.</p>
          </div>
          <div className="home-scene">
            <ShipScene phase="LOBBY" crew={[]} shipName="" seed={3} labels={false} compact />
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
            <button className="btn primary big block" disabled={clean.length !== 4}>Lipti į laivą</button>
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
