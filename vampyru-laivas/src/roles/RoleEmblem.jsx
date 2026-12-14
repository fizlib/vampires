// Role emblems for "Vampyrų laivas" — 1-bit engraving style.
// Every mark is drawn in `currentColor` on a transparent ground, so the UI can
// recolour an emblem for any two-tone palette (see theme.js).
import { useId } from 'react';

export const ROLE_KEYS = [
  'Investigator',
  'Lookout',
  'Doctor',
  'Jailor',
  'Citizen',
  'Vampire',
  'Vampire Framer',
  'Jester',
];

const INK = 'currentColor';
const F = { fill: INK, stroke: 'none' }; // solid ink, no outline
const n = (v) => Math.round(v * 10) / 10;

// Bat silhouette (wings spread, eyes cut out), centred on x = 64.
const BAT =
  'M64 51C65 51 66 50 67 49L69.5 42L71 52C73 54 74 56 76 56C82 52 88 46 96 42C100 44 104 48 108 54' +
  'Q99 57 100 72Q92 64 87 79Q80 70 72 76C70 80 68 84 64 86C60 84 58 80 56 76Q48 70 41 79Q36 64 28 72' +
  'Q29 57 20 54C24 48 28 44 32 42C40 46 46 52 52 56C54 56 55 54 57 52L58.5 42L61 49C62 50 63 51 64 51Z' +
  'M60 55.2L62.8 56.6L60.4 57.2ZM68 55.2L65.2 56.6L67.6 57.2Z';

// Small four-point star.
const star = (x, y, r) =>
  `M${x} ${y - r}L${n(x + r * 0.22)} ${n(y - r * 0.22)}L${x + r} ${y}L${n(x + r * 0.22)} ${n(y + r * 0.22)}` +
  `L${x} ${y + r}L${n(x - r * 0.22)} ${n(y + r * 0.22)}L${x - r} ${y}L${n(x - r * 0.22)} ${n(y - r * 0.22)}Z`;

// Sleigh bell: solid ball with a highlight and a slit knocked out (use evenodd).
const bell = (x, y) =>
  `M${x - 5} ${y}a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z` +
  `M${n(x - 2.9)} ${n(y - 1.6)}a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z` +
  `M${x - 3.4} ${y + 1.6}h6.8v1h-6.8Z`;

// Wave crests along a row (engraved sea).
const waves = (y, x0, x1, w = 10) => {
  let d = `M${x0} ${y}`;
  for (let x = x0; x < x1; x += w) d += `q${w / 4} ${-w / 2.6} ${w / 2} 0t${w / 2} 0`;
  return d;
};

// Saw teeth.
const teeth = (x0, x1, y, step = 3, h = 3.4) => {
  let d = `M${x0} ${y}`;
  for (let x = x0; x + step <= x1; x += step) d += `l${step / 2} ${h}l${step / 2} ${-h}`;
  return d;
};

// Watchful rays above the Lookout's eye.
const RAYS = [-158, -138, -116, -90, -64, -42, -22]
  .map((a) => {
    const r = (a * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return `M${n(64 + 31 * c)} ${n(40 + 19 * s)}L${n(64 + 38 * c)} ${n(40 + 25 * s)}`;
  })
  .join('');

// Compass rose for unknown roles.
const ROSE = (() => {
  let solid = '';
  let open = '';
  [1, 3, 5, 7, 0, 2, 4, 6].forEach((i) => {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const R = i % 2 ? 30 : 47;
    const w = i % 2 ? 7 : 10;
    const p = (rad, ang) => `${n(64 + rad * Math.cos(ang))} ${n(64 + rad * Math.sin(ang))}`;
    solid += `M64 64L${p(R, a)}L${p(w, a - Math.PI / 4)}Z`;
    open += `M64 64L${p(R, a)}L${p(w, a + Math.PI / 4)}Z`;
  });
  return { solid, open };
})();

/* ------------------------------------------------------------------ */
/* Emblems. Each receives { id, url } helpers for per-instance ids.    */
/* ------------------------------------------------------------------ */

function Investigator({ id, url }) {
  return (
    <>
      <mask id={id('m')} maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
        <rect width="128" height="128" fill="#fff" />
        <circle cx="47" cy="47" r="23" fill="#000" />
        <path d="M58 58L95 95" stroke="#000" strokeWidth="17" />
      </mask>
      {/* spyglass */}
      <g mask={url('m')}>
        <g transform="translate(64 66) rotate(-40)">
          <path fill={url('h')} stroke="none" d="M-40 0h24v5.5h-24zM-13 0h22v7h-22zM13 0h21v9H13zM37 0h9v11h-9z" />
          <path strokeWidth="2.4" d="M-40 -5.5h24v11h-24zM-13 -7h22v14h-22zM13 -9h21v18H13zM34 -11h12v22H34z" />
          <path {...F} d="M-49 -4.5h9v9h-9zM-17.5 -6.8h4.5v13.6h-4.5zM8.5 -8.8h4.5v17.6h-4.5zM33.5 -12h4v24h-4zM44.5 -12h3.5v24h-3.5z" />
          <path strokeWidth="1.2" d="M-37 -3h18M-10 -4.4h16M16 -6h15" />
        </g>
      </g>
      {/* magnifying glass */}
      <g transform="translate(47 47) rotate(45)">
        <path {...F} d="M17 -5h3.2v10H17zM23.2 -5h3.2v10h-3.2z" />
        <path strokeWidth="1.6" d="M20.2 -4h3v8h-3z" />
        <path
          {...F}
          fillRule="evenodd"
          d="M26.4 -4.4L58 -5.6Q65.5 -5.6 65.5 0Q65.5 5.6 58 5.6L26.4 4.4ZM31 -2.7L57 -3.5L57 -2.3L31 -1.7Z"
        />
      </g>
      <circle cx="47" cy="47" r="17" strokeWidth="5.2" />
      <circle cx="47" cy="47" r="12.6" strokeWidth="1" />
      <path fill={url('d')} stroke="none" d="M59.6 47A12.6 12.6 0 0 1 47 59.6A15 15 0 0 0 59.6 47Z" />
      <path strokeWidth="2.2" d="M37.5 44A10 10 0 0 1 44 37.5" />
    </>
  );
}

function Lookout({ url }) {
  return (
    <>
      {/* the watching eye */}
      <path strokeWidth="2.2" d={RAYS} />
      <path {...F} d="M38 40Q64 15 90 40Q64 22 38 40Z" />
      <path strokeWidth="2.6" d="M38 40Q64 61 90 40" />
      <path {...F} fillRule="evenodd" d="M54 40a10 10 0 1 0 20 0a10 10 0 1 0 -20 0ZM58.2 36a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z" />
      {/* crow's nest, mast and yard */}
      <path fill={url('v')} stroke="none" d="M64 82h3v40h-3zM72 62h11.5l-5.4 18H72z" />
      <path strokeWidth="2.2" d="M61 82v40M67 82v40" />
      <path {...F} d="M41 57h46v4.5H41z" />
      <path strokeWidth="2.6" d="M44.5 61.5L50 80h28l5.5 -18.5" />
      <path strokeWidth="1.3" d="M53.5 62v17M59 62v17M64.5 62v17M70 62v17M47 70.5h34" />
      <path strokeWidth="1.8" d="M50 80L30 116M78 80L98 116M55 80L44 118M73 80L84 118" />
      <path strokeWidth="1.2" d="M42 100l-6.5 0M47 108l-14 0M86 100h6.5M81 108h14M45 92h-5M83 92h5" />
      <path strokeWidth="4.2" d="M22 91H106" />
      <path strokeWidth="1.8" d="M30 93.5q5 6 10 1q5 6 10 1q5 6 10 1M68 95.5q5 6 10 -1q5 6 10 -1q5 6 10 -1" />
    </>
  );
}

const BOTTLE_SIL = 'M56 20H72V44Q82 47 82 60V96Q82 104 74 104H54Q46 104 46 96V60Q46 47 56 44Z';

function Doctor({ id, url }) {
  return (
    <>
      <mask id={id('m')} maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
        <rect width="128" height="128" fill="#fff" />
        <path d={BOTTLE_SIL} fill="#000" stroke="#000" strokeWidth="7" strokeLinejoin="round" />
      </mask>
      {/* surgeon's bow saw, behind */}
      <g mask={url('m')}>
        <g transform="translate(64 68) rotate(-33)">
          <path fill={url('d')} stroke="none" d="M-34 -17H-40Q-46 -17 -46 -10V6Q-46 12 -40.5 12Q-35.5 12 -35.5 6V-1H-34Z" />
          <path strokeWidth="2.2" d="M-34 -17H-40Q-46 -17 -46 -10V6Q-46 12 -40.5 12Q-35.5 12 -35.5 6V-1H-34Z" />
          <path {...F} d="M-35 -18.5h4.4v19h-4.4z" />
          <path strokeWidth="3.8" d="M-31 -14.5H43Q48 -14.5 48 -9.5V2" />
          <path fill={url('d')} stroke="none" d="M-31 -1h79v4.4h-79z" />
          <path strokeWidth="1.6" d="M-31 -1h79v4.4h-79z" />
          <path strokeWidth="1.4" d={teeth(-31, 48, 3.4)} />
          <circle cx="48" cy="-14.5" r="3" {...F} />
        </g>
      </g>
      {/* medicine bottle */}
      <path fill={url('h')} stroke="none" d="M58 23h12v9H58z" />
      <path strokeWidth="2.2" d="M58 32V24Q64 20 70 24V32" />
      <path {...F} d="M55 31.5h18v5.5H55z" />
      <path strokeWidth="2.6" d="M59 37V44Q46 47 46 60V96Q46 104 54 104H74Q82 104 82 96V60Q82 47 69 44V37" />
      <path fill={url('v')} stroke="none" d="M74 49Q81 52 81 60V96Q81 103 75 103H72Q77 100 77 93V61Q77 53 74 49Z" />
      <path strokeWidth="1.4" d="M50.5 60Q50.5 53 57 50.5M50.5 95V97" />
      <path {...F} fillRule="evenodd" d="M50 62h28v30H50ZM61 65.5v23h6v-23ZM53 74v6h22v-6Z" />
    </>
  );
}

// One iron key, hanging from the origin and pointing down (+y).
const KEY =
  'M-2.3 15.5h4.6v38h-4.6ZM-4.2 12.4h8.4v3.4h-8.4ZM-3.6 26h7.2v2.6h-7.2ZM-3 53h6v3h-6Z' +
  'M2 41H13V45H9.5V48H13V53.5H2ZM5 43.5h2v8h-2Z';

function Key({ transform }) {
  return (
    <g transform={transform}>
      <circle cx="0" cy="6.2" r="5.6" strokeWidth="3.4" />
      <path {...F} fillRule="evenodd" d={KEY} />
    </g>
  );
}

function Jailor({ url }) {
  return (
    <>
      {/* hook and chain */}
      <path {...F} d="M60 11h8v3h-8z" />
      <ellipse cx="64" cy="18.5" rx="3.4" ry="5.6" strokeWidth="2.6" />
      {/* key ring and keys */}
      <g transform="translate(64 28) scale(1.06) translate(-64 -28)">
        <Key transform="translate(56.5 38.6) rotate(26) scale(-1 1)" />
        <Key transform="translate(71.5 38.6) rotate(-26)" />
        <Key transform="translate(64 41)" />
        <circle cx="64" cy="28" r="13" strokeWidth="4" />
        <path strokeWidth="1" d="M54.5 21A12 12 0 0 1 61 16.4" />
      </g>
    </>
  );
}

// Rope strands that pass in front of the anchor.
const ROPE_FRONT =
  'M70 22C84 24 90 36 80 44C70 50 56 52 48 56C38 61 40 68 56 66' +
  'M72 64C88 64 92 74 82 79C74 83 58 82 48 86C40 90 39 96 43 102';

function Citizen({ id, url }) {
  return (
    <>
      <mask id={id('m')} maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
        <rect width="128" height="128" fill="#fff" />
        <path d={ROPE_FRONT} stroke="#000" strokeWidth="9.5" fill="none" />
      </mask>
      <g mask={url('m')}>
        {/* ring and stock */}
        <circle cx="64" cy="20" r="6.4" strokeWidth="3.6" />
        <path {...F} d="M37 31.2H91V36.8H37Z" />
        <circle cx="36" cy="34" r="4.2" {...F} />
        <circle cx="92" cy="34" r="4.2" {...F} />
        {/* shank */}
        <path {...F} fillRule="evenodd" d="M60 27H68L69.5 101H58.5ZM61.6 40h1.2v54h-1.2Z" />
        {/* arms, crown and flukes */}
        <path strokeWidth="6.5" d="M28 76Q32 104 64 106Q96 104 100 76" />
        <path {...F} d="M58 104L64 114L70 104ZM26 61L38 81Q31 76 28.5 80.5Q25 78 18.5 84ZM102 61L90 81Q97 76 99.5 80.5Q103 78 109.5 84Z" />
        <path strokeWidth="1.1" d="M32.5 87Q40 101 56 104.5M95.5 87Q88 101 72 104.5" />
      </g>
      {/* rope: front strands, plus the behind-the-shank stubs */}
      <path strokeWidth="4.4" strokeLinecap="butt" strokeDasharray="2.4 1.1" d={ROPE_FRONT} />
      <path strokeWidth="1.3" d="M43 102l-2.5 4.5M43 102l0.5 5M43 102l3 4" />
    </>
  );
}

// Crescent moon: outer circle (58,58) r40 minus inner circle (76,46) r34.
const MOON = 'M56.7 18A40 40 0 1 0 94.4 74.6A34 34 0 0 1 56.7 18Z';

function Vampire({ id, url }) {
  return (
    <>
      <mask id={id('m')} maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
        <rect width="128" height="128" fill="#fff" />
        <path d={BAT} fill="#000" stroke="#000" strokeWidth="6" strokeLinejoin="round" />
      </mask>
      <g mask={url('m')}>
        <path fill={url('d')} stroke="none" d={MOON} />
        <path strokeWidth="2.4" d={MOON} />
        <path strokeWidth="1.8" d={waves(102, 10, 118, 12)} />
        <path strokeWidth="1.3" d={waves(110, 4, 124, 12)} />
      </g>
      <path {...F} d={`${star(94, 26, 5)}${star(104, 43, 3)}${star(82, 33, 2.4)}`} />
      <path {...F} fillRule="evenodd" d={BAT} />
    </>
  );
}

const FACE =
  'M-24 -24C-12 -30 12 -30 24 -24C28 -6 24 12 12 23C6 28 -6 28 -12 23C-24 12 -28 -6 -24 -24Z';
const FACE_T = 'translate(54 68) rotate(-10)';

function VampireFramer({ id, url }) {
  return (
    <>
      <clipPath id={id('k')}>
        <path d={FACE} />
      </clipPath>
      <mask id={id('m')} maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
        <rect width="128" height="128" fill="#fff" />
        <path transform={FACE_T} d={FACE} fill="#000" stroke="#000" strokeWidth="7" />
      </mask>
      {/* forger's quill, behind */}
      <g mask={url('m')}>
        <g transform="translate(92 66) rotate(-72)">
          <path fill={url('d')} stroke="none" d="M-6 0C4 -7 22 -12 42 -3L36 0Z" />
          <path strokeWidth="2.2" d="M-6 0C4 -7 22 -12 42 -3L36 0C26 7 10 7 2 1ZM-36 0H38" />
          <path strokeWidth="1.4" d="M8 -7l4 3M24 -8l3 4M16 5l3 -3" />
          <path {...F} fillRule="evenodd" d="M-42 0L-32 -2.8H-27V2.8H-32ZM-39 -0.4h6v0.8h-6Z" />
        </g>
        <path {...F} d="M79 110q-3 5 0 7q3 -2 0 -7Z" />
      </g>
      {/* the false face */}
      <g transform={FACE_T}>
        <g clipPath={url('k')}>
          <path fill={url('d')} stroke="none" d="M9 -32h24v64H9z" />
        </g>
        <path strokeWidth="2.6" d={FACE} />
        <path strokeWidth="1.6" d="M-25 -17C-32 -19 -34 -12 -39 -14M-25.5 -13C-30 -9 -31 -3 -35 -1" />
        <path strokeWidth="1.6" d="M25 -17C29 -19 31 -15 34 -16M25.5 -13C28 -11 29 -8 32 -7" />
        <path {...F} d="M-19 -9Q-11 -16 -3 -8Q-11 -5 -19 -9ZM19 -9Q11 -16 3 -8Q11 -5 19 -9Z" />
        <path strokeWidth="3" d="M-21 -16Q-12 -22 -3 -15M3 -17Q12 -25 22 -20" />
        <path strokeWidth="1.6" d="M0 -5Q3 2 -1 6" />
        <path
          {...F}
          fillRule="evenodd"
          d="M-13 9Q0 17 14 6Q6 28 -13 9ZM-4.6 12.1L-2.4 16.2L-0.6 12.7ZM2.4 12L4.4 16.2L6.4 11.2Z"
        />
      </g>
      {/* small bat seal */}
      <path {...F} fillRule="evenodd" transform="translate(46 27) scale(0.34) translate(-64 -64)" d={BAT} />
    </>
  );
}

function Jester({ url }) {
  const L = 'M52 72C44 44 26 38 16 56C28 50 36 62 38 78Z';
  const R = 'M76 72C84 44 102 38 112 56C100 50 92 62 90 78Z';
  return (
    <>
      {/* side points (motley hatch) and centre point (solid) */}
      <path fill={url('d')} stroke="none" d={L + R} />
      <path strokeWidth="2.3" d={L + R} />
      <path {...F} d="M54 74C51 52 55 32 70 21C66 35 72 54 74 74Z" />
      <path {...F} fillRule="evenodd" d={bell(16, 62) + bell(112, 62) + bell(75, 17)} />
      {/* band with diamonds */}
      <path strokeWidth="2.3" d="M34 78Q64 68 94 78V88Q64 78 34 88Z" />
      <path {...F} d="M40 76.9l4.5 4.3l-4.5 4.3l-4.5 -4.3ZM64 73.7l4.5 4.3l-4.5 4.3l-4.5 -4.3ZM88 76.9l4.5 4.3l-4.5 4.3l-4.5 -4.3Z" />
      <path strokeWidth="1.4" d="M52 74.6l4.3 4.1l-4.3 4.1l-4.3 -4.1ZM76 74.6l4.3 4.1l-4.3 4.1l-4.3 -4.1Z" />
      {/* grinning face */}
      <path fill={url('v')} stroke="none" d="M78 86Q86 87 86 90Q85 108 70 112Q80 104 78 86Z" />
      <path strokeWidth="2.3" d="M40 87Q39 112 64 114Q89 112 88 87" />
      <path strokeWidth="2.6" d="M47 96q4.5 -5 9 0M72 96q4.5 -5 9 0" />
      <path {...F} d="M47 101Q64 116 81 101Q64 107 47 101Z" />
      <path strokeWidth="1.3" d="M44 99q-2 3 1 5M84 99q2 3 -1 5" />
    </>
  );
}

function Fallback() {
  return (
    <>
      <circle cx="64" cy="64" r="24" strokeWidth="1.2" />
      <circle cx="64" cy="64" r="40" strokeWidth="1.6" strokeDasharray="0 3.1416" />
      <path {...F} d={ROSE.solid} />
      <path strokeWidth="1.5" d={ROSE.open} fill="none" />
      <circle cx="64" cy="64" r="3" {...F} />
    </>
  );
}

const EMBLEMS = {
  Investigator,
  Lookout,
  Doctor,
  Jailor,
  Citizen,
  Vampire,
  'Vampire Framer': VampireFramer,
  Jester,
};

export default function RoleEmblem({ role, size = 96, className = '', title = '' }) {
  const uid = 'emb' + useId().replace(/[^A-Za-z0-9_-]/g, '');
  const id = (k) => uid + k;
  const url = (k) => `url(#${uid}${k})`;
  const Emblem = EMBLEMS[role] || Fallback;
  const line = (k, extra) => (
    <pattern id={id(k)} width="3" height="3" patternUnits="userSpaceOnUse" {...extra}>
      <path d="M-1 1.5H4" stroke={INK} strokeWidth="1.05" />
    </pattern>
  );

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      className={className || undefined}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      <defs>
        {line('h')}
        {line('v', { patternTransform: 'rotate(90)' })}
        {line('d', { patternTransform: 'rotate(45)' })}
        {line('b', { patternTransform: 'rotate(-45)' })}
        <pattern id={id('x')} width="3.4" height="3.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M-1 1.7H4.4M1.7 -1V4.4" stroke={INK} strokeWidth="0.9" />
        </pattern>
        <clipPath id={id('c')}>
          <circle cx="64" cy="64" r="54" />
        </clipPath>
      </defs>
      <g fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <g clipPath={url('c')}>
          <Emblem id={id} url={url} />
        </g>
        {/* stamped seal frame: heavy ring, beading, fine inner ring */}
        <circle cx="64" cy="64" r="61.2" strokeWidth="2.6" />
        <circle cx="64" cy="64" r="57.8" strokeWidth="2.3" strokeDasharray="0 4.5396" />
        <circle cx="64" cy="64" r="54.6" strokeWidth="1.3" />
      </g>
    </svg>
  );
}
