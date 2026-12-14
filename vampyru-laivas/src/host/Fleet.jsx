import React, { useMemo, useState } from 'react';
import { Brand, Confirm, Timer } from '../ui.jsx';
import { logText, PHASE, PHASE_HINT, ROLE, ROLE_ORDER, WINNER, dayLabel } from '../lt.js';
import LogList from '../LogList.jsx';
import { moodFor } from '../theme.js';
import ShipScene from '../scene/ShipScene.jsx';
import RoleEmblem from '../roles/RoleEmblem.jsx';
import JoinCode from './JoinCode.jsx';
import { useHostOp } from './HostApp.jsx';

const sceneCrew = (game) => game.crew.map((c) => ({ id: c.id, name: c.name, alive: c.alive, votes: game.phase === 'DAY_VOTE' ? c.votes : 0 }));

export default function Fleet({ state }) {
  const op = useHostOp();
  const [focusId, setFocusId] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const games = state.games;
  const allOver = games.every((g) => g.phase === 'GAME_OVER');
  const anyRunning = games.some((g) => g.phase !== 'GAME_OVER' && !g.paused);
  const anyPaused = games.some((g) => g.paused);
  const focus = games.find((g) => g.id === focusId);
  // With one ship the whole console follows that ship's time of day.
  const mood = games.length === 1 ? moodFor(games[0].phase, games[0].winner) : 'morning';
  const ship = (shipId, action, extra = {}) => op('ship', { shipId, action, ...extra });

  return (
    <div className={`app mood mood-${focus ? moodFor(focus.phase, focus.winner) : mood} paper-grain`}>
      <header className="topbar">
        <Brand />
        {focus && <button className="btn small" onClick={() => setFocusId(null)}>← Visas laivynas</button>}
        <div className="spacer" />
        <JoinCode code={state.code} compact />
        {!allOver && (
          anyRunning
            ? <button className="btn" onClick={() => ship('*', 'pause')}>❚❚ Pauzė visiems</button>
            : anyPaused && <button className="btn" onClick={() => ship('*', 'resume')}>▶ Tęsti visiems</button>
        )}
        {!allOver && <button className="btn danger" onClick={() => setConfirm('endAll')}>Baigti visus</button>}
        <button className={`btn ${allOver ? 'primary' : ''}`} onClick={() => (allOver ? op('harbour') : setConfirm('harbour'))}>
          ⚓ Į uostą
        </button>
      </header>

      {focus ? (
        <FocusView game={focus} ship={ship} />
      ) : (
        <main className={`fleet n${games.length}`}>
          {games.map((g) => <ShipPanel key={g.id} game={g} ship={ship} onFocus={() => setFocusId(g.id)} big={games.length === 1} />)}
        </main>
      )}

      {confirm === 'endAll' && (
        <Confirm title="Baigti visus žaidimus?" text="Visuose laivuose bus atskleisti vaidmenys." okText="Baigti" onOk={() => ship('*', 'end')} onClose={() => setConfirm(null)} />
      )}
      {confirm === 'harbour' && (
        <Confirm title="Grįžti į uostą?" text="Vykstantys žaidimai bus nutraukti. Žaidėjai liks savo laivuose ir galėsite pradėti iš naujo." okText="Grįžti" onOk={() => op('harbour')} onClose={() => setConfirm(null)} />
      )}
    </div>
  );
}

function PhaseLine({ game }) {
  if (game.phase === 'GAME_OVER') {
    return <span className="winner-line">{(WINNER[game.winner] || WINNER.HOST).title}</span>;
  }
  return (
    <span className="phase-line">
      <span className="phase-name">{PHASE[game.phase]}</span>
      <span className="small muted">{dayLabel(game.phase, game.round)}</span>
    </span>
  );
}

function ShipControls({ game, ship, onFocus }) {
  if (game.phase === 'GAME_OVER') return onFocus ? <div className="controls"><button className="btn small" onClick={onFocus}>Vaidmenys ir žurnalas</button></div> : null;
  return (
    <div className="controls">
      {game.paused
        ? <button className="btn small" onClick={() => ship(game.id, 'resume')} title="Tęsti">▶</button>
        : <button className="btn small" onClick={() => ship(game.id, 'pause')} title="Pristabdyti">❚❚</button>}
      <button className="btn small" onClick={() => ship(game.id, 'addTime', { seconds: 30 })} title="Pridėti 30 s">+30 s</button>
      <button className="btn small" onClick={() => ship(game.id, 'skip')} title="Pereiti į kitą fazę">Toliau ⏭</button>
      {onFocus && <button className="btn small" onClick={onFocus} title="Išsamiau">☰</button>}
    </div>
  );
}

function progress(game) {
  const alive = game.crew.filter((c) => c.alive).length;
  if (game.phase === 'DAY_VOTE') return `Balsavo ${game.votedCount} iš ${alive}`;
  return `Gyvi ${alive} iš ${game.crew.length}`;
}

function VoteTally({ game }) {
  const rows = game.crew.filter((c) => c.alive && c.votes > 0).sort((a, b) => b.votes - a.votes);
  const alive = game.crew.filter((c) => c.alive).length;
  const need = Math.ceil(alive / 2);
  if (!rows.length) return <p className="muted">Balsų dar nėra. Reikia {need}.</p>;
  return (
    <div className="tally">
      {rows.map((c) => (
        <div key={c.id} className={`tally-row ${c.votes >= need ? 'enough' : ''}`}>
          <span className="tally-name">{c.name}</span>
          <span className="tally-bar"><span style={{ width: `${Math.min(100, (c.votes / need) * 100)}%` }} /></span>
          <span className="tally-n">{c.votes}/{need}</span>
        </div>
      ))}
    </div>
  );
}

function ShipPanel({ game, ship, onFocus, big }) {
  const crew = useMemo(() => sceneCrew(game), [game]);
  const latest = game.logs.filter((l) => l.key !== 'night.start' && !l.key.startsWith('win.')).slice(big ? -6 : -4).reverse();
  return (
    <section className={`card ship-panel mood mood-${moodFor(game.phase, game.winner)}`}>
      <div className="panel-head">
        <h2>{game.name}</h2>
        <PhaseLine game={game} />
        <Timer timing={game} />
      </div>
      <div className="scene-wrap">
        <ShipScene phase={game.phase} winner={game.winner === 'HOST' ? null : game.winner} crew={crew} shipName={game.name} seed={game.seed} labels compact={!big} />
      </div>
      <div className="panel-foot">
        <div className="latest">
          {game.phase !== 'GAME_OVER' && <p className="phase-hint">{PHASE_HINT[game.phase]} <span className="muted">{progress(game)}.</span></p>}
          {game.phase === 'GAME_OVER' && <p className="phase-hint">{(WINNER[game.winner] || WINNER.HOST).text}</p>}
          {game.phase === 'DAY_VOTE' && <VoteTally game={game} />}
          <ul>{latest.map((l) => <li key={l.id}>{logText(l)}</li>)}</ul>
        </div>
        <ShipControls game={game} ship={ship} onFocus={onFocus} />
      </div>
    </section>
  );
}

function FocusView({ game, ship }) {
  const [peek, setPeek] = useState(game.phase === 'GAME_OVER');
  const crew = useMemo(() => sceneCrew(game), [game]);
  const showRoles = peek || game.phase === 'GAME_OVER';
  return (
    <main className="focus-layout">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <section className="card ship-panel">
          <div className="panel-head">
            <h2>{game.name}</h2>
            <PhaseLine game={game} />
            <Timer timing={game} />
          </div>
          <div className="scene-wrap">
            <ShipScene phase={game.phase} winner={game.winner === 'HOST' ? null : game.winner} crew={crew} shipName={game.name} seed={game.seed} labels />
          </div>
          <div className="panel-foot">
            <div className="small muted">{progress(game)}</div>
            <ShipControls game={game} ship={ship} />
          </div>
        </section>
        {game.chat.length > 0 && (
          <section className="card flat">
            <h3 style={{ marginBottom: '0.5rem' }}>Dienos pokalbis</h3>
            <div className="chat-list">
              {game.chat.map((m) => <div key={m.id} className="chat-msg"><b>{m.senderName}:</b> {m.message}</div>)}
            </div>
          </section>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <section className="card flat">
          <div className="card-title">
            <h3>Įgula</h3>
            {game.phase !== 'GAME_OVER' && (
              <button className="btn small" onClick={() => setPeek((p) => !p)}>{peek ? 'Slėpti vaidmenis' : 'Rodyti vaidmenis'}</button>
            )}
          </div>
          {!showRoles && <p className="small muted">Vaidmenys paslėpti, kad jų nepamatytų klasė ekrane.</p>}
          <table className="crew-table">
            <thead><tr><th>Vardas</th>{showRoles && <th>Vaidmuo</th>}<th className="acts" /></tr></thead>
            <tbody>
              {game.crew.map((c) => (
                <tr key={c.id} className={c.alive ? '' : 'dead'}>
                  <td>
                    <span className="nm">{c.name}</span>
                    {c.jailed && <span className="tag" style={{ marginLeft: 6 }}>kalėjime</span>}
                    {game.phase === 'DAY_VOTE' && c.votes > 0 && <span className="tag solid" style={{ marginLeft: 6 }}>✋{c.votes}</span>}
                  </td>
                  {showRoles && (
                    <td>
                      {game.phase === 'GAME_OVER' ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><RoleEmblem role={c.role} size={22} />{ROLE[c.role]}{c.isTurned ? ' (paverstas)' : ''}</span>
                      ) : (
                        <select
                          className="input"
                          style={{ minHeight: 32, fontSize: '0.95rem', padding: '0 0.3rem' }}
                          value={c.role}
                          onChange={(e) => ship(game.id, 'setRole', { playerId: c.id, role: e.target.value })}
                          aria-label={`${c.name} vaidmuo`}
                        >
                          {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
                        </select>
                      )}
                    </td>
                  )}
                  <td className="acts">
                    {game.phase !== 'GAME_OVER' && (
                      c.alive
                        ? <button className="btn small" onClick={() => ship(game.id, 'setAlive', { playerId: c.id, alive: false })} title="Pašalinti iš žaidimo">†</button>
                        : <button className="btn small" onClick={() => ship(game.id, 'setAlive', { playerId: c.id, alive: true })} title="Sugrąžinti">↺</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card flat">
          <h3 style={{ marginBottom: '0.5rem' }}>Laivo žurnalas</h3>
          <LogList logs={game.logs} />
        </section>
      </div>
    </main>
  );
}
