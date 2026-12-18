import React, { useEffect, useState } from 'react';
import { api, crewLine, dayName, duration, resultOf, timeOf } from './api.js';
import { Link } from './Link.jsx';
import { Failed } from './Overview.jsx';
import { navigate } from '../router.js';
import { plural } from '../lt.js';

const PAGE = 60;

export default function Games({ day }) {
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [games, setGames] = useState(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0);

  // Search after a short pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  const url = (before) => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (day) p.set('day', day);
    if (q) p.set('q', q);
    if (before) p.set('before', String(before));
    return `/games?${p}`;
  };

  useEffect(() => {
    let live = true;
    setBusy(true);
    api(url()).then((res) => {
      if (!live) return;
      setBusy(false);
      if (!res.ok) { setError(res.error); return; }
      setError(null);
      setGames(res.games);
      setMore(res.more);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, q, n]);

  const loadMore = async () => {
    setBusy(true);
    const res = await api(url(games[games.length - 1].startedAt));
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setGames((g) => [...g, ...res.games]);
    setMore(res.more);
  };

  // Group by day, newest first.
  const groups = [];
  for (const g of games || []) {
    const last = groups[groups.length - 1];
    if (last && last.day === g.day) last.items.push(g);
    else groups.push({ day: g.day, items: [g] });
  }

  return (
    <div className="adm-stack">
      <div className="adm-head">
        <h1>Žaidimai</h1>
        <input
          type="search"
          className="adm-search"
          placeholder="Ieškoti: vardas ar kodas"
          aria-label="Ieškoti pagal žaidėjo vardą ar žaidimo kodą"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {day && (
        <div className="adm-filter">
          <span>{dayName(day)}</span>
          <button type="button" className="adm-btn adm-ghost adm-btn-sm" onClick={() => navigate('/admin/zaidimai')}>Rodyti visas dienas</button>
        </div>
      )}

      {error && <Failed error={error} onRetry={() => setN((x) => x + 1)} />}
      {!error && !games && <p className="adm-muted">Kraunama…</p>}
      {games && !games.length && (
        <div className="adm-card adm-empty">
          {q ? 'Nieko nerasta.' : 'Žaidimų dar nėra. Kai kas nors sužais, jie atsiras čia.'}
        </div>
      )}

      {groups.map((grp) => (
        <section key={grp.day} className="adm-card adm-day">
          <h2 className="adm-day-title">
            {dayName(grp.day)}
            <span className="adm-muted adm-small">{grp.items.length} {plural(grp.items.length, 'žaidimas', 'žaidimai', 'žaidimų')}</span>
          </h2>
          <ul className="adm-games">
            {grp.items.map((g) => <GameRow key={g.id} g={g} />)}
          </ul>
        </section>
      ))}

      {more && (
        <button type="button" className="adm-btn adm-more" onClick={loadMore} disabled={busy}>
          {busy ? 'Kraunama…' : 'Rodyti daugiau'}
        </button>
      )}
    </div>
  );
}

function GameRow({ g }) {
  const result = resultOf(g);
  const humans = g.crew - g.bots;
  return (
    <li>
      <Link to={`/admin/zaidimas/${g.id}`} className="adm-game">
        <span className="adm-game-time">{timeOf(g.startedAt)}</span>
        <span className="adm-game-name">
          <b>{g.voyage}</b> · {g.ship}
          <span className="adm-game-names">{(g.names || []).join(', ')}</span>
        </span>
        <span className="adm-game-meta">
          {crewLine(humans, g.bots, g.rounds)}
          {g.endedAt ? ` · ${duration(g.startedAt, g.endedAt)}` : ''}
        </span>
        <span className={`adm-badge adm-t-${result.tone}`}>{result.text}</span>
      </Link>
    </li>
  );
}
