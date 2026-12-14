import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Brand, Confirm, Modal, Stepper, Toggle } from '../ui.jsx';
import { clock, rolePlanText, ROLE, sailors, plural } from '../lt.js';
import ShipScene from '../scene/ShipScene.jsx';
import RoleEmblem from '../roles/RoleEmblem.jsx';
import JoinCode from './JoinCode.jsx';
import { useHostOp } from './HostApp.jsx';

const CONFIG_ROLES = ['Vampire', 'Vampire Framer', 'Investigator', 'Lookout', 'Doctor', 'Jailor', 'Jester'];

export default function HostLobby({ state, dev }) {
  const op = useHostOp();
  const { ships, dock, settings, limits } = state;
  const total = ships.reduce((n, s) => n + s.crew.length, 0) + dock.length;
  const manned = ships.filter((s) => s.crew.length > 0);
  const small = manned.filter((s) => s.crew.length < limits.minCrew);
  const canStart = total > 0 && small.length === 0 && (manned.length > 0 || dock.length > 0);
  const [menu, setMenu] = useState(null); // { player, x, y, from }
  const [rename, setRename] = useState(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [starting, setStarting] = useState(false);

  const start = async () => {
    setStarting(true);
    await op('start');
    setStarting(false);
  };

  const move = (playerId, shipId) => op('movePlayer', { playerId, shipId: shipId || null });

  const openMenu = (e, player, from) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ player, from, x: Math.min(r.left, window.innerWidth - 240), y: Math.min(r.bottom + 6, window.innerHeight - 320) });
  };

  const dnd = { dragId, setDragId, move, openMenu };

  return (
    <div className="app mood mood-morning paper-grain">
      <header className="topbar">
        <Brand />
        <div className="spacer" />
        <JoinCode code={state.code} />
        <div className="spacer" />
        <div className="center" style={{ lineHeight: 1.1 }}>
          <div className="display" style={{ fontSize: '1.6rem' }}>{total}</div>
          <div className="small muted">{plural(total, 'jūreivis', 'jūreiviai', 'jūreivių')}</div>
        </div>
        <button className="btn primary big" onClick={start} disabled={!canStart || starting} title={small.length ? `Per maža įgula: ${small.map((s) => s.name).join(', ')}` : ''}>
          ⚓ Išplaukti
        </button>
      </header>

      <div className="harbour">
        <aside className="harbour-side">
          <Settings state={state} op={op} />
          <div className="side-section">
            <hr className="rule" />
            <button className="btn danger block" onClick={() => setConfirmClose(true)}>Uždaryti žaidimą</button>
          </div>
        </aside>

        <main className="harbour-main">
          <div className="harbour-head">
            <div>
              <h2>Uostas</h2>
              <p className="muted small" style={{ margin: 0 }}>
                Tempk vardus tarp laivų arba spustelėk vardą. Kiekviename laive – atskiras žaidimas.
              </p>
            </div>
            <div className="spacer" />
            <button className="btn" onClick={() => op('shuffle')} disabled={total < 2}>⟲ Sumaišyti įgulas</button>
            {ships.length < limits.maxShips && <button className="btn" onClick={() => op('addShip')}>+ Laivas</button>}
          </div>

          {small.length > 0 && (
            <div className="banner outline">
              Laive turi būti bent {limits.minCrew} jūreiviai: {small.map((s) => `„${s.name}“ (${s.crew.length})`).join(', ')}.
              Perkelk žmones arba sumažink laivų skaičių.
            </div>
          )}

          <div className="ships-board">
            {ships.map((ship) => (
              <ShipColumn key={ship.id} ship={ship} ships={ships} limits={limits} op={op} dev={dev} dnd={dnd} canRemove={ships.length > 1} />
            ))}
          </div>

          <DockArea dock={dock} dnd={dnd} />
        </main>
      </div>

      {menu && (
        <ChipMenu
          menu={menu}
          ships={ships}
          limits={limits}
          onClose={() => setMenu(null)}
          onMove={(shipId) => { move(menu.player.id, shipId); setMenu(null); }}
          onRename={() => { setRename(menu.player); setMenu(null); }}
          onKick={() => { op('kick', { playerId: menu.player.id }); setMenu(null); }}
        />
      )}
      {rename && <RenameModal player={rename} onClose={() => setRename(null)} onSave={(name) => op('renamePlayer', { playerId: rename.id, name })} />}
      {confirmClose && (
        <Confirm
          title="Uždaryti žaidimą?"
          text="Visi žaidėjai bus atjungti, o kodas nebegalios."
          okText="Uždaryti"
          onOk={() => op('close')}
          onClose={() => setConfirmClose(false)}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ settings
function Settings({ state, op }) {
  const { settings, ships, dock, limits } = state;
  const total = ships.reduce((n, s) => n + s.crew.length, 0) + dock.length;
  const [size, setSize] = useState(() => Math.max(limits.minCrew, Math.min(limits.maxCrew, Math.round(total / Math.max(1, ships.length)) || 6)));
  const set = (patch) => op('settings', { patch });
  const time = (key, label, min, max) => (
    <div className="setting-row">
      <label>{label}</label>
      <Stepper value={settings[key]} min={min} max={max} step={15} format={clock} onChange={(v) => set({ [key]: v })} label={label} />
    </div>
  );
  const plannedShips = Math.max(1, Math.min(limits.maxShips, Math.round(total / size) || 1));

  return (
    <>
      <section className="side-section">
        <h3>Laivai</h3>
        <div className="setting-row">
          <label>Laivų skaičius</label>
          <Stepper value={ships.length} min={1} max={limits.maxShips} onChange={(v) => op('setShipCount', { count: v })} label="Laivų skaičius" />
        </div>
        <div className="setting-row">
          <label>Įgulos dydis ≈</label>
          <Stepper value={size} min={limits.minCrew} max={limits.maxCrew} onChange={setSize} label="Įgulos dydis" />
        </div>
        <button className="btn small block" onClick={() => op('splitBySize', { size })} disabled={total < 1}>
          Padalinti: {plannedShips} {plural(plannedShips, 'laivas', 'laivai', 'laivų')} po ~{Math.ceil(total / plannedShips) || 0}
        </button>
        <Toggle checked={settings.autoAssign} onChange={(v) => set({ autoAssign: v })}>Naujus žaidėjus skirstyti automatiškai</Toggle>
      </section>

      <section className="side-section">
        <h3>Laikas</h3>
        {time('nightTime', 'Naktis', 15, 300)}
        {time('discussTime', 'Diskusija', 15, 600)}
        {time('voteTime', 'Balsavimas', 15, 180)}
      </section>

      <section className="side-section">
        <h3>
          Vaidmenys
          <span className="seg" role="group" aria-label="Vaidmenų parinkimas">
            <button type="button" aria-pressed={settings.roleMode === 'auto'} onClick={() => set({ roleMode: 'auto' })}>Auto</button>
            <button type="button" aria-pressed={settings.roleMode === 'custom'} onClick={() => set({ roleMode: 'custom' })}>Rankiniu būdu</button>
          </span>
        </h3>
        {settings.roleMode === 'auto' ? (
          <p className="small muted">Kiekvienam laivui vaidmenys parenkami pagal jo įgulos dydį (kaip ankstesnėje versijoje). Sudėtis matoma po kiekvienu laivu.</p>
        ) : (
          <>
            <p className="small muted" style={{ marginBottom: '0.5rem' }}>Skaičiai kiekvienam laivui. Likusieji – miestiečiai. Jei vaidmenų daugiau nei žmonių, perteklius atmetamas išlaikant pusiausvyrą.</p>
            <div className="role-grid">
              {CONFIG_ROLES.map((role) => (
                <React.Fragment key={role}>
                  <span className="role-name"><RoleEmblem role={role} size={26} /> {ROLE[role]}</span>
                  <Stepper
                    value={settings.roleCounts[role] || 0}
                    min={role === 'Vampire' ? 1 : 0}
                    max={8}
                    onChange={(v) => set({ roleCounts: { [role]: v } })}
                    label={ROLE[role]}
                  />
                </React.Fragment>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="side-section">
        <h3>Taisyklės</h3>
        <Toggle checked={settings.revealRoles} onChange={(v) => set({ revealRoles: v })}>Atskleisti žuvusiojo vaidmenį</Toggle>
        <Toggle checked={settings.chatEnabled} onChange={(v) => set({ chatEnabled: v })}>Rašytiniai pokalbiai telefonuose</Toggle>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ ships
function ShipColumn({ ship, ships, limits, op, dev, dnd, canRemove }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(ship.name);
  const [over, setOver] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (!editing) setName(ship.name); }, [ship.name, editing]);
  const full = ship.crew.length >= limits.maxCrew;
  const tooSmall = ship.crew.length > 0 && ship.crew.length < limits.minCrew;
  const crew = useMemo(() => ship.crew.map((c) => ({ id: c.id, name: c.name, alive: true })), [ship.crew]);

  const save = () => {
    setEditing(false);
    const n = name.trim();
    if (n && n !== ship.name) op('renameShip', { shipId: ship.id, name: n });
    else setName(ship.name);
  };

  return (
    <section
      className={`card ship-col ${over ? 'drop-target' : ''} ${dnd.dragId ? 'drop-ok' : ''}`}
      onDragOver={(e) => { if (dnd.dragId && !full) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData('text/plain'); if (id) dnd.move(id, ship.id); }}
      aria-label={`Laivas ${ship.name}`}
    >
      <header>
        {editing ? (
          <input
            className="ship-name"
            value={name}
            autoFocus
            maxLength={28}
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setName(ship.name); setEditing(false); } }}
          />
        ) : (
          <button className="ship-name" onClick={() => setEditing(true)} title="Pervadinti laivą">{ship.name}</button>
        )}
        {canRemove && <button className="icon-btn" onClick={() => (ship.crew.length ? setConfirm(true) : op('removeShip', { shipId: ship.id }))} title="Pašalinti laivą" aria-label="Pašalinti laivą">✕</button>}
      </header>

      <div className="ship-thumb">
        <ShipScene phase="LOBBY" crew={crew} shipName={ship.name} seed={ship.seed} compact labels />
      </div>

      <div className="ship-meta">
        <span>{sailors(ship.crew.length)}{full ? ' · pilna' : ''}</span>
        {dev && <button className="btn small" onClick={() => op('addBot', { shipId: ship.id })} disabled={full}>+ testinis</button>}
      </div>

      <div className="crew">
        {ship.crew.length === 0 && <span className="muted small">Laivas tuščias – nutempk čia vardų.</span>}
        {ship.crew.map((p) => <Chip key={p.id} player={p} from={ship.id} dnd={dnd} />)}
      </div>

      {tooSmall && <div className="warn">Reikia bent {limits.minCrew} jūreivių.</div>}
      {ship.crew.length >= limits.minCrew && <div className="plan">{rolePlanText(ship.plan)}</div>}

      {confirm && (
        <Confirm
          title={`Pašalinti laivą „${ship.name}“?`}
          text={ships.length > 1 ? 'Jo įgula bus perkelta į kitus laivus.' : ''}
          okText="Pašalinti"
          onOk={() => op('removeShip', { shipId: ship.id })}
          onClose={() => setConfirm(false)}
        />
      )}
    </section>
  );
}

function Chip({ player, from, dnd }) {
  return (
    <button
      type="button"
      className={`chip ${player.connected ? '' : 'offline'} ${dnd.dragId === player.id ? 'dragging' : ''}`}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', player.id); e.dataTransfer.effectAllowed = 'move'; dnd.setDragId(player.id); }}
      onDragEnd={() => dnd.setDragId(null)}
      onClick={(e) => dnd.openMenu(e, player, from)}
      title={player.connected ? 'Spustelėk – perkelti, pervadinti ar pašalinti' : 'Atsijungęs'}
    >
      <span className="dot" aria-hidden="true" />
      {player.name}
      {player.isBot && <span className="bot" title="Testinis jūreivis">⚙</span>}
    </button>
  );
}

function DockArea({ dock, dnd }) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={`card dock ${over ? 'drop-target' : ''}`}
      onDragOver={(e) => { if (dnd.dragId) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData('text/plain'); if (id) dnd.move(id, null); }}
    >
      <div className="card-title">
        <h3>Prieplauka</h3>
        <span className="small muted">Be laivo: {dock.length}. Išplaukiant jie bus paskirstyti automatiškai.</span>
      </div>
      <div className="crew">
        {dock.length === 0 && <span className="muted small">Visi jūreiviai turi laivą.</span>}
        {dock.map((p) => <Chip key={p.id} player={p} from={null} dnd={dnd} />)}
      </div>
    </section>
  );
}

function ChipMenu({ menu, ships, limits, onClose, onMove, onRename, onKick }) {
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  return (
    <div className="card chip-menu" ref={ref} style={{ left: menu.x, top: menu.y }} role="menu">
      <div className="menu-title">{menu.player.name}</div>
      {ships.map((s) => (
        <button key={s.id} role="menuitem" disabled={s.id === menu.from || s.crew.length >= limits.maxCrew} onClick={() => onMove(s.id)}>
          → {s.name} <span className="muted small">({s.crew.length})</span>
        </button>
      ))}
      <button role="menuitem" disabled={menu.from === null} onClick={() => onMove(null)}>→ Prieplauka</button>
      <hr />
      <button role="menuitem" onClick={onRename}>Pervadinti…</button>
      <button role="menuitem" onClick={onKick}>Pašalinti iš žaidimo</button>
    </div>
  );
}

function RenameModal({ player, onClose, onSave }) {
  const [name, setName] = useState(player.name);
  return (
    <Modal onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); const r = await onSave(name); if (r && r.ok) onClose(); }}>
        <h2 style={{ marginBottom: '0.8rem' }}>Pervadinti</h2>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoFocus />
        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
          <button type="button" className="btn" onClick={onClose}>Atšaukti</button>
          <button className="btn primary">Išsaugoti</button>
        </div>
      </form>
    </Modal>
  );
}
