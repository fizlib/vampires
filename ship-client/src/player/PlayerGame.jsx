import React, { useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../net.js';
import { Timer, useAction, useToast } from '../ui.jsx';
import { noteText, PHASE, PHASE_HINT, ROLE, ROLE_INFO, TEAM, WINNER, romanNight, dayLabel, people } from '../lt.js';
import { moodFor } from '../theme.js';
import ShipScene from '../scene/ShipScene.jsx';
import RoleEmblem from '../roles/RoleEmblem.jsx';
import LogList from '../LogList.jsx';

const isVamp = (role) => role === 'Vampire' || role === 'Vampire Framer';

export default function PlayerGame({ state }) {
  const g = state.game;
  const me = g.me;
  const mood = moodFor(g.phase, g.winner === 'HOST' ? null : g.winner);
  // Private content stays covered until the player taps to reveal it (classmates nearby!).
  const coverKey = `laivas.open.${state.voyageNo}.${me.id}`;
  const [covered, setCoveredState] = useState(() => sessionStorage.getItem(coverKey) !== '1');
  const setCovered = (v) => {
    setCoveredState(v);
    try { if (v) sessionStorage.removeItem(coverKey); else sessionStorage.setItem(coverKey, '1'); } catch { /* ignore */ }
  };
  const showAll = !covered || g.phase === 'GAME_OVER';
  useJournalToasts(g, state.voyageNo, !showAll);
  usePhaseBuzz(g.phase);
  useWakeLock(g.phase !== 'GAME_OVER');

  const crew = useMemo(() => g.crew.map((c) => ({
    id: c.id,
    name: c.name,
    alive: c.alive,
    highlight: c.id === me.id,
    votes: g.phase === 'DAY_VOTE' ? c.votes : 0,
  })), [g.crew, g.phase, me.id]);

  return (
    <div className={`app mood mood-${mood} paper-grain`}>
      <header className="player-head">
        <div className="who">
          <strong>{g.shipName}</strong>
          <span className="small">{g.phase === 'GAME_OVER' ? PHASE.GAME_OVER : `${PHASE[g.phase]} · ${dayLabel(g.phase, g.round)}`}</span>
        </div>
        <Timer timing={g} />
      </header>
      <main className="player">
        <div className="player-body">
          <div className="player-scene">
            <ShipScene phase={g.phase} winner={g.winner === 'HOST' ? null : g.winner} crew={crew} shipName={g.shipName} seed={g.seed} labels compact />
          </div>

          {g.phase === 'GAME_OVER' && <GameOver g={g} />}
          {showAll ? (
            <>
              <RoleCard me={me} g={g} onHide={g.phase === 'GAME_OVER' ? null : () => setCovered(true)} />
              {g.phase !== 'GAME_OVER' && (me.alive ? <ActionArea g={g} /> : <DeadCard me={me} g={g} />)}
              <Chat g={g} />
              <Journal g={g} />
            </>
          ) : (
            <>
              <button className="card role-card hidden-role" onClick={() => setCovered(false)}>
                <span className="display" style={{ fontSize: '1.4rem' }}>Tavo vaidmuo ir veiksmai</span>
                <span className="muted">Paliesk, kad atidengtum. Pridenk ekraną nuo kaimynų!</span>
              </button>
              {!me.alive && <DeadCard me={me} g={g} />}
              <section className="card">
                <h3 style={{ marginBottom: '0.5rem' }}>Laivo žurnalas</h3>
                <LogList logs={g.logs} />
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ hooks
function useJournalToasts(g, voyageNo, covered) {
  const toast = useToast();
  const seen = useRef(null);
  useEffect(() => {
    const ids = g.journal.map((j) => j.id);
    const max = ids.length ? Math.max(...ids) : 0;
    const key = `laivas.seen.${voyageNo}.${g.me.id}`;
    if (seen.current === null) {
      // First render after (re)loading: only toast what this device has not shown yet.
      seen.current = Number(sessionStorage.getItem(key) || 0);
    }
    const fresh = g.journal.filter((j) => j.id > seen.current && j.key !== 'role.assigned');
    if (covered && fresh.length) toast('Gavai naują slaptą žinutę – atidenk savo užrašus.', { ms: 6000 });
    else for (const j of fresh) toast(noteText(j), { ms: 8000 });
    seen.current = Math.max(seen.current, max);
    try { sessionStorage.setItem(key, String(seen.current)); } catch { /* ignore */ }
  }, [g.journal, g.me.id, voyageNo, toast, covered]);
}

function usePhaseBuzz(phase) {
  const prev = useRef(phase);
  useEffect(() => {
    if (prev.current !== phase && navigator.vibrate) navigator.vibrate(phase === 'NIGHT' ? [60, 60, 60] : 80);
    prev.current = phase;
  }, [phase]);
}

function useWakeLock(active) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return undefined;
    let lock = null;
    let cancelled = false;
    const get = () => navigator.wakeLock.request('screen').then((l) => { if (cancelled) l.release(); else lock = l; }).catch(() => {});
    get();
    const onVis = () => document.visibilityState === 'visible' && get();
    document.addEventListener('visibilitychange', onVis);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVis); if (lock) lock.release().catch(() => {}); };
  }, [active]);
}

// ------------------------------------------------------------------ role
function RoleCard({ me, g, onHide }) {
  const [details, setDetails] = useState(false);
  const info = ROLE_INFO[me.role] || {};
  const team = TEAM[me.alignment] || TEAM.good;
  const allies = isVamp(me.role) ? g.crew.filter((c) => c.isVampire && c.id !== me.id) : [];
  return (
    <div className="card role-card" onClick={() => setDetails((d) => !d)} role="button" tabIndex={0} aria-expanded={details}>
      <div className="emblem"><RoleEmblem role={me.role} size={76} /></div>
      <div>
        <div className="role-title">{ROLE[me.role]}</div>
        <div className="team">{team.name}{me.isTurned ? ' · tau įkando' : ''}{me.role === 'Doctor' ? ` · gydymų liko: ${me.healsRemaining}` : ''}</div>
        {allies.length > 0 && <div className="small">Kiti vampyrai: {allies.map((a) => `${a.name}${a.alive ? '' : ' †'}`).join(', ')}</div>}
        {!details && <div className="small muted">Paliesk – taisyklės</div>}
      </div>
      {details && (
        <div className="role-details">
          <p>{info.ability}</p>
          <p style={{ margin: 0 }}><strong>Tikslas:</strong> {team.goal}</p>
        </div>
      )}
      {onHide && (
        <button className="btn ghost small" style={{ position: 'absolute', top: 4, right: 4 }} onClick={(e) => { e.stopPropagation(); onHide(); }} aria-label="Pridengti vaidmenį">Pridengti</button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ actions
function TargetGrid({ crew, chosenId, onPick, disabled, count, mark, allowSelf, meId }) {
  return (
    <div className="targets">
      {crew.filter((c) => c.alive && (allowSelf || c.id !== meId)).map((c) => {
        const n = count ? count(c) : 0;
        const m = mark ? mark(c) : null;
        return (
          <button
            key={c.id}
            className={`target ${chosenId === c.id ? 'chosen' : ''}`}
            disabled={disabled || (m && m.disabled)}
            onClick={() => onPick(chosenId === c.id ? null : c.id)}
            aria-pressed={chosenId === c.id}
          >
            <span>
              {c.name}{c.id === meId ? ' (tu)' : ''}
              {m && m.text && <><br /><span className="mark">{m.text}</span></>}
            </span>
            {n > 0 && <span className="count">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

function ActionArea({ g }) {
  const act = useAction();
  const me = g.me;
  const night = (type, targetId) => act(call('game:night', { type, targetId }));
  const nameOf = (id) => g.crew.find((c) => c.id === id)?.name;

  if (g.phase === 'DAY_DISCUSS') {
    return (
      <section className="card action-card">
        <h3>Diskusija</h3>
        <p className="hint" style={{ margin: 0 }}>{PHASE_HINT.DAY_DISCUSS} Netrukus prasidės balsavimas.</p>
      </section>
    );
  }

  if (g.phase === 'DAY_VOTE') {
    const alive = g.crew.filter((c) => c.alive).length;
    return (
      <section className="card action-card">
        <h3>Ką išmesti už borto?</h3>
        <p className="hint">Reikia bent {Math.ceil(alive / 2)} balsų iš {alive}. Paspausk dar kartą, jei nori atšaukti balsą.</p>
        <TargetGrid crew={g.crew} meId={me.id} chosenId={g.myVote} count={(c) => c.votes} onPick={(id) => act(call('game:vote', { targetId: id }))} />
        <p className="action-status">{g.myVote ? <>Tavo balsas: <strong>{nameOf(g.myVote)}</strong>.</> : 'Dar nebalsavai.'} <span className="muted">Balsavo {g.votedCount} iš {alive}.</span></p>
      </section>
    );
  }

  // ---- night
  if (g.jail && g.jail.as === 'prisoner') return <JailCard g={g} />;

  switch (me.role) {
    case 'Investigator':
    case 'Lookout':
    case 'Doctor': {
      const type = { Investigator: 'INVESTIGATE', Lookout: 'LOOKOUT', Doctor: 'HEAL' }[me.role];
      const title = { Investigator: 'Ką patikrinti šiąnakt?', Lookout: 'Ką stebėti šiąnakt?', Doctor: 'Ką gydyti šiąnakt?' }[me.role];
      const noHeals = me.role === 'Doctor' && me.healsRemaining <= 0;
      const chosen = g.myAction && g.myAction.type === type ? g.myAction.targetId : null;
      return (
        <section className="card action-card">
          <h3>{title}</h3>
          <p className="hint">
            {me.role === 'Investigator' && 'Auštant sužinosi pasirinkto žmogaus vaidmenį.'}
            {me.role === 'Lookout' && 'Auštant sužinosi, kas jį aplankė naktį.'}
            {me.role === 'Doctor' && (noHeals ? 'Gydymų nebeliko.' : `Gydymų liko: ${me.healsRemaining}. ${g.canBite ? 'Šiąnakt vampyrai gali įkąsti!' : 'Šiąnakt vampyrai nekanda – gydymą gali pasilikti.'}`)}
          </p>
          <TargetGrid crew={g.crew} meId={me.id} allowSelf={me.role === 'Doctor'} chosenId={chosen} disabled={noHeals} onPick={(id) => night(type, id)} />
          <p className="action-status">{chosen ? <>Pasirinkta: <strong>{nameOf(chosen)}</strong>. Gali pakeisti iki ryto.</> : 'Dar nepasirinkai.'}</p>
        </section>
      );
    }
    case 'Jailor':
      if (g.jail && g.jail.as === 'jailor') return <JailCard g={g} />;
      return (
        <section className="card action-card">
          <h3>Ką uždaryti į kalėjimą?</h3>
          <p className="hint">Kalinys šiąnakt negalės veikti ir bus apsaugotas nuo įkandimo. Galėsi jį apklausti. Pasirinkimas galutinis.</p>
          <TargetGrid crew={g.crew} meId={me.id} chosenId={null} onPick={(id) => id && night('JAIL', id)} />
        </section>
      );
    case 'Vampire':
    case 'Vampire Framer':
      return <VampireCard g={g} night={night} nameOf={nameOf} />;
    default:
      return (
        <section className="card action-card center">
          <h3>Naktis</h3>
          <p className="hint" style={{ margin: 0 }}>
            {me.role === 'Jester' ? 'Juokdarys naktį ilsisi ir kuria planą, kaip atrodyti įtartinai.' : 'Tu miegi kajutėje. Užmerk akis ir lauk ryto…'}
          </p>
        </section>
      );
  }
}

function VampireCard({ g, night, nameOf }) {
  const me = g.me;
  const bite = g.myAction && g.myAction.type === 'BITE' ? g.myAction.targetId : null;
  const vampMark = (c) => (c.isVampire ? { text: 'vampyras', disabled: true } : null);
  return (
    <>
      {me.role === 'Vampire Framer' && (
        <section className="card action-card">
          <h3>Ką apkaltinti?</h3>
          <p className="hint">Šiąnakt šerifui šis žmogus atrodys kaip vampyras.</p>
          <TargetGrid crew={g.crew} meId={me.id} chosenId={g.myFrame} mark={vampMark} onPick={(id) => night('FRAME', id)} />
        </section>
      )}
      <section className="card action-card">
        <h3>{g.canBite ? 'Kam įkąsti?' : 'Vampyrų naktis'}</h3>
        {g.canBite ? (
          <>
            <p className="hint">Daugiausia vampyrų balsų gavęs žmogus taps vampyru. Skaičius rodo, kiek vampyrų už jį balsuoja.</p>
            <TargetGrid crew={g.crew} meId={me.id} chosenId={bite} count={(c) => c.biteVotes} mark={vampMark} onPick={(id) => night('BITE', id)} />
            <p className="action-status">{bite ? <>Tavo pasirinkimas: <strong>{nameOf(bite)}</strong>.</> : 'Dar nepasirinkai.'}</p>
          </>
        ) : (
          <p className="hint" style={{ margin: 0 }}>Šiąnakt įkąsti negalima – tik lyginėmis naktimis. Pasitarkite, kam įkąsite kitą kartą.</p>
        )}
      </section>
    </>
  );
}

function JailCard({ g }) {
  const act = useAction();
  const [text, setText] = useState('');
  const listRef = useRef(null);
  const jail = g.jail;
  const isJailor = jail.as === 'jailor';
  useEffect(() => { listRef.current?.scrollTo(0, listRef.current.scrollHeight); }, [jail.chat.length]);
  const send = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    const res = await act(call('game:jailChat', { text: t }));
    if (res.ok) setText('');
  };
  return (
    <section className="card action-card frame-double">
      <h3>{isJailor ? `Kalėjimas · ${jail.otherName}` : 'Tu kalėjime!'}</h3>
      <p className="hint">
        {isJailor
          ? 'Apklausk kalinį. Iki ryto nuspręsk, ar įvykdyti mirties bausmę. Nubaudęs nekaltą, mirsi pats.'
          : 'Kalėjimo prižiūrėtojas nori su tavimi pasikalbėti. Šiąnakt negali veikti, bet esi apsaugotas nuo vampyrų.'}
      </p>
      <div className="chat">
        <div className="chat-list" ref={listRef}>
          {jail.chat.length === 0 && <div className="chat-msg sys">Tyla…</div>}
          {jail.chat.map((m) => (
            <div key={m.id} className={`chat-msg ${m.from === jail.as ? 'me' : ''}`}>
              <b>{m.from === 'jailor' ? 'Prižiūrėtojas' : 'Kalinys'}:</b> {m.message}
            </div>
          ))}
        </div>
        <form className="chat-form" onSubmit={send}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Rašyk…" aria-label="Žinutė" />
          <button className="btn">Siųsti</button>
        </form>
      </div>
      {isJailor ? (
        <div style={{ marginTop: '0.8rem' }}>
          <button className={`btn block ${jail.execute ? 'primary' : 'danger'}`} onClick={() => act(call('game:night', { type: jail.execute ? 'CANCEL_EXECUTE' : 'EXECUTE' }))}>
            {jail.execute ? '☠ Bausmė paskirta – atšaukti' : '☠ Įvykdyti mirties bausmę'}
          </button>
        </div>
      ) : (
        jail.execute && <p className="banner" style={{ marginTop: '0.8rem' }}>Prižiūrėtojas nusprendė tave nubausti…</p>
      )}
    </section>
  );
}

function DeadCard({ me, g }) {
  const mine = g.crew.find((c) => c.id === me.id);
  const cause = mine?.deathCause;
  const title = cause === 'overboard' ? 'Tave išmetė už borto' : cause === 'executed' ? 'Tau įvykdyta mirties bausmė' : cause === 'guilt' ? 'Sąžinė tavęs nepaleido' : 'Tu nebežaidi';
  return (
    <section className="card action-card center">
      <h3>{title}</h3>
      <p className="hint" style={{ margin: 0 }}>Gali stebėti žaidimą, bet nebegali balsuoti ar kalbėtis. Neišduok paslapčių!</p>
    </section>
  );
}

function GameOver({ g }) {
  const w = WINNER[g.winner] || WINNER.HOST;
  const me = g.me;
  const won = (g.winner === 'GOOD' && me.alignment === 'good') || (g.winner === 'EVIL' && me.alignment === 'evil') || (g.winner === 'JESTER' && me.role === 'Jester');
  return (
    <section className="card over-card frame-double">
      <h2>{w.title}</h2>
      <p>{w.text}</p>
      {g.winner !== 'HOST' && <p className="display" style={{ fontSize: '1.3rem' }}>{won ? 'Tu laimėjai!' : 'Šįkart pralaimėjai.'}</p>}
      <hr className="rule" />
      <div className="roster">
        {g.crew.map((c) => (
          <div key={c.id} className={`who ${c.alive ? '' : 'dead'}`}>
            <RoleEmblem role={c.role} size={34} />
            <div>
              <div className="nm">{c.name}{c.id === me.id ? ' (tu)' : ''}</div>
              <div className="rl">{ROLE[c.role]}{c.isTurned ? ' · paverstas' : ''}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: '0.8rem', marginBottom: 0 }}>Vedėjas netrukus grąžins laivus į uostą.</p>
    </section>
  );
}

// ------------------------------------------------------------------ chat & journal
function Chat({ g }) {
  const act = useAction();
  const [text, setText] = useState('');
  const listRef = useRef(null);
  const me = g.me;
  const day = g.phase === 'DAY_DISCUSS' || g.phase === 'DAY_VOTE';
  const vampNight = g.phase === 'NIGHT' && isVamp(me.role) && !me.jailed;
  const visible = g.chatEnabled && (day || vampNight);
  useEffect(() => { listRef.current?.scrollTo(0, listRef.current.scrollHeight); }, [g.chat.length, visible]);
  if (!visible) return null;
  const canWrite = me.alive;
  const send = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    const res = await act(call('game:chat', { text: t }));
    if (res.ok) setText('');
  };
  return (
    <section className="card chat">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <h3>{vampNight ? 'Vampyrų šnabždesiai' : 'Denio pokalbis'}</h3>
        <span className="small muted">{vampNight ? 'mato tik vampyrai' : people(g.crew.filter((c) => c.alive).length)}</span>
      </div>
      <div className="chat-list" ref={listRef}>
        {g.chat.length === 0 && <div className="chat-msg sys">{vampNight ? 'Susitarkite, ką darysite.' : 'Kol kas tylu.'}</div>}
        {g.chat.map((m) => (
          <div key={m.id} className={`chat-msg ${m.senderId === me.id ? 'me' : ''}`}><b>{m.senderName}:</b> {m.message}</div>
        ))}
      </div>
      {canWrite && (
        <form className="chat-form" onSubmit={send}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Rašyk žinutę…" aria-label="Žinutė" />
          <button className="btn">Siųsti</button>
        </form>
      )}
    </section>
  );
}

function Journal({ g }) {
  const [tab, setTab] = useState('notes');
  const notes = [...g.journal].reverse();
  return (
    <section className="card">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'notes'} onClick={() => setTab('notes')}>Mano užrašai</button>
        <button role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>Laivo žurnalas</button>
      </div>
      <div style={{ paddingTop: '0.7rem' }}>
        {tab === 'notes' ? (
          notes.length ? (
            <div className="log">
              {notes.map((n) => (
                <div className="entry" key={n.id}>
                  <span className="when">{n.round ? `${n.phase === 'NIGHT' ? '☾' : '☀'}${n.round}` : '⚓'}</span>
                  <span className="txt">{noteText(n)}</span>
                </div>
              ))}
            </div>
          ) : <p className="muted small">Čia atsiras tai, ką sužinosi tik tu.</p>
        ) : <LogList logs={g.logs} />}
      </div>
    </section>
  );
}
