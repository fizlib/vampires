import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Brand, Confirm, Modal, Stepper, Toggle } from '../ui.jsx';
import { clock, ROLE, sailors, plural } from '../lt.js';
import ShipScene from '../scene/ShipScene.jsx';
import RoleEmblem from '../roles/RoleEmblem.jsx';
import JoinCode from './JoinCode.jsx';
import { useHostOp } from './HostApp.jsx';

const CONFIG_ROLES = ['Vampire', 'Vampire Framer', 'Investigator', 'Lookout', 'Doctor', 'Jailor', 'Jester'];

// Columns × rows for the ship grid, chosen so every ship fits on one projector screen.
const GRID = { 1: [1, 1], 2: [2, 1], 3: [3, 1], 4: [2, 2], 5: [3, 2], 6: [3, 2], 7: [4, 2], 8: [4, 2] };

export default function HostLobby({ state }) {
  const op = useHostOp();
  const { ships, dock, limits } = state;
  const total = ships.reduce((n, s) => n + s.crew.length, 0) + dock.length;
  const manned = ships.filter((s) => s.crew.length > 0);
  const small = manned.filter((s) => s.crew.length < limits.minCrew);
  const canStart = total > 0 && small.length === 0 && (manned.length > 0 || dock.length > 0);
  const [menu, setMenu] = useState(null); // { player, x, y, from }
  const [rename, setRename] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [cols, rows] = GRID[ships.length] || [4, 2];

  return (
    <div className="app mood mood-morning paper-grain lobby">
      <header className="topbar topbar-3">
        <Brand />
        <JoinCode code={state.code} />
        <div className="topbar-end">
          <div className="center" style={{ lineHeight: 1.1 }}>
            <div className="display" style={{ fontSize: '1.6rem' }}>{total}</div>
            <div className="small muted">{plural(total, 'jūreivis', 'jūreiviai', 'jūreivių')}</div>
          </div>
          <button className="icon-btn big" onClick={() => setSettingsOpen(true)} title="Nustatymai" aria-label="Nustatymai">⚙</button>
          <button
            className="btn primary big"
            onClick={start}
            disabled={!canStart || starting}
            title={small.length ? `Per maža įgula: ${small.map((s) => s.name).join(', ')}` : ''}
          >
            Pradėti
          </button>
        </div>
      </header>

      <main className="lobby-main">
        <div className="ships-board" style={{ '--cols': cols, '--rows': rows }}>
          {ships.map((ship, i) => (
            <ShipCard key={ship.id} no={i + 1} ship={ship} ships={ships} limits={limits} op={op} dnd={dnd} canRemove={ships.length > 1} />
          ))}
        </div>

        {(dock.length > 0 || dragId) && <DockArea dock={dock} dnd={dnd} />}

        <footer className="lobby-foot">
          <div className="spacer" />
          <button className="btn small" onClick={() => op('shuffle')} disabled={total < 2}>⟲ Sumaišyti įgulas</button>
          {ships.length < limits.maxShips && <button className="btn small" onClick={() => op('addShip')}>+ Laivas</button>}
        </footer>
      </main>

      {settingsOpen && (
        <Drawer title="Nustatymai" onClose={() => setSettingsOpen(false)}>
          <Settings state={state} op={op} />
          <hr className="rule" />
          <button className="btn danger block" onClick={() => setConfirmClose(true)}>Uždaryti žaidimą</button>
        </Drawer>
      )}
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

// ------------------------------------------------------------------ settings drawer
function Drawer({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="drawer-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Uždaryti">✕</button>
        </div>
        {children}
      </aside>
    </div>
  );
}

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
          <p className="small muted">Kiekvienam laivui vaidmenys parenkami pagal jo įgulos dydį.</p>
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
function ShipCard({ no, ship, ships, limits, op, dnd, canRemove }) {
  const [over, setOver] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const n = ship.crew.length;
  const full = n >= limits.maxCrew;
  const missing = n > 0 && n < limits.minCrew ? limits.minCrew - n : 0;
  const crew = useMemo(
    () => ship.crew.map((c) => ({ id: c.id, name: c.name, alive: true, offline: !c.connected })),
    [ship.crew],
  );
  // Name tags on the ship are the crew list: drag them to another ship or click for a menu.
  const tagProps = (c) => {
    const player = ship.crew.find((p) => p.id === c.id);
    if (!player) return {};
    return {
      draggable: true,
      onDragStart: (e) => { e.dataTransfer.setData('text/plain', player.id); e.dataTransfer.effectAllowed = 'move'; dnd.setDragId(player.id); },
      onDragEnd: () => dnd.setDragId(null),
      onClick: (e) => dnd.openMenu(e, player, ship.id),
      title: player.connected ? 'Tempk į kitą laivą arba spustelėk' : 'Atsijungęs',
    };
  };

  return (
    <section
      className={`card ship-card ${over ? 'drop-target' : ''} ${dnd.dragId ? 'drop-ok' : ''} ${missing ? 'short' : ''}`}
      onDragOver={(e) => { if (dnd.dragId && !full) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData('text/plain'); if (id) dnd.move(id, ship.id); }}
      aria-label={ship.name}
    >
      <header>
        <span className="ship-no" aria-hidden="true">{no}</span>
        <span className="ship-count">
          {missing ? <b>Trūksta {missing}</b> : n === 0 ? 'Tuščias' : sailors(n)}
          {full && ' · pilna'}
        </span>
        <span className="ship-actions">
          <button className="btn small" onClick={() => op('addBot', { shipId: ship.id })} disabled={full} title="Pridėti NPC – automatinį jūreivį žaidimui išbandyti">+ NPC</button>
          {canRemove && (
            <button className="icon-btn small" onClick={() => (n ? setConfirm(true) : op('removeShip', { shipId: ship.id }))} title="Pašalinti laivą" aria-label="Pašalinti laivą">✕</button>
          )}
        </span>
      </header>

      <div className="ship-thumb">
        <ShipScene phase="LOBBY" crew={crew} seed={ship.seed} compact labels tagProps={tagProps} />
      </div>

      {confirm && (
        <Confirm
          title={`Pašalinti laivą ${no}?`}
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
      {player.isBot && <span className="bot" title="Botas">⚙</span>}
    </button>
  );
}

function DockArea({ dock, dnd }) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={`dock ${over ? 'drop-target' : ''}`}
      onDragOver={(e) => { if (dnd.dragId) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData('text/plain'); if (id) dnd.move(id, null); }}
    >
      <span className="dock-label">Be laivo{dock.length ? ` (${dock.length})` : ''}</span>
      {dock.length === 0 && <span className="muted small">Paleisk čia, kad išimtum iš laivo.</span>}
      {dock.map((p) => <Chip key={p.id} player={p} from={null} dnd={dnd} />)}
      {dock.length > 0 && <span className="muted small">Pradedant bus paskirstyti automatiškai.</span>}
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
      <button role="menuitem" disabled={menu.from === null} onClick={() => onMove(null)}>→ Be laivo</button>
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
