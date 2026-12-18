import React, { useMemo, useState } from 'react';
import { useApi, crewLine, dayName, duration, resultOf, timeOf, TZ } from './api.js';
import { Link } from './Link.jsx';
import { Failed } from './Overview.jsx';
import { ROLE, ROLE_INFO, TEAM, dayLabel, logText, noteText } from '../lt.js';

// One saved game, night by night: what everyone chose, how they voted, the chats and
// the private messages each player got.

const ACT = {
  INVESTIGATE: 'tikrina',
  LOOKOUT: 'stebi',
  HEAL: 'saugo',
  BITE: 'nori įkąsti',
  FRAME: 'klastoja įkalčius',
  JAIL: 'uždaro į kalėjimą',
};

const FATE = {
  overboard: (r) => `Išmetė balsavimu, ${r}-oji diena`,
  executed: (r) => `Išmetė kalėjimo prižiūrėtojas, ${r}-oji naktis`,
  guilt: (r) => `Paliko laivą dėl kaltės, ${r}-oji diena`,
  host: () => 'Pašalino vedėjas',
};

const FILTERS = [
  ['actions', 'Naktiniai veiksmai'],
  ['votes', 'Balsai'],
  ['chat', 'Pokalbiai'],
  ['notes', 'Asmeninės žinutės'],
  ['host', 'Vedėjas'],
];
const KIND = { night: 'actions', votes: 'votes', chat: 'chat', jailChat: 'chat', note: 'notes', host: 'host' };

const roleName = (r) => ROLE[r] || r || '—';
const clockOf = (ms) => new Intl.DateTimeFormat('lt-LT', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(ms));

export default function GameView({ id }) {
  const { data, error, loading, reload } = useApi(`/games/${encodeURIComponent(id)}`);
  const [show, setShow] = useState({ actions: true, votes: true, chat: true, notes: true, host: true });
  const game = data && data.game;
  const sections = useMemo(() => (game ? buildSections(game.events || []) : []), [game]);

  if (error) {
    return (
      <div className="adm-stack">
        <Back />
        <Failed error={error} onRetry={reload} />
      </div>
    );
  }
  if (!game) return <p className="adm-muted">Kraunama…</p>;

  const result = resultOf(game);
  const crew = game.crew || [];
  const humans = crew.filter((c) => !c.isBot).length;
  const s = game.settings || {};

  return (
    <div className={`adm-stack ${loading ? 'adm-loading' : ''}`}>
      <Back />
      <div className="adm-head adm-game-head">
        <div>
          <h1>{game.voyage} · {game.ship}</h1>
          <p className="adm-muted">
            {dayName(game.day)} · {timeOf(game.startedAt)}{game.endedAt ? `–${timeOf(game.endedAt)}` : ''}
            {game.endedAt ? ` · ${duration(game.startedAt, game.endedAt)}` : ''}
            {` · ${crewLine(humans, crew.length - humans, game.round)}`}
          </p>
        </div>
        <div className="adm-head-side">
          <span className={`adm-badge adm-badge-lg adm-t-${result.tone}`}>{result.text}</span>
          {game.status === 'playing' && <button type="button" className="adm-btn adm-ghost" onClick={reload}>Atnaujinti</button>}
          <button type="button" className="adm-btn adm-ghost" onClick={() => download(game)}>Atsisiųsti JSON</button>
        </div>
      </div>

      <section className="adm-card">
        <div className="adm-card-head">
          <h2>Įgula</h2>
          <p className="adm-muted adm-small">
            Naktis {s.nightTime} s · diskusija {s.discussTime} s · balsavimas {s.voteTime} s
            {s.revealRoles === false ? ' · vaidmenys neatskleidžiami' : ''}
          </p>
        </div>
        <CrewTable crew={crew} winner={game.winner} />
      </section>

      <section className="adm-card">
        <div className="adm-card-head">
          <h2>Eiga</h2>
          <div className="adm-checks" role="group" aria-label="Ką rodyti">
            {FILTERS.map(([key, label]) => (
              <label key={key} className={show[key] ? 'adm-on' : ''}>
                <input type="checkbox" checked={show[key]} onChange={(e) => setShow((x) => ({ ...x, [key]: e.target.checked }))} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <div className="adm-timeline">
          {sections.map((sec) => {
            const items = sec.items.filter((e) => !KIND[e.type] || show[KIND[e.type]]);
            if (!items.length && sec.key === 'start') return null;
            return (
              <div key={sec.key} className={`adm-sec ${sec.phase === 'NIGHT' ? 'adm-sec-night' : ''}`}>
                <h3>
                  <span>{sec.title}</span>
                  {sec.t && <span className="adm-muted adm-small">{timeOf(sec.t)}</span>}
                </h3>
                {items.length ? items.map((e, i) => <Event key={i} e={e} />) : <p className="adm-muted adm-small">Nieko neįvyko.</p>}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Back() {
  return <Link to="/admin/zaidimai" className="adm-back">← Visi žaidimai</Link>;
}

function CrewTable({ crew, winner }) {
  const won = (c) => {
    const team = ROLE_INFO[c.role]?.team;
    if (winner === 'GOOD') return team === 'good';
    if (winner === 'EVIL') return team === 'evil';
    if (winner === 'JESTER') return c.role === 'Jester' && !c.alive && c.deathCause === 'overboard';
    return false;
  };
  return (
    <div className="adm-table-wrap">
      <table className="adm-table">
        <thead>
          <tr><th>Vardas</th><th>Vaidmuo</th><th>Komanda</th><th>Likimas</th></tr>
        </thead>
        <tbody>
          {crew.map((c) => {
            const team = ROLE_INFO[c.role]?.team;
            return (
              <tr key={c.id}>
                <td>
                  <b>{c.name}</b>
                  {c.isBot && <span className="adm-tag">botas</span>}
                </td>
                <td>
                  {roleName(c.startRole)}
                  {c.startRole !== c.role && <span className="adm-muted"> → {roleName(c.role)}{c.isTurned ? ' (įkando)' : ''}</span>}
                </td>
                <td>
                  {team ? TEAM[team].name : '—'}
                  {won(c) && <span className="adm-tag adm-tag-win">laimėjo</span>}
                </td>
                <td className={c.alive ? '' : 'adm-muted'}>{c.alive ? 'Išgyveno' : (FATE[c.deathCause] || (() => 'Žuvo'))(c.deathRound)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Split events into "Pradžia", then one section per night and per day. */
function buildSections(events) {
  const sections = [{ key: 'start', title: 'Pradžia', items: [] }];
  for (const e of events) {
    if (e.type === 'phase') {
      const isNight = e.phase === 'NIGHT';
      const key = e.phase === 'GAME_OVER' ? 'end' : `${isNight ? 'n' : 'd'}${e.round}`;
      const last = sections[sections.length - 1];
      if (last.key === key) continue; // discussion and vote of the same day stay together
      sections.push({
        key,
        title: e.phase === 'GAME_OVER' ? 'Pabaiga' : dayLabel(e.phase, e.round),
        phase: e.phase,
        t: e.t,
        items: [],
      });
      continue;
    }
    if (e.type === 'log' && e.key === 'night.start') continue;
    if (e.type === 'note' && e.key === 'role.assigned') continue;
    const items = sections[sections.length - 1].items;
    // The same private message to several players (e.g. to every vampire) is shown once.
    const prev = items[items.length - 1];
    if (e.type === 'note' && prev && prev.type === 'note' && prev.key === e.key && JSON.stringify(prev.params) === JSON.stringify(e.params)) {
      prev.names = [...prev.names, e.name];
      continue;
    }
    items.push(e.type === 'note' ? { ...e, names: [e.name] } : e);
  }
  return sections;
}

function Event({ e }) {
  const title = e.t ? clockOf(e.t) : undefined;
  switch (e.type) {
    case 'log':
      return <div className="adm-ev adm-ev-log" title={title}>{logText(e)}</div>;
    case 'note':
      return (
        <div className="adm-ev adm-ev-note" title={title}>
          <Eye />
          <span><b>{e.names.join(', ')}</b> <span className="adm-muted">mato:</span> {noteText(e)}</span>
        </div>
      );
    case 'night':
      return (
        <div className="adm-ev adm-ev-rows" title={title}>
          {e.actions.length ? e.actions.map((a, i) => (
            <div key={i} className="adm-row">
              <b>{a.name}</b> <span className="adm-muted">({roleName(a.role)})</span> {ACT[a.act] || a.act} → <b>{a.targetName}</b>
              {a.act === 'JAIL' && a.execute && <span className="adm-tag">nusprendė išmesti</span>}
            </div>
          )) : <span className="adm-muted">Naktį niekas nieko nepasirinko.</span>}
        </div>
      );
    case 'votes':
      return <Votes e={e} title={title} />;
    case 'chat':
      return (
        <div className="adm-ev adm-ev-chat" title={title}>
          <b>{e.name}</b> <span className="adm-tag">vampyrų pokalbis</span> <span className="adm-quote">{e.text}</span>
        </div>
      );
    case 'jailChat':
      return (
        <div className="adm-ev adm-ev-chat" title={title}>
          <b>{e.name}</b> <span className="adm-tag">{e.from === 'jailor' ? 'prižiūrėtojas' : 'kalinys'}</span> <span className="adm-quote">{e.text}</span>
        </div>
      );
    case 'host':
      return <div className="adm-ev adm-ev-host" title={title}><span className="adm-tag">vedėjas</span> {hostText(e)}</div>;
    default:
      return null;
  }
}

function Votes({ e, title }) {
  const tally = {};
  for (const v of e.votes) tally[v.targetName] = (tally[v.targetName] || 0) + 1;
  const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  return (
    <div className="adm-ev adm-ev-rows" title={title}>
      <div className="adm-muted adm-small">Balsavo {e.votes.length} iš {e.living}{sorted.length ? ` · ${sorted.map(([nm, k]) => `${nm}: ${k}`).join(', ')}` : ''}</div>
      {e.votes.map((v, i) => (
        <div key={i} className="adm-row">{v.name} → <b>{v.targetName}</b></div>
      ))}
    </div>
  );
}

function hostText(e) {
  switch (e.action) {
    case 'pause': return 'sustabdė laiką';
    case 'resume': return 'paleido laiką';
    case 'addTime': return e.seconds >= 0 ? `pridėjo ${e.seconds} s` : `atėmė ${-e.seconds} s`;
    case 'skip': return 'praleido etapą';
    case 'end': return 'užbaigė žaidimą';
    case 'kill': return `pašalino: ${e.targetName}`;
    case 'revive': return `sugrąžino: ${e.targetName}`;
    case 'role': return `pakeitė vaidmenį: ${e.targetName}, ${roleName(e.from)} → ${roleName(e.role)}`;
    default: return e.action;
  }
}

/** Drawn eye: only this player saw the line. */
function Eye() {
  return (
    <svg className="adm-eye" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Asmeninė žinutė">
      <path d="M2 12c2.5-4.5 5.8-6.5 10-6.5S19.5 7.5 22 12c-2.5 4.5-5.8 6.5-10 6.5S4.5 16.5 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function download(game) {
  const blob = new Blob([JSON.stringify(game, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${game.id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
