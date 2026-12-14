// The ship: a seeded design (class, sail pattern, trim, gun ports, pennants...) and
// a per-frame draw into the Raster. Everything is in ship-local coordinates:
// origin = hull centre at the waterline, +x towards the stern (right), +y down.
// The bow points left: the ship is sailing right-to-left, wind from astern.
//
// Three classes give each ship of a fleet its own silhouette: a three-masted
// frigate, a two-masted brig with a big gaff mainsail, and a high-castled galleon
// with a lateen mizzen and a spritsail under the bowsprit.
//
// Engraving: ship shaders tag each pixel as "on a hatch line" or "between lines"
// (albedo + HL_LINE / HL_GAP) in ship space, so the hatching follows the sheer of
// the hull and the belly of each sail and rolls with the ship instead of being
// fixed to screen rows.
import { mulberry32 } from './rng.js';
import { SIN, SIN_N, SIN_MASK } from './tables.js';
import { MAT_WOOD, MAT_SAIL, MAT_INK, MAT_GLOW, MAT_PAPER, MAT_BAND } from './raster.js';

/** Albedo offsets: hatch phase decided in ship space (decoded by the compositor). */
export const HL_LINE = 10;
export const HL_GAP = 20;

// ---------------------------------------------------------------------------
// Ship classes (base geometry; the seed varies the details)
// ---------------------------------------------------------------------------
// decks: [x0, x1, y] from bow to stern (y before sheer)
// masts: x, lower-mast top, topmast top, truck; sails per tier [yardY, footY, headW, footW]
// jibs: [mast, headY, tackX, tackY, clewX, clewY]
const CLASSES = [
  {
    kind: 'frigate',
    bow: -133, stern: 129,
    decks: [[-133, -99, -21], [-99, 58, -16], [58, 100, -22], [100, 129, -27]],
    sheer: 2.4, sheerC: -20, sheerHalf: 150,
    crew: [-121, 96],
    masts: [
      { x: -76, top1: -64, top2: -98, truck: -146, sails: [[-60, -33, 64, 74], [-95, -66, 54, 64], [-121, -99, 40, 50], [-140, -124, 28, 38]] },
      { x: 4, top1: -70, top2: -104, truck: -166, sails: [[-67, -34, 72, 82], [-101, -72, 60, 70], [-128, -105, 44, 56], [-149, -131, 32, 42]] },
      { x: 82, top1: -62, top2: -92, truck: -128, sails: [null, [-89, -64, 44, 54], [-112, -92, 32, 42], [-126, -114, 22, 30]], furled: -58, furledW: 46 },
    ],
    gaff: { mast: 2, throatY: -80, peak: [122, -96], clew: [127, -37], tackY: -36 },
    bowsprit: [-116, -20, -174, -42], jibboom: [-158, -37, -190, -48],
    jibs: [[0, -62, -128, -25, -97, -34], [0, -97, -162, -38, -118, -45], [0, -132, -186, -47, -138, -58]],
    ports: { q: -10.5, x0: -98, x1: 96, min: 9, max: 12 },
    head: 'figure', sternKind: 'gallery',
    pennants: [1], ensign: [131, -29, 136, -50],
    railSpots: [-46, 34, -110, 80],
  },
  {
    kind: 'brig',
    bow: -128, stern: 122,
    decks: [[-128, 68, -15], [68, 122, -20]],
    sheer: 3, sheerC: -10, sheerHalf: 140,
    crew: [-114, 104],
    masts: [
      { x: -58, top1: -66, top2: -100, truck: -152, sails: [[-62, -31, 70, 80], [-97, -68, 60, 70], [-124, -101, 44, 54], [-145, -128, 32, 40]] },
      { x: 30, top1: -72, top2: -106, truck: -168, sails: [null, [-103, -74, 64, 74], [-130, -107, 46, 58], [-152, -134, 34, 44]], furled: -68, furledW: 66 },
    ],
    gaff: { mast: 1, throatY: -70, peak: [94, -94], clew: [130, -39], tackY: -38 },
    bowsprit: [-112, -17, -170, -40], jibboom: [-154, -35, -188, -47],
    jibs: [[0, -64, -124, -22, -94, -32], [0, -98, -158, -36, -114, -43], [0, -130, -184, -46, -134, -56]],
    ports: { q: -9.5, x0: -96, x1: 92, min: 6, max: 8 },
    head: 'figure', sternKind: 'transom',
    pennants: [1], ensign: [124, -23, 129, -45],
    railSpots: [-40, 44, -100, 92],
  },
  {
    kind: 'galleon',
    bow: -122, stern: 118,
    decks: [[-122, -84, -26], [-84, 34, -17], [34, 80, -26], [80, 118, -35]],
    sheer: 3.2, sheerC: -20, sheerHalf: 140,
    crew: [-110, 74],
    masts: [
      { x: -62, top1: -64, top2: -96, truck: -128, sails: [[-60, -38, 62, 74], [-92, -66, 48, 58], [-113, -97, 30, 38]] },
      { x: 0, top1: -72, top2: -108, truck: -150, sails: [[-68, -37, 78, 90], [-104, -75, 60, 72], [-130, -111, 38, 46]] },
      { x: 62, top1: -60, top2: -86, truck: -112, sails: [] },
    ],
    lateen: { a: [30, -41], b: [102, -114], clew: [106, -44] },
    bowsprit: [-108, -27, -170, -62],
    spritsail: [-150, -49, -31, 26, 34],
    jibs: [],
    ports: { q: -10.5, x0: -80, x1: 72, min: 7, max: 9 },
    head: 'beak', sternKind: 'castle',
    pennants: [0, 1, 2], ensign: [120, -38, 125, -62],
    railSpots: [-30, 20, -100, 60],
  },
];

// ---------------------------------------------------------------------------
// Seeded design
// ---------------------------------------------------------------------------
export function buildShip(seed) {
  const r = mulberry32((seed | 0) * 7919 + 101);
  const pick = (n) => Math.floor(r() * n);
  const C = CLASSES[((seed | 0) % 3 + 3) % 3];
  const hs = 0.97 + r() * 0.06; // rig height variation
  const sy = (y) => Math.round(y * hs);
  const d = {
    seed,
    kind: C.kind,
    bow: C.bow,
    stern: C.stern,
    decks: C.decks,
    sheer: C.sheer, sheerC: C.sheerC, sheerInv: 1 / C.sheerHalf,
    crewX0: C.crew[0],
    crewX1: C.crew[1],
    masts: C.masts.map((m) => ({
      ...m,
      top1: sy(m.top1), top2: sy(m.top2), truck: sy(m.truck),
      furled: m.furled ? sy(m.furled) : 0,
      sails: m.sails.map((s) => (s ? [sy(s[0]), sy(s[1]), s[2], s[3]] : null)),
    })),
    gaff: C.gaff ? { ...C.gaff, throatY: sy(C.gaff.throatY), peak: [C.gaff.peak[0], sy(C.gaff.peak[1])] } : null,
    lateen: C.lateen ? { ...C.lateen, b: [C.lateen.b[0], sy(C.lateen.b[1])] } : null,
    bowsprit: C.bowsprit,
    jibboom: C.jibboom || null,
    jibs: C.jibs.map((j) => [j[0], sy(j[1]), j[2], j[3], j[4], j[5]]),
    spritsail: C.spritsail || null,
    spritTop: C.spritTop || null,
    head: C.head,
    sternKind: C.sternKind,
    ensignPos: C.ensign,
    pennantMasts: C.pennants,
    ports: C.ports.min + pick(C.ports.max - C.ports.min + 1),
    portQ: C.ports.q, portX0: C.ports.x0, portX1: C.ports.x1,
    trim: pick(3), // 0 chequered gun band, 1 dark hull + thin stripe, 2 double band
    royals: r() < 0.6, // extra top tier of square sails
    sailPattern: pick(5), // 0 plain, 1 striped, 2 reinforcing band, 3 emblem, 4 patched
    pennant: pick(4), // 0 streamer, 1 swallowtail, 2 striped flag, 3 long double streamer
    ensign: pick(3),
    lanterns: 1 + pick(3),
    patchSeed: Math.floor(r() * 1e6),
    seam: 3 + pick(2),
    shrouds: true,
  };
  if (d.kind === 'galleon') d.royals = false;
  // bow / stern at the waterline (for the bow wave and the wake)
  d.stemX = d.bow + 11;
  d.sternWL = d.stern - 14;
  // highest deck the crew stands on: name labels float above it
  let top = 0;
  for (let x = d.crewX0; x <= d.crewX1; x += 2) top = Math.min(top, deckY(d, x));
  d.labelDeck = top;
  // lanterns: stern lantern(s), then rail lanterns
  const st = d.stern;
  const sternTop = deckY(d, st - 2);
  d.lanternPos = d.kind === 'galleon'
    ? [[st - 18, deckY(d, st - 18), 1], [st - 9, deckY(d, st - 9), 1], [st - 1, sternTop, 1]]
    : [[st - 2, sternTop, 1]];
  for (let i = 0; i < d.lanterns; i++) {
    const x = C.railSpots[i];
    d.lanternPos.push([x, deckY(d, x), 0]);
  }
  buildHull(d);
  return d;
}

/** Upward curve of the decks towards bow and stern. */
export function sheerAt(d, x) {
  const u = (x - d.sheerC) * d.sheerInv;
  return d.sheer * u * u;
}

/** Deck height (local y of the planks crew stand on) at local x. */
export function deckY(d, x) {
  const D = d.decks;
  let y = D[D.length - 1][2];
  for (let i = 0; i < D.length; i++) {
    if (x < D[i][1]) { y = D[i][2]; break; }
  }
  return y - sheerAt(d, x);
}

/** Hull outline: decks along the top (with sheer), raked stern, curved stem. */
function buildHull(d) {
  const pts = [];
  for (const [x0, x1, y] of d.decks) {
    const steps = Math.max(1, Math.round((x1 - x0) / 12));
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      pts.push([x, y - sheerAt(d, x)]);
    }
  }
  const st = d.stern;
  const yT = pts[pts.length - 1][1];
  const tall = d.sternKind === 'castle';
  // stern: taffrail overhang, transom, the counter sweeping in to the waterline
  pts.push([st + 2, yT + 2], [st + 1, yT * (tall ? 0.45 : 0.55)], [st - 3, -7], [st - 8, -3], [st - 14, 0], [st - 18, 6], [st - 22, 10]);
  // keel, then the stem rising with a forward rake
  const b = d.bow;
  pts.push([b + 30, 10], [b + 19, 5], [b + 11, 0], [b + 5, -5], [b + 1.5, -11], [b + 0.2, -16]);
  d.hullX = new Float32Array(pts.map((p) => p[0]));
  d.hullY = new Float32Array(pts.map((p) => p[1]));
  d.hullN = pts.length;
}

// scratch polygon buffers (shared; rendering is synchronous)
const PX = new Float32Array(96);
const PY = new Float32Array(96);

// ---------------------------------------------------------------------------
// Shaders (albedo in ship space). Negative return = engraved ink detail.
// ---------------------------------------------------------------------------
const SP = {
  x0: 0, iw: 1, y0: 0, ih: 1, pattern: 0, seam: 4, emblem: 0, ex: 0, ey: 0, er: 0,
  seed: 0, sag: 0, bulge: 0, mx: 0, hw: 1, slope: 0, dim: 0,
};
const HS = { d: null, trim: 0, castle: false, bow: 0, stern: 0 };

function patchAt(a, b, seed) {
  let h = Math.imul(a * 374761393 + b * 668265263 + seed, 1274126177);
  h ^= h >>> 13;
  return (h >>> 0) % 13 === 0;
}

const HALF = SIN_N >> 1; // SIN index of half a turn: SIN[(s * HALF) | 0] = sin(PI * s)

function sailShader(lx, ly) {
  const u = (lx - SP.x0) * SP.iw;
  const v = (ly - SP.y0) * SP.ih;
  const su = u < 0 ? 0 : u > 1 ? 1 : u;
  const sv = v < 0 ? 0 : v > 1 ? 1 : v;
  const arch = SIN[(su * HALF) | 0];
  // hatch lines curve with the sag of the foot, more strongly lower down
  const hc = (ly - SP.sag * arch * sv + 300) | 0;
  const line = hc % 3 === 0;
  // Bright canvas: the belly catches the light, the leeward leech turns into
  // shade, with a shadow band under the yard and a roll of shade along the foot.
  let a = 1.32 - SP.dim;
  if (u > 0.56) a -= (u - 0.56) * 1.55;
  if (u < 0.07) a -= (0.07 - u) * 4;
  if (v < 0.17) a -= (0.17 - v) * 3.4;
  if (v > 0.88) a -= (v - 0.88) * 3;
  // cloth seams run down the sail and bow outwards with the belly
  const sx = lx - SP.x0 + (su - 0.5) * SP.bulge * SIN[(sv * HALF) | 0] + 120;
  const sxi = sx | 0;
  if (a < 1.1 && sxi % SP.seam === 0) a -= 0.24;
  // reef band: a dotted row of reef points under the yard
  const dy = ly - SP.y0;
  if (dy > 3 && dy < 4 && ((lx + 300) | 0) % 3 === 0) return -1;
  switch (SP.pattern) {
    case 1: // striped canvas: every other cloth engraved with fine vertical lines
      if (((sxi / 6) | 0) & 1) {
        if ((sxi & 1) === 0) return -1;
        return a - 0.2 + HL_GAP; // no cross-hatching inside a stripe
      }
      break;
    case 2: // a darker reinforcing band across the middle of each sail
      if (v > 0.42 && v < 0.58) a -= 0.48;
      if ((v > 0.415 && v < 0.43) || (v > 0.575 && v < 0.59)) return -1;
      break;
    case 3:
      if (SP.emblem) {
        const ex = lx - SP.ex;
        const ey = ly - SP.ey;
        const d2 = ex * ex + ey * ey;
        const r = SP.er;
        if (d2 < (r + 0.7) * (r + 0.7) && d2 > (r - 0.7) * (r - 0.7)) return -1;
        if (d2 < r * r && (Math.abs(ex) < 0.6 || Math.abs(ey) < 0.6)) return -1;
      }
      break;
    case 4: { // weathered canvas with a few patches
      const px = (sxi / 7) | 0;
      const lyi = (ly + 300) | 0;
      const py = (lyi / 6) | 0;
      if (patchAt(px, py, SP.seed)) {
        const fx = sxi - px * 7;
        const fy = lyi - py * 6;
        if (fx === 0 || fx === 6 || fy === 0 || fy === 5) return -1;
        a -= 0.6;
      }
      break;
    }
    default:
  }
  return a + (line ? HL_LINE : HL_GAP);
}

function jibShader(lx, ly) {
  const u = (lx - SP.x0) * SP.iw;
  let a = 1.28 - Math.abs(u - 0.55) * 0.9;
  // hatching runs parallel to the foot; seams parallel to the leech
  const line = ((ly - lx * SP.slope + 600) | 0) % 3 === 0;
  if (a < 1.12 && ((lx + ly * 0.6 + 400) | 0) % SP.seam === 0) a -= 0.2;
  return a + (line ? HL_LINE : HL_GAP);
}

function mastShader(lx) {
  // a dark spar with a single lit column on its weather side
  const u = (lx - SP.mx) / SP.hw; // -1..1 across the spar
  if (u < -0.35) return 1.15 + HL_GAP;
  if (u < 0.2) return 0.42 + HL_GAP;
  return -1;
}

function hullShader(lx, ly) {
  const d = HS.d;
  const s = (lx - d.sheerC) * d.sheerInv;
  const q = ly + d.sheer * s * s; // height in "sheer space": lines follow the decks
  const qq = (q + 300) | 0;
  let line = false;
  let a;
  if (q > -4) a = 0.04; // lower hull: near-solid ink
  else if (q > -6) return -1; // main wale
  else { a = 0.3; line = qq % 6 === 0; } // dark topsides with a faint plank line
  // painted bands with crisp engraved edges
  const t = HS.trim;
  if (t === 0 || t === 2) {
    if (q > -13 && q < -8) {
      if (q < -12.2 || q > -8.8) return -1;
      a = 1.0; line = false;
    }
  } else if (q > -14.6 && q < -13.4) { a = 1.0; line = false; }
  if (t === 2 && q > -20 && q < -17) {
    if (q < -19.2) return -1;
    a = 1.0; line = false;
  }
  if (HS.castle && q > -32 && q < -28) {
    if (q < -31.2 || q > -28.8) return -1;
    a = 0.95; line = false;
  }
  // the rounded bow catches the light: engraved highlight strokes along the sheer
  if (a < 0.5) {
    const fb = lx - HS.bow;
    if (fb < 10 && fb > 1.5 && qq % 3 === 0 && fb < 4 + ((qq / 3) | 0) % 3 * 3) { a = 0.42; line = true; }
  }
  return a + (line ? HL_LINE : HL_GAP);
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------
function outline(R, n, from, to, mat) {
  // ink lines along polygon edges from index `from` to `to` (wrapping)
  for (let k = from; k !== to; k = (k + 1) % n) {
    const j = (k + 1) % n;
    R.line(PX[k], PY[k], PX[j], PY[j], mat, 0);
  }
}

/** Build a billowing square-sail polygon into PX/PY; returns point count. */
function squareSail(xc, yt, yb, wt, wb, bulge, sag, ripple) {
  let n = 0;
  const xl = xc - wt / 2;
  const xr = xc + wt / 2;
  const bl = xc - wb / 2;
  const br = xc + wb / 2;
  PX[n] = xl; PY[n++] = yt;
  PX[n] = xr; PY[n++] = yt;
  for (let i = 1; i < 8; i++) {
    const s = i / 8;
    PX[n] = xr + (br - xr) * s + bulge * Math.sin(Math.PI * s) + ripple * Math.sin(Math.PI * 2 * s);
    PY[n++] = yt + (yb - yt) * s;
  }
  PX[n] = br; PY[n++] = yb;
  for (let i = 1; i < 10; i++) {
    const s = i / 10;
    PX[n] = br + (bl - br) * s;
    PY[n++] = yb + sag * Math.sin(Math.PI * s);
  }
  PX[n] = bl; PY[n++] = yb;
  for (let i = 1; i < 8; i++) {
    const s = i / 8;
    PX[n] = bl + (xl - bl) * s - bulge * 0.6 * Math.sin(Math.PI * s);
    PY[n++] = yb + (yt - yb) * s;
  }
  return n;
}

function drawMast(R, d, m) {
  const deck = deckY(d, m.x);
  // lower mast (5 px), topmast (3 px), topgallant (1 px) with tops & crosstrees
  SP.mx = m.x;
  SP.hw = 2.5;
  R.rect(m.x - 2.5, m.top1 - 1, m.x + 2.5, deck, MAT_WOOD, 0, mastShader);
  R.line(m.x - 2.5, m.top1, m.x - 2.5, deck, MAT_INK, 0);
  // mast hoops / wooldings
  for (let y = m.top1 + 6; y < deck - 4; y += 9) R.line(m.x - 2, y, m.x + 2, y, MAT_INK, 0);
  SP.hw = 1.5;
  R.rect(m.x - 1.5, m.top2 - 1, m.x + 1.5, m.top1 + 2, MAT_WOOD, 0, mastShader);
  R.line(m.x - 1.5, m.top2, m.x - 1.5, m.top1, MAT_INK, 0);
  R.line(m.x, m.truck, m.x, m.top2, MAT_INK, 0);
  // fighting top (with a light rim) and crosstrees
  R.quad(m.x - 7, m.top1 - 1.5, m.x + 7, m.top1 - 1.5, m.x + 5, m.top1 + 1.5, m.x - 5, m.top1 + 1.5, MAT_INK, 0);
  R.line(m.x - 6, m.top1 - 2, m.x + 6, m.top1 - 2, MAT_WOOD, 1.1 + HL_GAP);
  R.rect(m.x - 4, m.top2 - 0.6, m.x + 4, m.top2 + 0.6, MAT_INK, 0);
  // truck cap
  R.rect(m.x - 1, m.truck - 1.5, m.x + 1, m.truck, MAT_INK, 0);
}

function drawYard(R, xc, y, w) {
  // a tapered spar: thick in the slings, thin at the yardarms
  R.line(xc - w / 2, y - 0.6, xc + w / 2, y - 0.6, MAT_INK, 0);
  R.rect(xc - w * 0.32, y - 1.8, xc + w * 0.32, y + 0.2, MAT_INK, 0);
}

function drawFurled(R, xc, y, w) {
  // a sail stowed on its yard: a lumpy roll of canvas lashed with gaskets
  drawYard(R, xc, y, w);
  const x0 = xc - w / 2 + 3;
  const x1 = xc + w / 2 - 3;
  R.rect(x0, y - 4.2, x1, y - 1.4, MAT_SAIL, 1.25 + HL_GAP);
  R.line(x0, y - 4.4, x1, y - 4.4, MAT_INK, 0);
  for (let x = x0 + 3; x < x1; x += 6) R.line(x, y - 4, x, y - 1.6, MAT_INK, 0);
}

function drawShrouds(R, d, m) {
  // lower shrouds fan from the masthead down to the channels, with ratlines
  const offs = [-5, 1, 7, 13];
  const ty = m.top1 + 1.5;
  const by = (x) => deckY(d, x) - 15;
  for (const o of offs) R.line(m.x, ty, m.x + o, by(m.x + o), MAT_INK, 0, 2);
  const x0 = m.x + offs[0];
  const x3 = m.x + offs[3];
  const b0 = by(x0);
  const b3 = by(x3);
  for (let k = 0.18; k < 0.95; k += 0.14) {
    R.line(m.x + (x0 - m.x) * k, ty + (b0 - ty) * k, m.x + (x3 - m.x) * k, ty + (b3 - ty) * k, MAT_INK, 0, 2);
  }
  // topmast shrouds to the rim of the top
  R.line(m.x, m.top2 + 1, m.x - 6, m.top1 - 2, MAT_INK, 0, 2);
  R.line(m.x, m.top2 + 1, m.x + 6, m.top1 - 2, MAT_INK, 0, 2);
}

function drawLantern(R, x, yBase, big) {
  const h = big ? 6 : 4;
  const top = yBase - (big ? 4 : 7) - h;
  if (!big) R.line(x, yBase - 1, x, top + h, MAT_INK, 0); // post above the rail
  else R.line(x, yBase - 1, x, top + h, MAT_INK, 0);
  const hw = big ? 2 : 1.5;
  R.rect(x - hw, top, x + hw, top + h, MAT_INK, 0);
  R.rect(x - hw + 1, top + 1, x + hw - 1, top + h - 1, MAT_GLOW, 0.3);
  R.line(x - hw + 0.5, top - 1, x + hw - 0.5, top - 1, MAT_INK, 0); // cap
  if (big) R.line(x, top - 2, x, top - 2, MAT_INK, 0); // finial
}

/** Lantern centre in ship space (for the halo pass). */
export function lanternCentre(d, i) {
  const [x, y, big] = d.lanternPos[i];
  const h = big ? 6 : 4;
  const top = y - (big ? 4 : 7) - h;
  return [x, top + h / 2];
}

function drawPennant(R, d, m, t, wind, k) {
  const x0 = m.x;
  const y0 = m.truck - 3;
  R.line(x0, m.truck, x0, y0 - 1, MAT_INK, 0); // pole
  const style = d.kind === 'galleon' ? (k === 1 ? d.pennant : 3) : d.pennant;
  const ext = 0.75 + 0.25 * wind; // a fresher wind streams the flag out further
  const len = (style === 0 ? 30 : style === 1 ? 20 : style === 2 ? 14 : 36) * (d.kind === 'galleon' && k !== 1 ? 0.7 : 1) * ext;
  const wid = style === 0 ? 3.2 : style === 1 ? 7 : style === 2 ? 9 : 4;
  const N = 12;
  const sp = 6 + 2.5 * wind;
  const ph = k * 1.7;
  const yAt = (s, off) => y0 + (Math.sin(t * sp - s * 5.5 + ph) * 2.0 + Math.sin(t * sp * 1.7 - s * 9 + ph) * 0.7) * s + s * 2.2 * (1.3 - wind * 0.3) + off;
  let n = 0;
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    PX[n] = x0 - len * s;
    PY[n++] = yAt(s, 0);
  }
  for (let i = N; i >= 0; i--) {
    const s = i / N;
    let w;
    if (style === 0 || style === 3) w = wid * (1 - s * 0.85);
    else if (style === 1) w = s > 0.65 ? wid * (0.5 + (s - 0.65) * 1.4) : wid;
    else w = wid;
    PX[n] = x0 - len * s;
    PY[n++] = yAt(s, w);
  }
  if (style === 1) {
    // swallowtail notch
    PX[N + 1] = x0 - len * 0.78;
    PY[N + 1] = PY[N] + wid * 0.5;
  }
  R.fillPoly(PX, PY, n, MAT_INK, 0, null);
  if (style === 2) {
    for (let i = 1; i < N; i++) {
      const s = i / N;
      const s2 = (i + 1) / N;
      R.line(x0 - len * s, yAt(s, wid * 0.45), x0 - len * s2, yAt(s2, wid * 0.45), MAT_PAPER, 1);
    }
  }
  if (style === 3) {
    // second, shorter streamer below
    n = 0;
    const l2 = len * 0.6;
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      PX[n] = x0 - l2 * s;
      PY[n++] = y0 + 7 + Math.sin(t * (sp + 1) - s * 5 + 1 + ph) * 1.6 * s + s;
    }
    for (let i = N; i >= 0; i--) {
      const s = i / N;
      PX[n] = x0 - l2 * s;
      PY[n++] = y0 + 7 + Math.sin(t * (sp + 1) - s * 5 + 1 + ph) * 1.6 * s + s + 2.5 * (1 - s);
    }
    R.fillPoly(PX, PY, n, MAT_INK, 0, null);
  }
}

function drawEnsign(R, d, t, wind) {
  const [sx, sy, tx, ty] = d.ensignPos;
  R.line(sx, sy, tx, ty, MAT_INK, 0);
  R.line(tx, ty - 1, tx, ty - 1, MAT_INK, 0); // staff knob
  const big = d.kind === 'galleon';
  const len = (big ? 19 : 15) * (0.85 + 0.15 * wind);
  const hgt = big ? 11 : 9;
  const sp = 5 + 2 * wind;
  const N = 10;
  const w = (s) => (Math.sin(t * sp - s * 4) * 1.5 + Math.sin(t * sp * 1.6 - s * 7) * 0.5) * s + s * 1.4;
  let n = 0;
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    PX[n] = tx - len * s;
    PY[n++] = ty + 0.5 + w(s);
  }
  for (let i = N; i >= 0; i--) {
    const s = i / N;
    PX[n] = tx - len * s;
    PY[n++] = ty + 0.5 + hgt + w(s);
  }
  // flag body in paper, with an ink device depending on the seed
  R.fillPoly(PX, PY, n, MAT_SAIL, 1.3 + HL_GAP, null);
  outline(R, n, 0, n - 1, MAT_INK);
  for (let i = 0; i < N; i++) {
    const s = i / N;
    const s2 = (i + 1) / N;
    const w1 = w(s);
    const w2 = w(s2);
    const xa = tx - len * s;
    const xb = tx - len * s2;
    if (d.ensign === 0) {
      R.line(xa, ty + 0.5 + hgt / 2 + w1, xb, ty + 0.5 + hgt / 2 + w2, MAT_INK, 0);
    } else if (d.ensign === 1) {
      R.quad(xa, ty + hgt * 0.55 + w1, xb, ty + hgt * 0.55 + w2, xb, ty + hgt + 0.5 + w2, xa, ty + hgt + 0.5 + w1, MAT_INK, 0);
    } else {
      R.line(xa, ty + hgt * 0.33 + w1, xb, ty + hgt * 0.33 + w2, MAT_INK, 0);
      R.line(xa, ty + hgt * 0.7 + w1, xb, ty + hgt * 0.7 + w2, MAT_INK, 0);
    }
  }
  if (d.ensign === 0) {
    const s = 0.5;
    R.line(tx - len * s, ty + 1 + w(s), tx - len * s, ty + hgt + w(s), MAT_INK, 0);
  }
}

// ---------------------------------------------------------------------------
// Main draw
// ---------------------------------------------------------------------------
/** Local-space bounds of the ship body sprite (see drawShipBody). */
export const SPRITE_OX = 196; // sprite x of local x=0
export const SPRITE_OY = 182; // sprite y of local y=0
export const SPRITE_W = 344;
export const SPRITE_H = 198;

/**
 * Draw the ship body (rigging, masts, sails, hull). The renderer rasterises this
 * into an unrotated sprite several times per second (the sails breathe with the
 * wind) and blits it rotated every frame.
 */
export function drawShipBody(R, d, t, wind) {
  const M = d.masts;
  const fore = M[0];
  const bs = d.bowsprit;
  const tip = d.jibboom ? [d.jibboom[2], d.jibboom[3]] : [bs[2], bs[3]];

  // --- standing rigging behind everything: stays and backstays ---------------
  R.line(fore.x, fore.truck + 4, tip[0] + 4, tip[1] + 1, MAT_INK, 0);
  R.line(fore.x, fore.top2, bs[2] + 6, bs[3] + 2, MAT_INK, 0);
  R.line(fore.x, fore.top1, bs[0] - 10, bs[1] - 3, MAT_INK, 0);
  for (let i = 1; i < M.length; i++) {
    const m = M[i];
    const p = M[i - 1];
    R.line(m.x, m.truck + 8, p.x, p.top2 - 2, MAT_INK, 0);
    R.line(m.x, m.top2, p.x, p.top1 - 2, MAT_INK, 0);
    R.line(m.x, m.top1, p.x + 3, deckY(d, p.x) - 9, MAT_INK, 0);
  }
  for (const m of M) {
    R.line(m.x, m.truck + 6, m.x + 30, deckY(d, m.x + 30) - 14, MAT_INK, 0);
    R.line(m.x, m.top2, m.x + 24, deckY(d, m.x + 24) - 14, MAT_INK, 0);
  }

  // --- hammock nettings / far bulwark: a clean light band behind the crew so the
  // tiny silhouettes read crisply on any sea or sky (ink figure on paper ground)
  for (const [x0, x1] of d.decks) {
    const xa = Math.max(x0, d.bow + 2);
    const xb = Math.min(x1, d.stern - 2);
    let n = 0;
    const steps = Math.max(1, Math.round((xb - xa) / 14));
    for (let i = 0; i <= steps; i++) {
      const x = xa + ((xb - xa) * i) / steps;
      PX[n] = x; PY[n++] = deckY(d, x) - 15;
    }
    for (let i = steps; i >= 0; i--) {
      const x = xa + ((xb - xa) * i) / steps;
      PX[n] = x; PY[n++] = deckY(d, x) + 1;
    }
    R.fillPoly(PX, PY, n, MAT_BAND, 1.0, null);
    for (let i = 0; i < steps; i++) {
      R.line(PX[i], PY[i], PX[i + 1], PY[i + 1], MAT_INK, 0);
      R.line(PX[i], PY[i] + 2, PX[i + 1], PY[i + 1] + 2, MAT_INK, 0, 2);
    }
    R.line(xa, PY[0], xa, PY[0] + 6, MAT_INK, 0);
    R.line(xb, PY[steps], xb, PY[steps] + 6, MAT_INK, 0);
  }

  // --- masts -----------------------------------------------------------------
  for (const m of M) drawMast(R, d, m);

  // --- fore-and-aft sails behind the square sails -------------------------------
  if (d.gaff) {
    const g = d.gaff;
    const m = M[g.mast];
    const b = wind * 1.4;
    const [px, py] = g.peak;
    const [cx, cy] = g.clew;
    let n = 0;
    PX[n] = m.x + 2.5; PY[n++] = g.throatY;
    for (let i = 1; i < 5; i++) { const s = i / 5; PX[n] = m.x + 2.5 + (px - m.x - 2.5) * s; PY[n++] = g.throatY + (py - g.throatY) * s; }
    PX[n] = px; PY[n++] = py;
    for (let i = 1; i < 8; i++) {
      const s = i / 8;
      PX[n] = px + (cx - px) * s + b * Math.sin(Math.PI * s) + 0.5 * wind * Math.sin(Math.PI * 2 * s + t * 2.2);
      PY[n++] = py + (cy - py) * s;
    }
    PX[n] = cx; PY[n++] = cy;
    for (let i = 1; i < 6; i++) { const s = i / 6; PX[n] = cx + (m.x + 2.5 - cx) * s; PY[n++] = cy + (g.tackY - cy) * s + 1.6 * wind * Math.sin(Math.PI * s); }
    PX[n] = m.x + 2.5; PY[n++] = g.tackY;
    SP.x0 = m.x; SP.iw = 1 / (cx - m.x); SP.seam = d.seam + 1; SP.slope = (cy - g.tackY) / (cx - m.x);
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, jibShader);
    outline(R, n, 0, n - 1, MAT_INK);
    // gaff and boom
    R.line(m.x + 1, g.throatY, px + 2, py - 1, MAT_INK, 0);
    R.line(m.x + 1, g.throatY - 1, px + 2, py - 2, MAT_INK, 0);
    R.line(m.x + 1, g.tackY + 1, cx + 4, cy + 1, MAT_INK, 0);
    R.line(m.x + 1, g.tackY + 2, cx + 4, cy + 2, MAT_INK, 0);
    // peak halyard / vangs
    R.line(px, py, m.x, m.top2 + 4, MAT_INK, 0, 2);
  }
  if (d.lateen) {
    const L = d.lateen;
    const m = M[2];
    const [ax, ay] = L.a;
    const [bx, by] = L.b;
    const [cx, cy] = L.clew;
    const b = wind * 1.8;
    let n = 0;
    PX[n] = ax; PY[n++] = ay;
    for (let i = 1; i < 6; i++) { const s = i / 6; PX[n] = ax + (bx - ax) * s; PY[n++] = ay + (by - ay) * s; }
    PX[n] = bx; PY[n++] = by;
    for (let i = 1; i < 8; i++) {
      const s = i / 8;
      PX[n] = bx + (cx - bx) * s + b * Math.sin(Math.PI * s) + 0.5 * wind * Math.sin(Math.PI * 2 * s + t * 2);
      PY[n++] = by + (cy - by) * s;
    }
    PX[n] = cx; PY[n++] = cy;
    for (let i = 1; i < 6; i++) { const s = i / 6; PX[n] = cx + (ax - cx) * s; PY[n++] = cy + (ay - cy) * s + 2 * wind * Math.sin(Math.PI * s); }
    SP.x0 = ax; SP.iw = 1 / (cx - ax); SP.seam = d.seam + 1; SP.slope = (cy - ay) / (cx - ax);
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, jibShader);
    outline(R, n, 0, n - 1, MAT_INK);
    // the long slanted yard, overhanging both ends
    const ux = (bx - ax) / 80;
    const uy = (by - ay) / 80;
    R.line(ax - ux * 8, ay - uy * 8, bx + ux * 4, by + uy * 4, MAT_INK, 0);
    R.line(ax - ux * 8 + 1, ay - uy * 8, bx + ux * 4 + 1, by + uy * 4, MAT_INK, 0);
    R.line(m.x, m.top1, ax - ux * 8, ay - uy * 8, MAT_INK, 0, 2);
  }

  // --- square sails, top tier first so lower sails overlap their clews --------
  SP.pattern = d.sailPattern;
  SP.seam = d.seam;
  SP.seed = d.patchSeed;
  const nm = M.length;
  for (let mi = 0; mi < nm; mi++) {
    const m = M[mi];
    const tiers = m.sails;
    if (m.furled) drawFurled(R, m.x, m.furled, m.furledW);
    for (let ti = tiers.length - 1; ti >= 0; ti--) {
      const s = tiers[ti];
      if (!s) continue;
      if (ti === 3 && !d.royals) continue;
      const [yt, yb, wt, wb] = s;
      // the gust reaches the aft masts first; upper sails flutter a little more
      const ph = t * 0.9 + mi * 1.7 + ti * 0.6;
      const fill = wind * (1 + 0.12 * Math.sin(t * 1.3 - mi * 0.8 - ti * 0.4));
      const bulge = (1.2 + 0.6 * Math.sin(ph)) * fill;
      const sag = (2.3 + 0.8 * Math.sin(ph + 0.8)) * fill;
      const ripple = (ti >= 2 ? 0.55 : 0.3) * Math.sin(t * 3.1 + mi * 2 + ti * 1.3);
      const n = squareSail(m.x, yt, yb, wt, wb, bulge, sag, ripple);
      SP.x0 = m.x - wb / 2;
      SP.iw = 1 / wb;
      SP.y0 = yt;
      SP.ih = 1 / (yb - yt);
      SP.sag = sag;
      SP.bulge = bulge * 2;
      SP.emblem = mi === 1 && ti === 0 && d.sailPattern === 3 ? 1 : 0;
      SP.ex = m.x;
      SP.ey = (yt + yb) / 2 + 1;
      SP.er = (yb - yt) * 0.28;
      R.fillPoly(PX, PY, n, MAT_SAIL, 0, sailShader);
      outline(R, n, 1, 0, MAT_INK);
      drawYard(R, m.x, yt, wt + 7);
      // sheets: from the clews down to the yardarms below
      const below = ti > 0 ? tiers[ti - 1] : null;
      if (below) {
        R.line(m.x - wb / 2, yb + sag * 0.2, m.x - below[2] / 2 + 2, below[0], MAT_INK, 0);
        R.line(m.x + wb / 2, yb + sag * 0.2, m.x + below[2] / 2 - 2, below[0], MAT_INK, 0);
      } else if (ti === 0) {
        // course sheets lead aft to the deck
        R.line(m.x + wb / 2, yb + sag * 0.2, m.x + wb / 2 + 10, deckY(d, m.x + wb / 2 + 10) - 15, MAT_INK, 0, 2);
      }
      // bunt lines: faint dotted lines on the larger sails, bellied like the cloth
      if (ti < 2) {
        for (const f of [-0.2, 0.2]) {
          R.line(m.x + wt * f, yt + 1, m.x + wb * f + bulge * 0.5, (yt + yb) / 2, MAT_INK, 0, 3);
          R.line(m.x + wb * f + bulge * 0.5, (yt + yb) / 2, m.x + wb * f, yb + sag * 0.6, MAT_INK, 0, 3);
        }
      }
      // braces: from the yardarm aft
      if (ti < 3) R.line(m.x + wt / 2 + 3, yt - 0.5, m.x + wt / 2 + 14, yt + 10 + ti * 2, MAT_INK, 0, 2);
    }
  }

  // --- shrouds (in front of the sails, as seen from the near side) -------------
  for (const m of M) drawShrouds(R, d, m);

  // --- head sails ------------------------------------------------------------------
  SP.seam = d.seam + 1;
  for (let j = 0; j < d.jibs.length; j++) {
    const [mi, hy, tkx, tky, cx, cy] = d.jibs[j];
    const hx = M[mi].x - 2.5;
    const b = wind * (1.4 + 0.5 * Math.sin(t * 1.1 + j));
    const rip = 0.4 * Math.sin(t * 3.3 + j * 1.9);
    let n = 0;
    PX[n] = hx; PY[n++] = hy; // head
    // leech from head to clew, bowed downwind (left)
    for (let i = 1; i < 7; i++) {
      const s = i / 7;
      PX[n] = hx + (cx - hx) * s - b * Math.sin(Math.PI * s) - rip * Math.sin(Math.PI * 2 * s);
      PY[n++] = hy + (cy - hy) * s;
    }
    PX[n] = cx; PY[n++] = cy; // clew
    for (let i = 1; i < 5; i++) { const s = i / 5; PX[n] = cx + (tkx - cx) * s; PY[n++] = cy + (tky - cy) * s + 1.5 * Math.sin(Math.PI * s); }
    PX[n] = tkx; PY[n++] = tky; // tack
    SP.x0 = tkx; SP.iw = 1 / (hx - tkx); SP.slope = (tky - cy) / (tkx - cx);
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, jibShader);
    outline(R, n, 0, n - 1, MAT_INK);
    // sheet back to the deck
    R.line(cx, cy, cx + 14, deckY(d, cx + 14) - 15, MAT_INK, 0, 2);
  }

  // --- bowsprit & jib boom -----------------------------------------------------
  {
    const [x0, y0, x1, y1] = bs;
    const nx = -(y1 - y0);
    const ny = x1 - x0;
    const ln = Math.hypot(nx, ny);
    const ox = (nx / ln) * 1.8;
    const oy = (ny / ln) * 1.8;
    // a dark spar (like the masts) so it reads against the sea
    R.quad(x0 + ox, y0 + oy, x0 - ox, y0 - oy, x1 - ox * 0.5, y1 - oy * 0.5, x1 + ox * 0.5, y1 + oy * 0.5, MAT_INK, 0, null);
    R.line(x0 - ox, y0 - oy, x1 - ox * 0.5, y1 - oy * 0.5, MAT_INK, 0);
    R.line(x0 + ox, y0 + oy, x1 + ox * 0.5, y1 + oy * 0.5, MAT_INK, 0);
    if (d.jibboom) {
      const [a, b2, c, e] = d.jibboom;
      R.line(a, b2, c, e, MAT_INK, 0);
      R.line(a, b2 + 1, c + 4, e + 1, MAT_INK, 0);
      // dolphin striker, martingale and bobstay
      const sx = x0 + (x1 - x0) * 0.62;
      const sy = y0 + (y1 - y0) * 0.62;
      R.line(sx, sy, sx - 2, sy + 12, MAT_INK, 0);
      R.line(sx - 2, sy + 12, c + 3, e + 2, MAT_INK, 0, 2);
      R.line(sx - 2, sy + 12, d.bow + 6, -8, MAT_INK, 0, 2);
    } else {
      R.line(x0 + (x1 - x0) * 0.5, y0 + (y1 - y0) * 0.5, d.bow + 6, -8, MAT_INK, 0, 2);
    }
  }
  if (d.spritsail) {
    const [sx, yt, yb, wt, wb] = d.spritsail;
    const fill = wind * (1 + 0.1 * Math.sin(t * 1.4));
    const n = squareSail(sx, yt, yb, wt, wb, 1.4 * fill, 3 * fill, 0.4 * Math.sin(t * 3));
    SP.x0 = sx - wb / 2; SP.iw = 1 / wb; SP.y0 = yt; SP.ih = 1 / (yb - yt); SP.sag = 3 * fill; SP.bulge = 2.8;
    SP.emblem = 0; SP.pattern = 0; SP.dim = 0.42; // hangs in the shade of the bowsprit
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, sailShader);
    SP.dim = 0;
    outline(R, n, 1, 0, MAT_INK);
    drawYard(R, sx, yt, wt + 6);
    // clewlines up to the bowsprit, sheets back to the beakhead
    R.line(sx - wb / 2, yb + 1, sx - wt / 2 - 4, yt - 3, MAT_INK, 0, 2);
    R.line(sx + wb / 2, yb + 1, d.bow - 10, deckY(d, d.bow) + 10, MAT_INK, 0, 2);
  }
  if (d.spritTop) {
    const [x, base, top, s] = d.spritTop;
    R.line(x, base, x, top, MAT_INK, 0);
    R.line(x + 1, base, x + 1, top + 6, MAT_INK, 0);
    const [yt, yb, wt, wb] = s;
    const n = squareSail(x, yt, yb, wt, wb, 0.6 * wind, 1.2 * wind, 0.25 * Math.sin(t * 3.4));
    SP.x0 = x - wb / 2; SP.iw = 1 / wb; SP.y0 = yt; SP.ih = 1 / (yb - yt); SP.sag = 1.2; SP.bulge = 1.2; SP.emblem = 0;
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, sailShader);
    outline(R, n, 1, 0, MAT_INK);
    drawYard(R, x, yt, wt + 4);
    R.line(x, top, M[0].x, M[0].top2 + 2, MAT_INK, 0);
  }

  // --- hull ----------------------------------------------------------------------
  HS.d = d;
  HS.trim = d.trim;
  HS.castle = d.kind === 'galleon';
  HS.bow = d.bow;
  HS.stern = d.stern;
  R.fillPoly(d.hullX, d.hullY, d.hullN, MAT_WOOD, 0, hullShader);

  // gun ports along the sheer
  for (let i = 0; i < d.ports; i++) {
    const px = d.portX0 + ((d.portX1 - d.portX0) * (i + 0.5)) / d.ports;
    const py = d.portQ - sheerAt(d, px);
    if (d.trim === 1) R.rect(px - 2.5, py - 2, px + 2.5, py + 2.5, MAT_WOOD, 0.95 + HL_GAP, null);
    R.rect(px - 1.5, py - 1.5, px + 1.5, py + 1.5, MAT_INK, 0);
    // a run-out gun barrel poking from every other port
    if ((i + d.seed) % 2 === 0) R.line(px - 2, py, px - 4, py, MAT_INK, 0);
  }

  drawStern(R, d);
  drawHead(R, d);

  // hull outline (the waterline itself is left to the foam)
  const n = d.hullN;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    if (d.hullY[k] > 1 && d.hullY[j] > 1) continue;
    R.line(d.hullX[k], d.hullY[k], d.hullX[j], d.hullY[j], MAT_INK, 0);
  }
}

function drawStern(R, d) {
  const st = d.stern;
  if (d.sternKind === 'castle') {
    // galleon: a towering quarter gallery with two tiers of windows and a turret
    const x0 = st - 30;
    const x1 = st - 6;
    const yTop = deckY(d, x1) + 2;
    const yMid = -24;
    const yBot = -12;
    R.quad(x0, deckY(d, x0) + 2, x1, yTop, x1 - 2, yBot, x0 + 3, yBot, MAT_WOOD, 0.7 + HL_GAP, null);
    R.line(x0, deckY(d, x0) + 2, x0 + 3, yBot, MAT_INK, 0);
    R.line(x1, yTop, x1 - 2, yBot, MAT_INK, 0);
    R.line(x0 + 3, yBot, x1 - 2, yBot, MAT_INK, 0);
    R.line(x0 + 1, yMid, x1 - 1, yMid, MAT_INK, 0);
    for (let i = 0; i < 4; i++) {
      const wx = x0 + 4 + i * 5;
      R.rect(wx, yMid - 7, wx + 3, yMid - 2, MAT_GLOW, 0.2, null);
      R.rect(wx + 0.5, yMid + 3, wx + 3, yMid + 8, MAT_GLOW, 0.2, null);
    }
    // drop finial under the gallery
    R.quad(x0 + 8, yBot, x1 - 6, yBot, x1 - 10, yBot + 4, x0 + 12, yBot + 4, MAT_INK, 0);
    // carved taffrail
    const ty = deckY(d, st);
    R.line(st - 34, deckY(d, st - 34) - 3, st + 1, ty - 3, MAT_INK, 0);
    for (let x = st - 33; x < st; x += 3) R.line(x, deckY(d, x) - 3, x, deckY(d, x) - 1, MAT_INK, 0);
  } else if (d.sternKind === 'gallery') {
    // frigate: quarter gallery with windows (glow at night)
    const x0 = st - 21;
    const x1 = st - 5;
    const yt = deckY(d, st - 13) + 0.5;
    R.quad(x0, yt, x1, yt, x1 - 2, -14, x0 + 3, -14, MAT_WOOD, 0.62 + HL_GAP, null);
    R.line(x0, yt, x0 + 3, -14, MAT_INK, 0);
    R.line(x1, yt, x1 - 2, -14, MAT_INK, 0);
    R.line(x0 + 3, -14, x1 - 2, -14, MAT_INK, 0);
    for (let i = 0; i < 3; i++) {
      const wx = x0 + 3 + i * 4;
      R.rect(wx, yt + 3, wx + 2.6, yt + 7.5, MAT_GLOW, 0.2, null);
    }
    R.line(x0 + 1, yt + 9, x1 - 1, yt + 9, MAT_INK, 0);
    R.quad(x0 + 5, -14, x1 - 4, -14, x1 - 7, -10, x0 + 8, -10, MAT_INK, 0);
  } else {
    // brig: plain transom with a pair of stern windows
    const yt = deckY(d, st - 10);
    R.line(st - 16, yt + 3, st - 1, yt + 3, MAT_INK, 0);
    R.rect(st - 13, yt + 5, st - 10, yt + 9, MAT_GLOW, 0.2, null);
    R.rect(st - 7, yt + 5, st - 4, yt + 9, MAT_GLOW, 0.2, null);
    R.line(st - 15, yt + 11, st - 2, yt + 11, MAT_INK, 0);
  }
}

function drawHead(R, d) {
  const b = d.bow;
  const top = deckY(d, b + 1);
  if (d.head === 'beak') {
    // galleon beakhead: a projecting platform under the bowsprit
    R.quad(b + 2, top + 8, b - 20, top + 11, b - 17, top + 15, b + 4, top + 19, MAT_WOOD, 0.04 + HL_GAP, null);
    R.line(b, top + 10, b - 17, top + 12.5, MAT_WOOD, 1.2 + HL_GAP); // light moulding
    R.line(b + 2, top + 8, b - 20, top + 11, MAT_INK, 0);
    R.line(b - 20, top + 11, b - 17, top + 15, MAT_INK, 0);
    R.line(b - 17, top + 15, b + 4, top + 19, MAT_INK, 0);
    R.line(b, top + 4, b - 18, top + 9, MAT_INK, 0); // head rail
    for (let x = b - 16; x < b; x += 4) R.line(x, top + 9 - (x - b + 18) * 0.25, x, top + 11, MAT_INK, 0, 2);
  } else {
    // figurehead under the bowsprit, with curved head rails back to the cathead
    R.quad(b + 1, top + 5, b - 6, top + 2, b - 7, top + 7, b + 1, top + 11, MAT_WOOD, 0.95 + HL_GAP, null);
    R.line(b - 6, top + 2, b - 7, top + 7, MAT_INK, 0);
    R.line(b - 6, top + 2, b - 4, top + 1, MAT_INK, 0);
    for (let k = 0; k < 2; k++) {
      let px = b - 4;
      let py = top + 3 + k * 3;
      for (let i = 1; i <= 6; i++) {
        const s = i / 6;
        const x = b - 4 + 24 * s;
        const y = top + 3 + k * 3 + Math.sin(Math.PI * s) * 2.2 - s * 1.5;
        R.line(px, py, x, y, MAT_INK, 0);
        px = x; py = y;
      }
    }
  }
  // cathead and anchor
  const ax = b + 18;
  const ay = deckY(d, ax) + 1;
  R.line(ax - 2, ay, ax + 2, ay, MAT_INK, 0);
  R.line(ax, ay, ax, ay + 8, MAT_INK, 0);
  R.line(ax - 2, ay + 7, ax + 2, ay + 7, MAT_INK, 0);
  R.line(ax - 3, ay + 6, ax - 2, ay + 8, MAT_INK, 0);
  R.line(ax + 3, ay + 6, ax + 2, ay + 8, MAT_INK, 0);
  R.line(ax - 1, ay + 1, ax + 1, ay + 1, MAT_INK, 0);
}

/**
 * Per-frame details drawn directly with the rock transform: flags, the crew
 * (between hull and rails so the rail crosses their feet), rails and lanterns.
 */
export function drawShipDetails(R, d, t, wind, drawCrew) {
  for (let k = 0; k < d.pennantMasts.length; k++) drawPennant(R, d, d.masts[d.pennantMasts[k]], t, wind, d.pennantMasts[k]);
  drawEnsign(R, d, t, wind);
  if (drawCrew) drawCrew();

  // --- rails along the sheer (in front of the crew's legs) ---------------------------
  for (const [x0, x1] of d.decks) {
    const xa = Math.max(x0 + 1, d.bow + 1);
    const xb = Math.min(x1 - 1, d.stern);
    const steps = Math.max(1, Math.round((xb - xa) / 10));
    let px = xa;
    let py = deckY(d, xa) - 2;
    for (let i = 1; i <= steps; i++) {
      const x = xa + ((xb - xa) * i) / steps;
      const y = deckY(d, x) - 2;
      R.line(px, py, x, y, MAT_INK, 0);
      px = x; py = y;
    }
    for (let x = xa; x <= xb; x += 6) R.line(x, deckY(d, x) - 1, x, deckY(d, x) - 1, MAT_INK, 0);
  }

  // --- lanterns -------------------------------------------------------------------------
  for (let i = 0; i < d.lanternPos.length; i++) {
    const [lx, ly, big] = d.lanternPos[i];
    drawLantern(R, lx, ly, big);
  }
}
