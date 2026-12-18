import React, { useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { joinUrl } from '../router.js';
import { Modal } from '../ui.jsx';

/**
 * The QR code drawn in ink on a see-through background, so it takes the colours of the
 * current mood like everything else. Every mood has dark ink on light paper, so the code
 * always scans.
 */
function QrMark({ text, margin = 0, label, className }) {
  const { d, size } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const n = modules.size;
    let path = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!modules.get(y, x)) continue;
        let w = 1;
        while (x + w < n && modules.get(y, x + w)) w++;
        path += `M${x} ${y}h${w}v1h-${w}z`;
        x += w - 1;
      }
    }
    return { d: path, size: n };
  }, [text]);
  const full = size + 2 * margin;
  return (
    <svg
      className={className}
      viewBox={`${-margin} ${-margin} ${full} ${full}`}
      shapeRendering="crispEdges"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={d} fill="currentColor" />
    </svg>
  );
}

/**
 * QR button in the top bar; opens a big, projector-friendly QR code with the join code and link.
 * `compact`: a small button with the code written on it, for the in-game footer.
 */
export default function JoinCode({ code, compact = false }) {
  const [open, setOpen] = useState(false);
  const url = joinUrl(code);
  const shown = url.replace(/^https?:\/\//, '');
  return (
    <>
      <button
        className={compact ? 'btn small join-btn' : 'icon-btn qr-btn'}
        onClick={() => setOpen(true)}
        title={`Rodyti QR kodą (${code})`}
        aria-label={`Rodyti QR kodą, žaidimo kodas ${code.split('').join(' ')}`}
      >
        <QrMark text={url} />
        {compact && code}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} className="frame-double qr-modal">
          <div className="qr-big" onClick={() => setOpen(false)}>
            <QrMark text={url} margin={2} label={`QR kodas: ${url}`} />
            <div className="code">{code}</div>
            <div className="url">{shown}</div>
          </div>
        </Modal>
      )}
    </>
  );
}
