import React from 'react';
import { logText } from './lt.js';

/** Public ship log, newest first. */
export default function LogList({ logs }) {
  if (!logs.length) return <p className="muted small">Kol kas ramu.</p>;
  return (
    <div className="log">
      {[...logs].reverse().map((l) => (
        <div key={l.id} className={`entry ${l.key === 'night.start' ? 'round-start' : ''}`}>
          <span className="when">{l.phase === 'NIGHT' ? '☾' : '☀'}{l.round}</span>
          <span className="txt">{logText(l)}</span>
        </div>
      ))}
    </div>
  );
}
