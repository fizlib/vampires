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

/**
 * QR button in the top bar; opens a big, projector-friendly QR code with the join code and link.
 * `compact`: a small button with the code written on it, for the in-game footer.
 */
export default function JoinCode({ code, compact = false }) {
  const [open, setOpen] = useState(false);
  const url = joinUrl(code);
  const shown = url.replace(/^https?:\/\//, '');
  const qr = useQr(url, '#1f2a2a', '#e4e8d6');
  return (
    <>
      <button
        className={compact ? 'btn small join-btn' : 'icon-btn qr-btn'}
        onClick={() => setOpen(true)}
        title={`Rodyti QR kodą (${code})`}
        aria-label={`Rodyti QR kodą, žaidimo kodas ${code.split('').join(' ')}`}
      >
        {compact ? (
          <>{qr && <img src={qr} alt="" />}{code}</>
        ) : (
          qr ? <img src={qr} alt="" style={{ width: '100%', height: '100%', imageRendering: 'pixelated' }} /> : 'QR'
        )}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} className="frame-double qr-modal">
          <div className="qr-big" onClick={() => setOpen(false)}>
            {qr && <img src={qr} alt={`QR kodas: ${url}`} />}
            <div className="code">{code}</div>
            <div className="url">{shown}</div>
          </div>
        </Modal>
      )}
    </>
  );
}
