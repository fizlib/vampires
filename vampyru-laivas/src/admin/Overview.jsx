import React, { useState } from 'react';
import { useApi, adminError, dayName, shortDay } from './api.js';
import { Link } from './Link.jsx';
import DayChart from './DayChart.jsx';

const METRICS = [
  { key: 'visitors', label: 'Lankytojai', hint: 'Skirtingi įrenginiai per dieną' },
  { key: 'games', label: 'Žaidimai', hint: 'Sužaisti laivų žaidimai' },
  { key: 'players', label: 'Žaidėjai', hint: 'Skirtingi žaidėjai per dieną' },
];
const RANGES = [7, 30, 90];

export default function Overview() {
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState('visitors');
  const { data, error, loading, reload } = useApi(`/stats?days=${days}`);

  if (error) return <Failed error={error} onRetry={reload} />;
  if (!data) return <p className="adm-muted">Kraunama…</p>;

  const list = data.days;
  const today = list[list.length - 1];
  const yesterday = list[list.length - 2];
  const m = METRICS.find((x) => x.key === metric);

  return (
    <div className={`adm-stack ${loading ? 'adm-loading' : ''}`}>
      <div className="adm-head">
        <h1>Apžvalga</h1>
        <button type="button" className="adm-btn adm-ghost" onClick={reload}>Atnaujinti</button>
      </div>

      {data.live && <LiveLine live={data.live} />}

      <section className="adm-tiles" aria-label="Šiandien">
        <Tile label="Lankytojai šiandien" value={today.visitors} sub={yesterday && `Vakar: ${yesterday.visitors}`} />
        <Tile label="Apsilankymai šiandien" value={today.visits} sub={yesterday && `Vakar: ${yesterday.visits}`} />
        <Tile label="Žaidimai šiandien" value={today.games} sub={yesterday && `Vakar: ${yesterday.games}`} />
        <Tile label="Žaidėjai šiandien" value={today.players} sub={yesterday && `Vakar: ${yesterday.players}`} />
      </section>

      <section className="adm-card">
        <div className="adm-card-head">
          <div>
            <h2>{m.label}</h2>
            <p className="adm-muted adm-small">{m.hint}, paskutinės {days} d.</p>
          </div>
          <div className="adm-controls">
            <Seg value={metric} onChange={setMetric} options={METRICS.map((x) => [x.key, x.label])} label="Rodiklis" />
            <Seg value={days} onChange={setDays} options={RANGES.map((r) => [r, `${r} d.`])} label="Laikotarpis" />
          </div>
        </div>
        <DayChart days={list} metric={metric} metrics={METRICS} />
      </section>

      <section className="adm-card">
        <div className="adm-card-head">
          <h2>Pagal dienas</h2>
          <p className="adm-muted adm-small">
            Iš viso nuo {shortDay(data.allTime.since)}: žaidimų {data.allTime.games}, apsilankymų {data.allTime.visits}
          </p>
        </div>
        <DayTable days={list} />
      </section>
    </div>
  );
}

function LiveLine({ live }) {
  const busy = live.ships > 0 || live.players > 0;
  return (
    <div className={`adm-live ${busy ? 'adm-busy' : ''}`}>
      <span className="adm-dot" aria-hidden="true" />
      <strong>Dabar</strong>
      {busy ? (
        <>
          <span>Laivų jūroje: <b>{live.ships}</b></span>
          <span>Prisijungusių žaidėjų: <b>{live.players}</b></span>
          <span>Atvirų žaidimų: <b>{live.voyages}</b></span>
        </>
      ) : (
        <span className="adm-muted">Niekas nežaidžia.</span>
      )}
    </div>
  );
}

function Tile({ label, value, sub }) {
  return (
    <div className="adm-tile">
      <span className="adm-tile-label">{label}</span>
      <span className="adm-tile-value">{value.toLocaleString('lt-LT')}</span>
      {sub && <span className="adm-tile-sub">{sub}</span>}
    </div>
  );
}

export function Seg({ value, onChange, options, label }) {
  return (
    <div className="adm-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" className={v === value ? 'adm-on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

function DayTable({ days }) {
  const rows = days.slice().reverse();
  return (
    <div className="adm-table-wrap">
      <table className="adm-table">
        <thead>
          <tr>
            <th>Diena</th>
            <th className="adm-num" title="Skirtingi įrenginiai">Lankytojai</th>
            <th className="adm-num" title="Kiek kartų atidarytas puslapis">Apsilankymai</th>
            <th className="adm-num" title="Kiek kartų vedėjas sukūrė žaidimą">Kodai</th>
            <th className="adm-num" title="Sužaisti laivų žaidimai">Žaidimai</th>
            <th className="adm-num" title="Žaidimai, kurie baigėsi pergale">Baigti</th>
            <th className="adm-num" title="Skirtingi žaidėjai">Žaidėjai</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const empty = !d.visits && !d.games && !d.voyages;
            return (
              <tr key={d.date} className={empty ? 'adm-empty-row' : ''}>
                <td>{d.games ? <Link to={`/admin/zaidimai/${d.date}`}>{dayName(d.date)}</Link> : dayName(d.date)}</td>
                <td className="adm-num">{d.visitors}</td>
                <td className="adm-num">{d.visits}</td>
                <td className="adm-num">{d.voyages}</td>
                <td className="adm-num">{d.games}</td>
                <td className="adm-num">{d.finished}</td>
                <td className="adm-num">{d.players}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Failed({ error, onRetry }) {
  return (
    <div className="adm-card adm-failed">
      <p>{adminError(error)}</p>
      {onRetry && <button type="button" className="adm-btn" onClick={onRetry}>Bandyti dar kartą</button>}
    </div>
  );
}
