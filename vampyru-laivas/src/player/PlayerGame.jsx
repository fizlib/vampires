import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../net.js';
import { Timer, useAction, useToast } from '../ui.jsx';
import { noteText, PHASE, PHASE_HINT, ROLE, ROLE_INFO, TEAM, WINNER, dayLabel, people } from '../lt.js';
import { moodFor } from '../theme.js';
import ShipScene from '../scene/ShipScene.jsx';
import RoleEmblem from '../roles/RoleEmblem.jsx';
import LogList from '../LogList.jsx';

const isVamp = (role) => role === 'Vampire' || role === 'Vampire Framer';

export default function PlayerGame({ state }) {
  const g = state.game;
  const me = g.me;
  const over = g.phase === 'GAME_OVER';
  const mood = moodFor(g.phase, g.winner === 'HOST' ? null : g.winner);
  const notes = useSecretNotes(g, g.run ?? state.voyageNo);
  usePhaseBuzz(g.phase);
  useWakeLock(!over);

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
        <div className="head-row">
          <div className="who">
            <strong>{PHASE[g.phase]}</strong>
            {!over && <span className="small">{dayLabel(g.phase, g.round)}</span>}
          </div>
          <Timer timing={g} />
        </div>
        {!over && <RoleKey me={me} g={g} notes={notes} />}
      </header>
      <main className="player">
        <div className="player-body">
          <div className="player-scene">
            <ShipScene phase={g.phase} winner={g.winner === 'HOST' ? null : g.winner} crew={crew} seed={g.seed} labels compact />
          </div>

          {over && <GameOver g={g} />}
          {over && <section className="card"><RoleDetails me={me} g={g} notes={notes.list} /></section>}
          {!over && (me.alive ? <ActionArea g={g} /> : <DeadCard me={me} g={g} />)}
          <Chat g={g} />
          <section className="card">
            <h3 style={{ marginBottom: '0.5rem' }}>Laivo žurnalas</h3>
            <LogList logs={g.logs} />
          </section>
        </div>
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ hooks
/**
 * The private journal ("secret notes"). New notes only ever toast a neutral
 * nudge – their text is shown inside the held role card, never on the open screen.
 */
function useSecretNotes(g, run) {
  const toast = useToast();
  const seenKey = `laivas.seen.${run}.${g.me.id}`;
  const readKey = `laivas.read.${run}.${g.me.id}`;
  const seen = useRef(null);
  const [readUpTo, setReadUpTo] = useState(() => {
    const v = sessionStorage.getItem(readKey);
    return v === null ? null : Number(v);
  });
  const list = useMemo(() => [...g.journal].filter((j) => j.key !== 'role.assigned').reverse(), [g.journal]);
  const maxId = g.journal.reduce((m, j) => Math.max(m, j.id), 0);

  useEffect(() => {
    // First render after (re)loading: only nudge about what this device has not nudged yet.
    if (seen.current === null) seen.current = Number(sessionStorage.getItem(seenKey) || 0);
    const fresh = list.filter((j) => j.id > seen.current);
    if (fresh.length && readUpTo !== null) toast('Gavai slaptą žinutę. Paliesk „Tavo vaidmuo“ viršuje, kad perskaitytum.', { ms: 6000 });
    seen.current = Math.max(seen.current, maxId);
    try { sessionStorage.setItem(seenKey, String(seen.current)); } catch { /* ignore */ }
  }, [list, maxId, seenKey, readUpTo, toast]);

  const markRead = useCallback(() => {
    setReadUpTo(maxId);
    try { sessionStorage.setItem(readKey, String(maxId)); } catch { /* ignore */ }
  }, [maxId, readKey]);

  return {
    list,
    neverOpened: readUpTo === null,
    isNew: (n) => readUpTo !== null && n.id > readUpTo,
    unread: readUpTo === null ? 0 : list.filter((n) => n.id > readUpTo).length,
    markRead,
  };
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
/**
 * Role button in the sticky top panel. Tapping it opens one panel with
 * everything private; the panel stays open until it is closed again (or the
 * phone is locked / the app is switched away from).
 */
function RoleKey({ me, g, notes }) {
  const [open, setOpen] = useState(false);
  const closeBtn = useRef(null);
  const markReadRef = useRef(notes.markRead);
  markReadRef.current = notes.markRead;

  const show = () => { setOpen(true); notes.markRead(); };
  const hide = useCallback(() => { setOpen(false); markReadRef.current(); }, []);

  useEffect(() => {
    if (!open) return undefined;
    closeBtn.current?.focus({ preventScroll: true });
    const onKey = (e) => e.key === 'Escape' && hide();
    const onVis = () => document.visibilityState !== 'visible' && hide();
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onVis); };
  }, [open, hide]);

  const sub = open
    ? 'Uždaryk, kai perskaitysi'
    : notes.neverOpened
      ? 'Paliesk ir sužinok, kas tu esi'
      : notes.unread > 0
        ? `Nauja slapta žinutė${notes.unread > 1 ? ` (${notes.unread})` : ''}`
        : 'Paliesk: vaidmuo, tikslas, žinutės';

  return (
    <>
      {open && (
        <div className="role-sheet" role="dialog" aria-modal="true" aria-label="Tavo vaidmuo">
          <div className="role-sheet-inner">
            <RoleDetails me={me} g={g} notes={notes.list} isNew={notes.isNew} />
            <button ref={closeBtn} type="button" className="btn primary block role-sheet-close" onClick={hide}>
              Uždaryti ir paslėpti
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        className={`role-key ${open ? 'open' : 'idle'} ${notes.neverOpened || notes.unread ? 'attention' : ''}`}
        aria-expanded={open}
        onClick={open ? hide : show}
      >
        <span className="role-key-card" aria-hidden="true">
          {open ? <span className="role-key-x">✕</span> : <EyeMark />}
        </span>
        <span className="role-key-text">
          <span className="role-key-title">{open ? 'Paslėpti vaidmenį' : 'Tavo vaidmuo'}</span>
          <span className="role-key-sub">{sub}</span>
        </span>
        {!open && notes.unread > 0 && <span className="role-key-badge" aria-hidden="true">{notes.unread}</span>}
      </button>
    </>
  );
}

function EyeMark() {
  return (
    <svg viewBox="0 0 40 40" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20c4-7 9.5-10.5 16-10.5S32 13 36 20c-4 7-9.5 10.5-16 10.5S8 27 4 20z" />
      <circle cx="20" cy="20" r="5.5" />
    </svg>
  );
}

/** Everything private about this player, in one place. */
function RoleDetails({ me, g, notes, isNew = () => false }) {
  const info = ROLE_INFO[me.role] || {};
  const team = TEAM[me.alignment] || TEAM.good;
  const allies = isVamp(me.role) ? g.crew.filter((c) => c.isVampire && c.id !== me.id) : [];
  return (
    <div className="role-details">
      <div className="role-head">
        <div className="emblem"><RoleEmblem role={me.role} size={84} /></div>
        <div>
          <div className="small muted">Tu esi</div>
          <div className="role-title">{ROLE[me.role]}</div>
          <span className="tag solid">{team.name}</span>
        </div>
      </div>

      {(me.isTurned || me.role === 'Doctor' || allies.length > 0 || !me.alive) && (
        <ul className="role-facts">
          {!me.alive && <li>Tu nebežaidi. Stebėk ir neišduok paslapčių.</li>}
          {me.isTurned && <li>Tau įkando. Dabar žaidi vampyrų pusėje.</li>}
          {me.role === 'Doctor' && <li>Gydymų liko: <strong>{me.healsRemaining}</strong></li>}
          {allies.length > 0 && <li>Kiti vampyrai: <strong>{allies.map((a) => `${a.name}${a.alive ? '' : ' †'}`).join(', ')}</strong></li>}
        </ul>
      )}

      <div className="role-section">
        <h4>Ką gali</h4>
        <p>{info.ability}</p>
      </div>
      <div className="role-section">
        <h4>Tikslas</h4>
        <p>{team.goal}</p>
      </div>
      <div className="role-section">
        <h4>Slaptos žinutės</h4>
        {notes.length ? (
          <div className="log notes">
            {notes.map((n) => (
              <div className={`entry ${isNew(n) ? 'new' : ''}`} key={n.id}>
                <span className="when">{n.round ? `${n.phase === 'NIGHT' ? '☾' : '☀'}${n.round}` : '⚓'}</span>
                <span className="txt">{noteText(n)}</span>
              </div>
            ))}
          </div>
        ) : <p className="muted small">Čia atsiras tai, ką sužinosi tik tu.</p>}
      </div>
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
            {me.role === 'Doctor' && (noHeals ? 'Gydymų nebeliko.' : `Gydymų liko: ${me.healsRemaining}. ${g.canBite ? 'Šiąnakt vampyrai gali įkąsti!' : 'Šiąnakt vampyrai nekanda. Gydymą gali pasilikti.'}`)}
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
          <h3>Kam pakišti įkalčių?</h3>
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
          <p className="hint" style={{ margin: 0 }}>Šiąnakt įkąsti negalima. Tik 2, 4, 6… naktį. Pasitarkite, kam įkąsite kitą kartą.</p>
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
            {jail.execute ? '☠ Atšaukti bausmę' : '☠ Įvykdyti mirties bausmę'}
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
      <p className="small muted" style={{ marginTop: '0.8rem', marginBottom: 0 }}>Vedėjas netrukus pradės naują žaidimą.</p>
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
