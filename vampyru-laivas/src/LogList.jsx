import React from 'react';
import { logText, noteText } from './lt.js';

/**
 * Ship log, newest first. On a player's phone it also holds that player's own
 * private lines (notes), marked so they can tell them apart from public ones.
 */
export default function LogList({ logs, notes = [] }) {
  const items = [
    ...logs.map((l) => ({ ...l, mine: false })),
    ...notes.filter((n) => n.key !== 'role.assigned').map((n) => ({ ...n, mine: true })),
  ].sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
  if (!items.length) return <p className="muted small">Kol kas ramu.</p>;
  return (
    <div className="log">
      {items.map((l) => (
        <div key={`${l.mine ? 'n' : 'l'}${l.id}`} className={`entry ${l.key === 'night.start' ? 'round-start' : ''} ${l.mine ? 'mine' : ''}`}>
          <span className="when">{l.phase === 'NIGHT' ? '☾' : '☀'}{l.round}</span>
          <span className="txt">
            {l.mine && <MineMark />}
            {l.mine ? noteText(l) : logText(l)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Small drawn eye: this line is only on your screen. */
function MineMark() {
  return (
    <svg className="mine-mark" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Tik tau">
      <path d="M2 12c2.5-4.5 5.8-6.5 10-6.5S19.5 7.5 22 12c-2.5 4.5-5.8 6.5-10 6.5S4.5 16.5 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
