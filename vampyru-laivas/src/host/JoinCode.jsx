import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { joinUrl } from '../router.js';
import { Modal } from '../ui.jsx';

function useQr(text, ink, paper) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(text, { margin: 1, scale: 12, errorCorrectionLevel: 'M', color: { dark: ink, light: paper } })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => { alive = false; };
  }, [text, ink, paper]);
  return src;
}

/** Big, projector-friendly join code with a QR code overlay. */
export default function JoinCode({ code, compact = false }) {
  const [open, setOpen] = useState(false);
  const url = joinUrl(code);
  const shown = url.replace(/^https?:\/\//, '');
  const qr = useQr(url, '#1f2a2a', '#e4e8d6');
  return (
    <>
      <div className="join-code">
        {!compact && qr && (
          <button className="icon-btn" style={{ width: 52, height: 52, padding: 2 }} onClick={() => setOpen(true)} title="Rodyti QR kodą">
            <img src={qr} alt="" style={{ width: '100%', height: '100%', imageRendering: 'pixelated' }} />
          </button>
        )}
        <span className="code" aria-label={`Žaidimo kodas ${code.split('').join(' ')}`}>{code}</span>
        {!compact && (
          <span className="url">
            <span className="muted small">Prisijunk:</span><br />
            <strong>{shown}</strong>
          </span>
        )}
        {compact && <button className="btn small" onClick={() => setOpen(true)}>QR</button>}
      </div>
      {open && (
        <Modal onClose={() => setOpen(false)} className="frame-double qr-modal">
          <div className="qr-big" onClick={() => setOpen(false)}>
            <h2>Lipkite į laivą!</h2>
            {qr && <img src={qr} alt={`QR kodas: ${url}`} />}
            <div className="code">{code}</div>
            <div>{shown}</div>
          </div>
        </Modal>
      )}
    </>
  );
}
