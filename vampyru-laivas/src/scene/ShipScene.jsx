// <ShipScene/>: an animated 1-bit ("engraved", ordered-dither) sailing ship at sea.
// The seed picks the ship (frigate, brig or galleon) and its details.
// The time of day follows the game phase; crew stand on deck with HTML name tags;
// crew who die go overboard and their tag floats to the "lost at sea" row.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { moodFor } from '../theme.js';
import { SceneEngine, W, H } from './engine.js';
import './shipScene.css';

const GHOST_MS = 650;

function HandIcon() {
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true">
      <path
        fill="currentColor"
        d="M2.2 4.6V2.1a.6.6 0 0 1 1.2 0v2h.3V1.2a.6.6 0 0 1 1.2 0v2.9h.3V1.6a.6.6 0 0 1 1.2 0v2.6h.3V2.4a.6.6 0 0 1 1.2 0v4.1C7.9 8.4 6.9 9.6 5.3 9.6 3.9 9.6 3.2 8.9 2.5 7.8L1 5.6a.6.6 0 0 1 1-.7z"
      />
    </svg>
  );
}

/** Keeps removed crew around briefly (flagged `removing`) so they can fade out. */
function useDisplayCrew(crew) {
  const [ghosts, setGhosts] = useState([]);
  const prev = useRef(crew);
  const timers = useRef(new Set());
  useEffect(() => {
    const before = prev.current;
    prev.current = crew;
    const ids = new Set(crew.map((c) => c.id));
    const removed = before.filter((c) => !ids.has(c.id)).map((c) => ({ ...c, removing: true }));
    setGhosts((g) => {
      const kept = g.filter((x) => !ids.has(x.id) && !removed.some((r) => r.id === x.id));
      if (!removed.length && kept.length === g.length) return g;
      return [...kept, ...removed];
    });
    if (removed.length) {
      const tm = setTimeout(() => {
        timers.current.delete(tm);
        setGhosts((g) => g.filter((x) => !removed.some((r) => r.id === x.id)));
      }, GHOST_MS);
      timers.current.add(tm);
    }
  }, [crew]);
  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);
  return useMemo(() => {
    if (!ghosts.length) return crew;
    const ids = new Set(crew.map((c) => c.id));
    return [...crew, ...ghosts.filter((g) => !ids.has(g.id))];
  }, [crew, ghosts]);
}

export default function ShipScene({
  phase = 'LOBBY',
  winner = null,
  crew = [],
  seed = 0,
  compact = false,
  labels = true,
  tagProps, // optional (crewMember) => extra props for its name tag; makes tags interactive
  className = '',
  style,
}) {
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const labelEls = useRef(new Map());
  const mood = moodFor(phase, winner);
  const items = useDisplayCrew(crew || []);

  // engine lifetime (layout effect so it exists before the crew sync below)
  useLayoutEffect(() => {
    const engine = new SceneEngine({
      canvas: canvasRef.current,
      root: rootRef.current,
      seed,
      compact,
      mood,
      labelEls: labelEls.current,
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { engineRef.current?.setMood(mood); }, [mood]);
  useEffect(() => { engineRef.current?.setSeed(seed); }, [seed]);
  useEffect(() => { engineRef.current?.setCompact(compact); }, [compact]);
  useLayoutEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.setLabels(labels);
    e.setCrew(items);
  }, [items, labels]);

  return (
    <div ref={rootRef} className={`ss-root ${tagProps ? 'ss-interactive' : ''} ${className}`} style={style}>
      <canvas ref={canvasRef} className="ss-canvas" width={W} height={H} aria-hidden="true" />
      <div className="ss-layer">
        {labels &&
          items.map((c) => (
            <div
              key={c.id}
              {...(tagProps ? tagProps(c) : null)}
              className="ss-tag"
              data-hl={c.highlight ? '1' : '0'}
              data-off={c.offline ? '1' : undefined}
              ref={(el) => {
                const map = labelEls.current;
                map.set(c.id, el);
                return () => {
                  if (map.get(c.id) === el) map.delete(c.id);
                };
              }}
            >
              <span className="ss-tag__dagger">†</span>
              <span className="ss-tag__name">{c.name}</span>
              {c.votes > 0 && c.alive !== false ? (
                <span className="ss-tag__votes" title={`${c.votes}`}>
                  <HandIcon />
                  {c.votes}
                </span>
              ) : null}
            </div>
          ))}
      </div>
    </div>
  );
}
