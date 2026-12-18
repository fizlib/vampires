import React, { useEffect, useRef, useState } from 'react';
import { dayName, shortDay } from './api.js';

// One measure per day as columns (one series, so no legend: the card title names it).
// Hover a day for all of its numbers; the table under the chart has every value.

const H = 220;
const PAD = { top: 18, right: 8, bottom: 26, left: 34 };

function niceMax(v) {
  if (v <= 4) return Math.max(1, v);
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

/** Column with a 4px rounded top and a square base. */
function colPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export default function DayChart({ days, metric, metrics }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = days.map((d) => d[metric] || 0);
  const peak = Math.max(0, ...values);
  const max = niceMax(peak);
  const ticks = max <= 5 ? Array.from({ length: max + 1 }, (_, i) => i) : max % 2 === 0 ? [0, max / 2, max] : [0, max];
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / days.length;
  const barW = Math.max(2, Math.min(24, band - 2));
  const y = (v) => PAD.top + plotH - (v / max) * plotH;
  const peakIdx = peak > 0 ? values.lastIndexOf(peak) : -1;
  // Date labels: about one per 60px, always including the last day.
  const every = Math.max(1, Math.ceil(60 / band));
  const showLabel = (i) => (days.length - 1 - i) % every === 0;

  const tip = hover !== null ? days[hover] : null;
  const tipLeft = hover !== null ? PAD.left + band * hover + band / 2 : 0;

  return (
    <div className="adm-chart" ref={wrap}>
      <svg width={width} height={H} role="img" aria-label={`${metrics.find((m) => m.key === metric).label} per dieną`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="adm-grid" />
            <text x={PAD.left - 8} y={y(t)} className="adm-axis" textAnchor="end" dominantBaseline="middle">{t}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const v = values[i];
          const x = PAD.left + band * i + (band - barW) / 2;
          const h = (v / max) * plotH;
          return (
            <g key={d.date}>
              {v > 0 && <path d={colPath(x, y(v), barW, h)} className={`adm-bar ${hover !== null && hover !== i ? 'adm-dim' : ''}`} />}
              {i === peakIdx && hover === null && (
                <text x={x + barW / 2} y={y(v) - 6} className="adm-axis adm-peak" textAnchor="middle">{v}</text>
              )}
              {showLabel(i) && (
                <text x={PAD.left + band * i + band / 2} y={H - 8} className="adm-axis" textAnchor="middle">{shortDay(d.date)}</text>
              )}
              {/* Hit target: the whole day's column, taller and wider than the bar. */}
              <rect x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      {tip && (
        <div className={`adm-tip ${tipLeft > width * 0.66 ? 'adm-tip-left' : ''}`} style={{ left: tipLeft }}>
          <div className="adm-tip-day">{dayName(tip.date)}</div>
          {metrics.map((m) => (
            <div key={m.key} className={m.key === metric ? 'adm-on' : ''}>
              <span>{m.label}</span><b>{tip[m.key]}</b>
            </div>
          ))}
          <div><span>Apsilankymai</span><b>{tip.visits}</b></div>
        </div>
      )}
    </div>
  );
}
