import React, { useEffect, useMemo, useState } from 'react';
import { Confirm, Icon, Modal, Timer } from '../ui.jsx';
import { logText, PHASE, ROLE, ROLE_ORDER, WINNER, dayLabel } from '../lt.js';
import LogList from '../LogList.jsx';
import { moodFor } from '../theme.js';
import ShipScene from '../scene/ShipScene.jsx';
import RoleEmblem from '../roles/RoleEmblem.jsx';
import { useHostOp } from './HostApp.jsx';
import { useNightMusic } from './nightMusic.js';
import JoinCode from './JoinCode.jsx';
import { store } from '../net.js';

const MUTE_KEY = 'laivas.muted';

const sceneCrew = (game) => game.crew.map((c) => ({ id: c.id, name: c.name, alive: c.alive, votes: game.phase === 'DAY_VOTE' ? c.votes : 0 }));

export default function Fleet({ state }) {
  const op = useHostOp();
  const [focusId, setFocusId] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [dockOpen, setDockOpen] = useState(false);
  const games = state.games;
  // Players who joined during the game and wait for the next one, and the seats nobody is using.
  const waiting = state.dock.filter((p) => !p.isBot);
  const freeSeats = games.flatMap((g) => g.crew.filter((c) => !c.isBot && !c.connected).map((c) => ({ id: c.id, name: c.name, ship: g.name })));
  const allOver = games.every((g) => g.phase === 'GAME_OVER');
  const anyRunning = games.some((g) => g.phase !== 'GAME_OVER' && !g.paused);
  const anyPaused = games.some((g) => g.paused);
  const focus = games.find((g) => g.id === focusId);
  // Ships still sailing, and whether they are all in the same phase of the same day.
  const sailing = games.filter((g) => g.phase !== 'GAME_OVER');
  const inStep = new Set(sailing.map((g) => `${g.round}:${g.phase}`)).size <= 1;
  // The whole screen follows the ships' time of day (night, day, …) while they are in step;
  // if the ships drift apart (one skipped ahead, one finished) the background stays neutral.
  const moods = new Set(games.map((g) => moodFor(g.phase, g.winner)));
  const mood = moods.size === 1 ? [...moods][0] : 'morning';
  const ship = (shipId, action, extra = {}) => op('ship', { shipId, action, ...extra });
  const [muted, setMuted] = useState(() => store.get(MUTE_KEY) === true);
  const toggleMute = () => setMuted((m) => { store.set(MUTE_KEY, !m || null); return !m; });
  const nightShips = games.filter((g) => g.phase === 'NIGHT');
  useNightMusic(nightShips.length > 0, nightShips.length > 0 && nightShips.every((g) => g.paused), muted);

  return (
    <div className={`app mood mood-${focus ? moodFor(focus.phase, focus.winner) : mood} paper-grain`}>
      {focus ? (
        <FocusView key={focus.run} game={focus} ship={ship} onAgain={games.length > 1 ? () => setConfirm({ again: focus }) : null} />
      ) : (
        <main className={`fleet n${games.length}`}>
          {games.map((g) => <ShipPanel key={g.id} game={g} ship={ship} onFocus={() => setFocusId(g.id)} big={games.length === 1}
            onAgain={games.length > 1 ? () => setConfirm({ again: g }) : null} />)}
        </main>
      )}

      {/* No top bar while sailing: the few fleet-wide controls sit quietly under the ships. */}
      <footer className="fleet-foot">
        {focus && <button className="btn small" onClick={() => setFocusId(null)}>← Visi laivai</button>}
        <div className="spacer" />
        <div className="foot-join">
          <JoinCode code={state.code} compact />
          {waiting.length > 0 && <button className="btn small" onClick={() => setDockOpen(true)}>Laukia: {waiting.length}</button>}
        </div>
        <button className="btn small" onClick={toggleMute} aria-pressed={muted}
          title={muted ? 'Įjungti muziką' : 'Išjungti muziką'} aria-label={muted ? 'Įjungti muziką' : 'Išjungti muziką'}>
          <Icon name={muted ? 'muted' : 'sound'} />
        </button>
        {allOver ? (
          <button className="btn primary" onClick={() => op('harbour')}>Naujas žaidimas</button>
        ) : (
          <>
            {anyRunning
              ? <button className="btn small" onClick={() => ship('*', 'pause')} title="Pauzė visiems laivams" aria-label="Pauzė visiems laivams"><Icon name="pause" /></button>
              : anyPaused && <button className="btn small" onClick={() => ship('*', 'resume')} title="Tęsti visus laivus" aria-label="Tęsti visus laivus"><Icon name="play" /></button>}
            {sailing.length > 1 && (inStep
              ? <button className="btn small" onClick={() => op('skipAll')} title="Visi laivai toliau" aria-label="Visi laivai toliau"><Icon name="nextAll" /></button>
              : <button className="btn small primary" onClick={() => op('skipAll')} title="Atsilikę laivai pereina į tą pačią fazę kaip pirmasis">Sulyginti laivus</button>)}
            <button className="btn small" onClick={() => setConfirm('endAll')}>Baigti</button>
          </>
        )}
      </footer>

      {dockOpen && <DockModal waiting={waiting} seats={freeSeats} onClose={() => setDockOpen(false)} />}
      {confirm === 'endAll' && (
        <Confirm title="Baigti žaidimą?" text="Visuose laivuose bus atskleisti vaidmenys. Po to galėsite pradėti naują žaidimą." okText="Baigti" onOk={() => ship('*', 'end')} onClose={() => setConfirm(null)} />
      )}
      {confirm?.again && (
        <Confirm
          title={`${confirm.again.name}: žaisti dar kartą?`}
          text="Ta pati įgula iškart pradės naują žaidimą su naujais vaidmenimis. Kiti laivai plauks toliau."
          okText="Žaisti dar kartą"
          onOk={() => op('restartShip', { shipId: confirm.again.id })}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/**
 * Players waiting on the dock. Someone who lost their seat (other browser, cleared phone)
 * and joined again can be given their old seat back, if that seat is offline.
 */
function DockModal({ waiting, seats, onClose }) {
  const op = useHostOp();
  const [pickId, setPickId] = useState(null);
  const [seat, setSeat] = useState(null);
  // Only someone who is online can take a seat; if they drop off meanwhile, go back to the list.
  const pick = waiting.find((p) => p.id === pickId && p.connected);
  const empty = waiting.length === 0;
  useEffect(() => { if (empty) onClose(); }, [empty, onClose]);

  if (pick && seat) {
    return (
      <Confirm
        title="Grąžinti vietą?"
        text={`„${pick.name}“ žais kaip „${seat.name}“ (${seat.ship}).`}
        okText="Grąžinti"
        onOk={() => { op('handover', { playerId: pick.id, seatId: seat.id }); onClose(); }}
        onClose={() => setSeat(null)}
      />
    );
  }

  const actions = (back) => (
    <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
      {back ? <button className="btn" onClick={() => setPickId(null)}>← Atgal</button> : <button className="btn" onClick={onClose}>Uždaryti</button>}
    </div>
  );

  if (pick) {
    return (
      <Modal onClose={onClose}>
        <h2 style={{ marginBottom: '0.3rem' }}>Kurią vietą grąžinti?</h2>
        <p className="muted">Žaidėjui „{pick.name}“. Rodomi tik atsijungę žaidėjai.</p>
        {seats.length ? (
          <div className="seat-list">
            {seats.map((s) => (
              <button key={s.id} className="btn" onClick={() => setSeat(s)}>
                <span>{s.name}</span><span className="muted small">{s.ship}</span>
              </button>
            ))}
          </div>
        ) : <p>Visi laivų žaidėjai prisijungę.</p>}
        {actions(true)}
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose}>
      <h2 style={{ marginBottom: '0.3rem' }}>Laukia prieplaukoje</h2>
      <p className="muted">Prisijungs kitame plaukime.</p>
      <ul className="dock-list">
        {waiting.map((p) => (
          <li key={p.id}>
            <span className={`chip ${p.connected ? '' : 'offline'}`}><span className="dot" />{p.name}</span>
            <span className="spacer" />
            {p.connected && seats.length > 0 && <button className="btn small" onClick={() => setPickId(p.id)}>Grąžinti vietą</button>}
            <button className="btn small ghost" onClick={() => op('kick', { playerId: p.id })}>Pašalinti</button>
          </li>
        ))}
      </ul>
      {actions(false)}
    </Modal>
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

function ShipControls({ game, ship, onFocus, onAgain }) {
  if (game.phase === 'GAME_OVER') {
    if (!onFocus && !onAgain) return null;
    return (
      <div className="controls stack">
        {onFocus && <button className="btn small" onClick={onFocus}>Vaidmenys ir žurnalas</button>}
        {onAgain && <button className="btn small primary" onClick={onAgain}>Žaisti dar kartą</button>}
      </div>
    );
  }
  return (
    <div className="controls">
      {game.paused
        ? <button className="btn small" onClick={() => ship(game.id, 'resume')} title="Tęsti" aria-label="Tęsti"><Icon name="play" size={18} /></button>
        : <button className="btn small" onClick={() => ship(game.id, 'pause')} title="Pauzė" aria-label="Pauzė"><Icon name="pause" size={18} /></button>}
      <button className="btn small" onClick={() => ship(game.id, 'addTime', { seconds: 30 })} title="Pridėti 30 s">+30 s</button>
      <button className="btn small" onClick={() => ship(game.id, 'skip')} title="Toliau" aria-label="Toliau"><Icon name="next" size={18} /></button>
      {onFocus && <button className="btn small" onClick={onFocus}>Daugiau</button>}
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

function ShipPanel({ game, ship, onFocus, onAgain, big }) {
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
        <ShipScene phase={game.phase} winner={game.winner === 'HOST' ? null : game.winner} crew={crew} seed={game.seed} labels compact={!big} />
      </div>
      <div className="panel-foot">
        <div className="latest">
          {game.phase !== 'GAME_OVER' && <p className="phase-hint muted">{progress(game)}</p>}
          {game.phase === 'GAME_OVER' && <p className="phase-hint">{(WINNER[game.winner] || WINNER.HOST).text}</p>}
          {game.phase === 'DAY_VOTE' && <VoteTally game={game} />}
          <ul>{latest.map((l) => <li key={l.id}>{logText(l)}</li>)}</ul>
        </div>
        <ShipControls game={game} ship={ship} onFocus={onFocus} onAgain={onAgain} />
      </div>
    </section>
  );
}

function FocusView({ game, ship, onAgain }) {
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
            <ShipScene phase={game.phase} winner={game.winner === 'HOST' ? null : game.winner} crew={crew} seed={game.seed} labels />
          </div>
          <div className="panel-foot">
            <div className="small muted">{progress(game)}</div>
            <ShipControls game={game} ship={ship} onAgain={onAgain} />
          </div>
        </section>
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
                        ? <button className="btn small" onClick={() => ship(game.id, 'setAlive', { playerId: c.id, alive: false })}>Pašalinti</button>
                        : <button className="btn small" onClick={() => ship(game.id, 'setAlive', { playerId: c.id, alive: true })}>Grąžinti</button>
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
