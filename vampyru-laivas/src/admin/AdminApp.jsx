import React, { useEffect, useState } from 'react';
import { ShipMark } from '../ui.jsx';
import { adminError, login, setSession, useSession } from './api.js';
import Overview from './Overview.jsx';
import Games from './Games.jsx';
import GameView from './GameView.jsx';
import { Link } from './Link.jsx';
import './admin.css';

// Routes:  /admin                    overview: visits and games per day
//          /admin/zaidimai           all saved games (newest first)
//          /admin/zaidimai/<day>     games of one day
//          /admin/zaidimas/<id>      one game, step by step

export default function AdminApp({ path }) {
  const session = useSession();
  useEffect(() => { document.title = 'Administravimas · Vampyrų laivas'; }, []);
  if (!session) return <Login />;

  const parts = path.replace(/\/+$/, '').split('/').slice(2); // after /admin
  let page;
  let tab = 'overview';
  if (parts[0] === 'zaidimas' && parts[1]) { page = <GameView id={parts[1]} />; tab = 'games'; }
  else if (parts[0] === 'zaidimai') { page = <Games day={parts[1] || null} />; tab = 'games'; }
  else page = <Overview />;

  return (
    <div className="adm">
      <header className="adm-top">
        <div className="adm-top-in">
          <Link to="/admin" className="adm-brand"><ShipMark /> <span>Vampyrų laivas</span></Link>
          <nav className="adm-nav">
            <Link to="/admin" className={tab === 'overview' ? 'adm-on' : ''}>Apžvalga</Link>
            <Link to="/admin/zaidimai" className={tab === 'games' ? 'adm-on' : ''}>Žaidimai</Link>
          </nav>
          <div className="adm-who">
            <span className="adm-email" title={session.email}>{session.email}</span>
            <button type="button" className="adm-btn adm-ghost" onClick={() => setSession(null)}>Atsijungti</button>
          </div>
        </div>
      </header>
      <main className="adm-main">{page}</main>
    </div>
  );
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await login(email, password);
    setBusy(false);
    if (!res.ok) setError(adminError(res.error));
  };

  return (
    <div className="adm adm-login">
      <form className="adm-card adm-login-card" onSubmit={submit}>
        <div className="adm-brand"><ShipMark /> <span>Vampyrų laivas</span></div>
        <h1>Administravimas</h1>
        <p className="adm-muted">Prisijunk su protus.lt administratoriaus paskyra.</p>
        <label className="adm-field">
          <span>El. paštas</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label className="adm-field">
          <span>Slaptažodis</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p className="adm-error" role="alert">{error}</p>}
        <button className="adm-btn adm-primary" disabled={busy}>{busy ? 'Jungiamasi…' : 'Prisijungti'}</button>
      </form>
    </div>
  );
}
