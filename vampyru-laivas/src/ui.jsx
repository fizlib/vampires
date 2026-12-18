import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useConnected, useCountdown } from './net.js';
import { clock, errorText } from './lt.js';

// ---------------------------------------------------------------- toasts
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((text, opts = {}) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-3), { id, text, kind: opts.kind || 'info' }]);
    setTimeout(() => dismiss(id), opts.ms || (opts.kind === 'error' ? 4500 : 6500));
  }, [dismiss]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => dismiss(t.id)}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Wraps a server call: shows a toast on failure, returns the result. */
export function useAction() {
  const toast = useToast();
  return useCallback(async (promise) => {
    const res = await promise;
    if (res && !res.ok) toast(errorText(res.error), { kind: 'error' });
    return res;
  }, [toast]);
}

// ---------------------------------------------------------------- bits
export function OfflineBar() {
  const connected = useConnected();
  const [show, setShow] = useState(false);
  useEffect(() => {
    // Don't flash the bar for very short reconnects.
    if (connected) { setShow(false); return undefined; }
    const t = setTimeout(() => setShow(true), 1200);
    return () => clearTimeout(t);
  }, [connected]);
  return show ? <div className="offline-bar">Ryšys nutrūko. Jungiamasi iš naujo…</div> : null;
}

export function Modal({ children, onClose, className = '' }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}>
      <div className={`modal card ${className}`} role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

export function Timer({ timing, className = '' }) {
  const sec = useCountdown(timing);
  if (sec === null) return null;
  const cls = ['timer', className, timing.paused ? 'paused' : '', sec <= 10 && !timing.paused ? 'urgent' : ''].join(' ');
  return (
    <span className={cls} title={timing.paused ? 'Sustabdyta' : 'Liko laiko'} aria-label={`Liko ${sec} sekundžių`}>
      {timing.paused ? '❚❚ ' : ''}{clock(sec)}
    </span>
  );
}

export function ShipMark(props) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" {...props}>
      <path d="M16 4v19M16 5l9 12h-9M16 8l-7 9h7M4 23h24l-3.5 5h-17z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

// Small line icons for buttons, drawn like ShipMark (ink stroke, no fill).
const ICONS = {
  pause: 'M9 7h4v18H9zM19 7h4v18h-4z',
  play: 'M10 6l15 10-15 10z',
  next: 'M7 7l12 9-12 9zM24 7v18',
  nextAll: 'M3 8l10 8-10 8zM13 8l10 8-10 8zM27 8v16',
  sound: 'M5 12h5l7-6v20l-7-6H5zM21 11.5a6 6 0 0 1 0 9M24.5 8a11 11 0 0 1 0 16',
  muted: 'M5 12h5l7-6v20l-7-6H5zM21 12.5l7 7M28 12.5l-7 7',
  // Ship's wheel (settings): rim, hub and eight spokes that end in handles past the rim.
  settings: 'M24 16a8 8 0 1 1-16 0a8 8 0 1 1 16 0M19 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0'
    + 'M16 2.5V13M16 19v10.5M2.5 16H13M19 16h10.5'
    + 'M6.45 6.45l7.43 7.43M18.12 18.12l7.43 7.43M25.55 6.45l-7.43 7.43M13.88 18.12l-7.43 7.43',
};

export function Icon({ name, size = 20 }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" className="icon">
      <path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand"><ShipMark /> Vampyrų laivas</div>
  );
}

export function Loader({ text = 'Keliamos burės…' }) {
  return (
    <div className="loader">
      <svg className="wheel" viewBox="0 0 64 64" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="3">
          <circle cx="32" cy="32" r="16" />
          <circle cx="32" cy="32" r="5" />
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i * Math.PI) / 4;
            return <line key={i} x1={32 + Math.cos(a) * 5} y1={32 + Math.sin(a) * 5} x2={32 + Math.cos(a) * 28} y2={32 + Math.sin(a) * 28} strokeLinecap="round" />;
          })}
        </g>
      </svg>
      <p className="caps">{text}</p>
    </div>
  );
}

export function Stepper({ value, min, max, step = 1, onChange, format = (v) => v, label }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min} aria-label="Mažiau">−</button>
      <output>{format(value)}</output>
      <button type="button" onClick={() => onChange(Math.min(max, value + step))} disabled={value >= max} aria-label="Daugiau">+</button>
    </span>
  );
}

export function Toggle({ checked, onChange, children }) {
  return (
    <label className="toggle">
      <span>{children}</span>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Confirmation dialog helper. */
export function Confirm({ title, text, okText = 'Taip', onOk, onClose }) {
  return (
    <Modal onClose={onClose}>
      <h2 style={{ marginBottom: '0.5rem' }}>{title}</h2>
      {text && <p>{text}</p>}
      <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
        <button className="btn" onClick={onClose}>Atšaukti</button>
        <button className="btn primary" onClick={() => { onOk(); onClose(); }}>{okText}</button>
      </div>
    </Modal>
  );
}
