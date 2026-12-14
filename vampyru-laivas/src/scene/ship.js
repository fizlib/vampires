// The ship: a seeded design (sail pattern, trim, gun ports, pennant...) and a
// per-frame draw into the Raster. Everything is in ship-local coordinates:
// origin = hull centre at the waterline, +x towards the stern (right), +y down.
// The bow points left: the ship is sailing right-to-left, wind from astern.
import { mulberry32 } from './rng.js';
import { MAT_WOOD, MAT_SAIL, MAT_INK, MAT_GLOW, MAT_PAPER, MAT_BAND } from './raster.js';

/** Deck height (local y of the planks crew stand on) at local x. */
export function deckY(x) {
  if (x < -99) return -21; // forecastle
  if (x < 59) return -16; // waist
  if (x < 101) return -22; // quarterdeck
  return -27; // poop
}
/** Range of x where crew may stand. */
export const CREW_X0 = -121;
export const CREW_X1 = 97;
/** Where the ship's name plate sits (local). */
export const PLATE_POS = { x: 84, y: -3 };

// ---------------------------------------------------------------------------
// Seeded design
// ---------------------------------------------------------------------------
export function buildShip(seed) {
  const r = mulberry32((seed | 0) * 7919 + 101);
  const pick = (n) => Math.floor(r() * n);
  const d = {
    seed,
    ports: 7 + pick(5), // gun ports per side
    trim: pick(3), // 0 chequer band, 1 dark hull + thin stripe, 2 double band
    royals: r() < 0.5, // extra top tier of sails
    sailPattern: pick(4), // 0 plain seams, 1 striped, 2 patched, 3 emblem on main course
    pennant: pick(4), // 0 streamer, 1 swallowtail, 2 striped flag, 3 long double streamer
    ensign: pick(3),
    lanterns: 1 + pick(3), // rail lanterns besides the stern lantern
    figurehead: r() < 0.6,
    patchSeed: Math.floor(r() * 1e6),
    seam: 3 + pick(2),
  };
  // lantern positions (local): stern lantern always, then rail lanterns
  const railSpots = [[-46, -16], [34, -16], [-110, -21], [80, -22]];
  d.lanternPos = [[129, -31, 1]]; // x, y(base), big?
  for (let i = 0; i < d.lanterns; i++) d.lanternPos.push([railSpots[i][0], railSpots[i][1], 0]);
  return d;
}

// ---------------------------------------------------------------------------
// Geometry tables
// ---------------------------------------------------------------------------
// Hull outline, clockwise from the stem head. Points below y=0 are under water
// (masked by the sea in the compositor, so pitching dips the bow realistically).
const HULL = [
  [-133, -21], [-99, -21], [-98, -16], [58, -16], [59, -22], [100, -22], [101, -27],
  [127, -27], [130, -31], [131, -29], [128, -20], [124, -12], [119, -5], [114, 2], [110, 10],
  [-98, 10], [-110, 6], [-119, 0], [-126, -7], [-130, -13],
];
const HULL_X = new Float32Array(HULL.map((p) => p[0]));
const HULL_Y = new Float32Array(HULL.map((p) => p[1]));

// Masts: x, deck y, heights of lower-mast top, topmast top, truck
const MASTS = [
  { x: -76, deck: -16, top1: -64, top2: -98, truck: -146 },
  { x: 4, deck: -16, top1: -70, top2: -104, truck: -166 },
  { x: 82, deck: -22, top1: -62, top2: -92, truck: -128 },
];
// Square sails per mast: [yardY, footY, topWidth, footWidth]
const SAILS = [
  [[-60, -33, 64, 74], [-95, -66, 54, 64], [-121, -99, 40, 50], [-140, -124, 28, 38]],
  [[-67, -34, 72, 82], [-101, -72, 60, 70], [-128, -105, 44, 56], [-149, -131, 32, 42]],
  [null, [-89, -64, 44, 54], [-112, -92, 32, 42], [-126, -114, 22, 30]],
];

// scratch polygon buffers (shared; rendering is synchronous)
const PX = new Float32Array(64);
const PY = new Float32Array(64);

// ---------------------------------------------------------------------------
// Shaders (albedo in ship space). Negative return = engraved ink detail.
// ---------------------------------------------------------------------------
const SP = { x0: 0, iw: 1, y0: 0, ih: 1, pattern: 0, seam: 4, emblem: 0, ex: 0, ey: 0, er: 0, seed: 0, mx: 0, hw: 1 };

function sailShader(lx, ly) {
  const u = (lx - SP.x0) * SP.iw;
  const v = (ly - SP.y0) * SP.ih;
  // Mostly bright canvas: the belly catches the light, the far leech turns into
  // shade, and there is a soft shadow band under the yard.
  let a = 1.12;
  if (u > 0.62) a -= (u - 0.62) * 1.9;
  if (u < 0.1) a -= (0.1 - u) * 2.5;
  if (v < 0.2) a -= (0.2 - v) * 2.2;
  if (v > 0.88) a -= (v - 0.88) * 2.0;
  const rel = lx - SP.x0 + 120;
  // vertical cloth seams (engraving strokes), only visible in the shaded parts
  if (rel % SP.seam < 1) a -= 0.16;
  // reef band: a dotted row of reef points under the yard
  if (ly - SP.y0 > 3 && ly - SP.y0 < 4 && ((rel | 0) % 3) === 0) return -1;
  switch (SP.pattern) {
    case 1: // striped canvas
      if (((rel / 6) | 0) & 1) a -= 0.42;
      break;
    case 2: // a darker reinforcing band across the middle of each sail
      if (v > 0.42 && v < 0.6) a -= 0.38;
      break;
    case 3:
      if (SP.emblem) {
        const dx = lx - SP.ex;
        const dy = ly - SP.ey;
        const d2 = dx * dx + dy * dy;
        const r = SP.er;
        if (d2 < (r + 0.7) * (r + 0.7) && d2 > (r - 0.7) * (r - 0.7)) return -1;
        if (d2 < r * r && (Math.abs(dx) < 0.6 || Math.abs(dy) < 0.6)) return -1;
      }
      break;
    default:
  }
  return a;
}

function jibShader(lx, ly) {
  const u = (lx - SP.x0) * SP.iw;
  let a = 1.1 - Math.abs(u - 0.5) * 0.5;
  if (((lx + ly * 0.6 + 200) % SP.seam) < 1) a -= 0.12; // seams parallel to the leech
  return a;
}

function mastShader(lx) {
  const u = (lx - SP.mx) / SP.hw; // -1..1 across the spar
  return 0.72 - u * 0.35 - u * u * 0.2;
}

function hullShader(lx, ly) {
  // lighter topsides, darker towards the water; horizontal plank seams
  let a = 0.28 - (ly + 8) * 0.012;
  if ((ly + 300) % 3 < 0.9) a -= 0.2;
  // a faint lighter bow/stern curvature
  if (lx < -112 || lx > 114) a += 0.06;
  return a;
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------
function outline(R, n, from, to, mat) {
  // ink lines along polygon edges from index `from` to `to` (inclusive, wrapping)
  for (let k = from; k !== to; k = (k + 1) % n) {
    const j = (k + 1) % n;
    R.line(PX[k], PY[k], PX[j], PY[j], mat, 0);
  }
}

/** Build a billowing square-sail polygon into PX/PY; returns point count. */
function squareSail(xc, yt, yb, wt, wb, bulge, sag) {
  let n = 0;
  const xl = xc - wt / 2;
  const xr = xc + wt / 2;
  const bl = xc - wb / 2;
  const br = xc + wb / 2;
  PX[n] = xl; PY[n++] = yt;
  PX[n] = xr; PY[n++] = yt;
  for (let i = 1; i < 6; i++) {
    const s = i / 6;
    PX[n] = xr + (br - xr) * s + bulge * Math.sin(Math.PI * s);
    PY[n++] = yt + (yb - yt) * s;
  }
  PX[n] = br; PY[n++] = yb;
  for (let i = 1; i < 8; i++) {
    const s = i / 8;
    PX[n] = br + (bl - br) * s;
    PY[n++] = yb + sag * Math.sin(Math.PI * s);
  }
  PX[n] = bl; PY[n++] = yb;
  for (let i = 1; i < 6; i++) {
    const s = i / 6;
    PX[n] = bl + (xl - bl) * s - bulge * 0.6 * Math.sin(Math.PI * s);
    PY[n++] = yb + (yt - yb) * s;
  }
  return n;
}

function drawMast(R, m) {
  // lower mast (4 px), topmast (2.6 px), topgallant (1.6 px) with tops & crosstrees
  SP.mx = m.x;
  SP.hw = 2;
  R.rect(m.x - 2, m.top1 - 1, m.x + 2, m.deck, MAT_WOOD, 0, mastShader);
  R.line(m.x - 2, m.top1, m.x - 2, m.deck, MAT_INK, 0);
  R.line(m.x + 1.6, m.top1, m.x + 1.6, m.deck, MAT_INK, 0);
  SP.hw = 1.3;
  R.rect(m.x - 1.3, m.top2 - 1, m.x + 1.3, m.top1 + 2, MAT_WOOD, 0, mastShader);
  R.line(m.x + 1, m.top2, m.x + 1, m.top1, MAT_INK, 0);
  R.line(m.x, m.truck, m.x, m.top2, MAT_INK, 0);
  // fighting top and crosstrees
  R.rect(m.x - 6, m.top1 - 1, m.x + 6, m.top1 + 1.2, MAT_INK, 0);
  R.rect(m.x - 4, m.top2 - 0.6, m.x + 4, m.top2 + 0.6, MAT_INK, 0);
  // truck cap
  R.rect(m.x - 1, m.truck - 1.5, m.x + 1, m.truck, MAT_INK, 0);
}

function drawLantern(R, x, yBase, big) {
  const h = big ? 5 : 4;
  const top = yBase - (big ? 4 : 7) - h;
  if (!big) R.line(x, yBase - 1, x, top + h, MAT_INK, 0); // post above the rail
  R.rect(x - 1.5, top, x + 1.5, top + h, MAT_INK, 0);
  R.rect(x - 0.5, top + 1, x + 0.5, top + h - 1, MAT_GLOW, 0.3);
  R.line(x - 1, top - 1, x + 1, top - 1, MAT_INK, 0); // cap
}

/** Screen-space lantern centres, filled by drawShip for the halo pass. */
export function lanternCentre(d, i) {
  const [x, y, big] = d.lanternPos[i];
  const h = big ? 5 : 4;
  const top = y - (big ? 4 : 7) - h;
  return [x, top + h / 2];
}

function drawPennant(R, d, t) {
  const m = MASTS[1];
  const x0 = m.x;
  const y0 = m.truck - 3;
  R.line(x0, m.truck, x0, y0 - 1, MAT_INK, 0); // pole
  let n = 0;
  const len = d.pennant === 0 ? 30 : d.pennant === 1 ? 20 : d.pennant === 2 ? 14 : 36;
  const wid = d.pennant === 0 ? 3.2 : d.pennant === 1 ? 7 : d.pennant === 2 ? 9 : 4;
  const N = 10;
  // top edge, streaming left (downwind), with a travelling flap
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    PX[n] = x0 - len * s;
    PY[n++] = y0 + Math.sin(t * 7 - s * 5.5) * 2.2 * s + s * 1.5;
  }
  // bottom edge back to the pole (shape depends on the style)
  for (let i = N; i >= 0; i--) {
    const s = i / N;
    let w;
    if (d.pennant === 0 || d.pennant === 3) w = wid * (1 - s * 0.85);
    else if (d.pennant === 1) w = s > 0.65 ? wid * (0.5 + Math.abs(s - 0.65) * 1.4) * (i === N ? 1 : 1) : wid;
    else w = wid;
    // swallowtail notch: pull the middle point of the end inwards
    PX[n] = x0 - len * s;
    PY[n++] = y0 + Math.sin(t * 7 - s * 5.5) * 2.2 * s + s * 1.5 + w;
  }
  if (d.pennant === 1) {
    // insert notch: move the end-of-flag bottom point towards the middle
    PX[N + 1] = x0 - len * 0.78;
    PY[N + 1] = PY[N] + wid * 0.5;
  }
  R.fillPoly(PX, PY, n, MAT_INK, 0, null);
  if (d.pennant === 2) {
    // paper stripe through the flag
    for (let i = 1; i < N; i++) {
      const s = i / N;
      const yy = y0 + Math.sin(t * 7 - s * 5.5) * 2.2 * s + s * 1.5 + wid * 0.45;
      R.line(x0 - len * s, yy, x0 - len * (s + 1 / N), yy, MAT_PAPER, 1);
    }
  }
  if (d.pennant === 3) {
    // second, shorter streamer below
    n = 0;
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      PX[n] = x0 - 20 * s;
      PY[n++] = y0 + 7 + Math.sin(t * 8 - s * 5 + 1) * 1.6 * s + s;
    }
    for (let i = N; i >= 0; i--) {
      const s = i / N;
      PX[n] = x0 - 20 * s;
      PY[n++] = y0 + 7 + Math.sin(t * 8 - s * 5 + 1) * 1.6 * s + s + 2.5 * (1 - s);
    }
    R.fillPoly(PX, PY, n, MAT_INK, 0, null);
  }
}

function drawEnsign(R, d, t) {
  const sx = 131;
  const sy = -29;
  const tx = 135;
  const ty = -48;
  R.line(sx, sy, tx, ty, MAT_INK, 0);
  const len = 15;
  const hgt = 9;
  let n = 0;
  const N = 8;
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    PX[n] = tx - len * s;
    PY[n++] = ty + 0.5 + Math.sin(t * 6 - s * 4) * 1.6 * s + s * 1.2;
  }
  for (let i = N; i >= 0; i--) {
    const s = i / N;
    PX[n] = tx - len * s;
    PY[n++] = ty + 0.5 + hgt + Math.sin(t * 6 - s * 4) * 1.6 * s + s * 1.2;
  }
  // flag body in paper, with an ink device depending on the seed
  R.fillPoly(PX, PY, n, MAT_SAIL, 0.95, null);
  outline(R, n, 0, n - 1, MAT_INK);
  for (let i = 0; i < N; i++) {
    const s = i / N;
    const s2 = (i + 1) / N;
    const w1 = Math.sin(t * 6 - s * 4) * 1.6 * s + s * 1.2;
    const w2 = Math.sin(t * 6 - s2 * 4) * 1.6 * s2 + s2 * 1.2;
    if (d.ensign === 0) {
      // cross
      R.line(tx - len * s, ty + 0.5 + hgt / 2 + w1, tx - len * s2, ty + 0.5 + hgt / 2 + w2, MAT_INK, 0);
    } else if (d.ensign === 1) {
      // dark lower half
      R.quad(tx - len * s, ty + 5 + w1, tx - len * s2, ty + 5 + w2, tx - len * s2, ty + 9.5 + w2, tx - len * s, ty + 9.5 + w1, MAT_INK, 0);
    } else {
      // stripes
      R.line(tx - len * s, ty + 3 + w1, tx - len * s2, ty + 3 + w2, MAT_INK, 0);
      R.line(tx - len * s, ty + 6.5 + w1, tx - len * s2, ty + 6.5 + w2, MAT_INK, 0);
    }
  }
  if (d.ensign === 0) R.line(tx - len * 0.5, ty + 1, tx - len * 0.5 - 0.6, ty + hgt + 1.5, MAT_INK, 0);
}

// ---------------------------------------------------------------------------
// Main draw
// ---------------------------------------------------------------------------
/** Local-space bounds of the ship body sprite (see drawShipBody). */
export const SPRITE_OX = 196; // sprite x of local x=0
export const SPRITE_OY = 180; // sprite y of local y=0
export const SPRITE_W = 340;
export const SPRITE_H = 196;

/**
 * Draw the ship body (rigging, masts, sails, hull) - everything that is static
 * apart from the slow billowing of the sails. The renderer rasterises this into
 * an unrotated sprite a few times per second and blits it rotated every frame.
 */
export function drawShipBody(R, d, t, wind) {
  const [fore, main, mizz] = MASTS;

  // --- standing rigging behind everything: stays and backstays ---------------
  R.line(fore.x, fore.truck + 4, -186, -44, MAT_INK, 0); // fore topgallant stay to jib-boom end
  R.line(fore.x, fore.top2, -164, -38, MAT_INK, 0);
  R.line(fore.x, fore.top1, -128, -24, MAT_INK, 0);
  R.line(main.x, main.truck + 10, fore.x, fore.top2 - 2, MAT_INK, 0);
  R.line(main.x, main.top2, fore.x, fore.top1 - 2, MAT_INK, 0);
  R.line(main.x, main.top1, fore.x + 2, -24, MAT_INK, 0);
  R.line(mizz.x, mizz.truck + 4, main.x, main.top2 - 3, MAT_INK, 0);
  R.line(mizz.x, mizz.top2, main.x, main.top1 - 2, MAT_INK, 0);
  // backstays down to the channels
  R.line(fore.x, fore.truck + 6, fore.x + 26, -17, MAT_INK, 0);
  R.line(main.x, main.truck + 8, main.x + 34, -17, MAT_INK, 0);
  R.line(main.x, main.top2, main.x + 26, -17, MAT_INK, 0);
  R.line(mizz.x, mizz.truck + 4, mizz.x + 26, -23, MAT_INK, 0);

  // --- hammock nettings / far bulwark: a clean light band behind the crew so the
  // tiny silhouettes read crisply on any sea or sky (ink figure on paper ground)
  R.quad(-131, -36, -97, -36, -97, -20, -131, -20, MAT_BAND, 1.0, null);
  R.quad(-97, -31, 59, -31, 59, -15, -97, -15, MAT_BAND, 1.0, null);
  R.quad(59, -37, 101, -37, 101, -21, 59, -21, MAT_BAND, 1.0, null);
  R.line(-131, -36, -97, -36, MAT_INK, 0);
  R.line(-97, -31, 59, -31, MAT_INK, 0);
  R.line(59, -37, 101, -37, MAT_INK, 0);
  R.line(-97, -36, -97, -31, MAT_INK, 0);
  R.line(59, -37, 59, -31, MAT_INK, 0);
  R.line(-130, -34, -98, -34, MAT_INK, 0, 2);
  R.line(-96, -29, 58, -29, MAT_INK, 0, 2);
  R.line(60, -35, 100, -35, MAT_INK, 0, 2);

  // --- masts -----------------------------------------------------------------
  drawMast(R, fore);
  drawMast(R, main);
  drawMast(R, mizz);

  // --- spanker (fore-and-aft sail on the mizzen) ------------------------------
  {
    const b = wind * 1.2;
    let n = 0;
    PX[n] = mizz.x + 2; PY[n++] = -82; // throat
    for (let i = 1; i < 5; i++) { const s = i / 5; PX[n] = mizz.x + 2 + 38 * s; PY[n++] = -82 - 14 * s; } // along the gaff
    PX[n] = mizz.x + 40; PY[n++] = -96; // peak
    for (let i = 1; i < 6; i++) { const s = i / 6; PX[n] = mizz.x + 40 + 12 * s + b * Math.sin(Math.PI * s); PY[n++] = -96 + 58 * s; } // leech
    PX[n] = mizz.x + 52; PY[n++] = -38; // clew
    for (let i = 1; i < 5; i++) { const s = i / 5; PX[n] = mizz.x + 52 - 50 * s; PY[n++] = -38 + 1.5 * Math.sin(Math.PI * s); }
    PX[n] = mizz.x + 2; PY[n++] = -37; // tack
    SP.x0 = mizz.x; SP.iw = 1 / 52; SP.seam = d.seam + 1;
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, jibShader);
    outline(R, n, 0, n - 1, MAT_INK);
    // gaff and boom spars
    R.line(mizz.x + 1, -82, mizz.x + 42, -97, MAT_INK, 0);
    R.line(mizz.x + 1, -83, mizz.x + 42, -98, MAT_INK, 0);
    R.line(mizz.x + 1, -37, mizz.x + 56, -38, MAT_INK, 0);
    R.line(mizz.x + 1, -36, mizz.x + 56, -37, MAT_INK, 0);
  }

  // --- square sails, top tier first so lower sails overlap their clews --------
  SP.pattern = d.sailPattern;
  SP.seam = d.seam;
  SP.seed = d.patchSeed;
  for (let mi = 0; mi < 3; mi++) {
    const m = MASTS[mi];
    const tiers = SAILS[mi];
    for (let ti = tiers.length - 1; ti >= 0; ti--) {
      const s = tiers[ti];
      if (!s) continue;
      if (ti === 3 && !d.royals) continue;
      const [yt, yb, wt, wb] = s;
      const ph = t * 0.9 + mi * 1.7 + ti * 0.6;
      const bulge = (1.1 + 0.7 * Math.sin(ph)) * wind;
      const sag = (2.2 + 0.9 * Math.sin(ph + 0.8)) * wind;
      const n = squareSail(m.x, yt, yb, wt, wb, bulge, sag);
      SP.x0 = m.x - wb / 2;
      SP.iw = 1 / wb;
      SP.y0 = yt;
      SP.ih = 1 / (yb - yt);
      SP.emblem = mi === 1 && ti === 0 && d.sailPattern === 3 ? 1 : 0;
      SP.ex = m.x;
      SP.ey = (yt + yb) / 2 + 1;
      SP.er = (yb - yt) * 0.28;
      R.fillPoly(PX, PY, n, MAT_SAIL, 0, sailShader);
      outline(R, n, 1, 0, MAT_INK);
      // yard: a dark spar slightly longer than the head of the sail
      R.rect(m.x - wt / 2 - 3, yt - 1.6, m.x + wt / 2 + 3, yt + 0.4, MAT_INK, 0);
      // sheets: lines from the clews down to the yard below
      const below = ti > 0 ? tiers[ti - 1] : null;
      if (below) {
        R.line(m.x - wb / 2, yb + sag * 0.2, m.x - below[2] / 2 + 2, below[0], MAT_INK, 0);
        R.line(m.x + wb / 2, yb + sag * 0.2, m.x + below[2] / 2 - 2, below[0], MAT_INK, 0);
      }
      // bunt lines: two faint vertical lines on the larger sails
      if (ti < 2) {
        R.line(m.x - wt * 0.2, yt + 1, m.x - wb * 0.2, yb + sag * 0.6, MAT_INK, 0, 3);
        R.line(m.x + wt * 0.2, yt + 1, m.x + wb * 0.2, yb + sag * 0.6, MAT_INK, 0, 3);
      }
    }
  }

  // --- head sails (jibs) -------------------------------------------------------
  const JIBS = [
    [fore.x - 2, -62, -128, -24, -97, -34],
    [fore.x - 2, -97, -163, -37, -118, -44],
    [fore.x - 2, -132, -184, -44, -138, -58],
  ];
  SP.seam = d.seam + 1;
  for (let j = 0; j < 3; j++) {
    const [hx, hy, tkx, tky, cx, cy] = JIBS[j];
    const b = wind * (1.4 + 0.5 * Math.sin(t * 1.1 + j));
    let n = 0;
    PX[n] = hx; PY[n++] = hy; // head
    // leech from head to clew, bowed downwind (left)
    for (let i = 1; i < 6; i++) { const s = i / 6; PX[n] = hx + (cx - hx) * s - b * Math.sin(Math.PI * s); PY[n++] = hy + (cy - hy) * s; }
    PX[n] = cx; PY[n++] = cy; // clew
    for (let i = 1; i < 5; i++) { const s = i / 5; PX[n] = cx + (tkx - cx) * s; PY[n++] = cy + (tky - cy) * s + 1.5 * Math.sin(Math.PI * s); }
    PX[n] = tkx; PY[n++] = tky; // tack
    SP.x0 = tkx; SP.iw = 1 / (hx - tkx);
    R.fillPoly(PX, PY, n, MAT_SAIL, 0, jibShader);
    outline(R, n, 0, n - 1, MAT_INK);
  }

  // --- bowsprit & jib boom -----------------------------------------------------
  R.quad(-116, -19, -120, -23.5, -176, -43, -175, -40, MAT_WOOD, 0.55, null);
  R.line(-118, -23, -176, -43, MAT_INK, 0);
  R.line(-160, -37, -190, -47, MAT_INK, 0);
  R.line(-150, -33, -152, -22, MAT_INK, 0); // dolphin striker
  R.line(-152, -22, -186, -45, MAT_INK, 0, 2); // martingale
  R.line(-152, -22, -128, -10, MAT_INK, 0, 2); // bobstay

  // --- hull ----------------------------------------------------------------------
  R.fillPoly(HULL_X, HULL_Y, HULL.length, MAT_WOOD, 0, hullShader);

  // trim band + gun ports
  const portY0 = -11;
  if (d.trim === 0 || d.trim === 2) {
    R.quad(-127, -12.5, 123, -12.5, 121, -7, -125, -7, MAT_WOOD, 0.95, null);
    R.line(-127, -13, 123, -13, MAT_INK, 0);
    R.line(-125, -7, 121, -7, MAT_INK, 0);
  } else {
    R.line(-128, -14, 124, -14, MAT_WOOD, 0.95);
  }
  if (d.trim === 2) {
    R.quad(-130, -19, 58, -19, 58, -17.5, -130, -17.5, MAT_WOOD, 0.95, null);
    R.quad(59, -25, 100, -25, 100, -23.5, 59, -23.5, MAT_WOOD, 0.95, null);
  }
  for (let i = 0; i < d.ports; i++) {
    const px = -100 + (196 * (i + 0.5)) / d.ports;
    if (d.trim === 1) R.rect(px - 2.5, portY0 - 1, px + 2.5, portY0 + 4, MAT_WOOD, 0.95, null);
    R.rect(px - 1.5, portY0, px + 1.5, portY0 + 3, MAT_INK, 0);
    // a run-out gun barrel poking from every other port
    if ((i + d.seed) % 2 === 0) R.line(px - 2, portY0 + 1, px - 4, portY0 + 1, MAT_INK, 0);
  }
  // main wale (dark heavy strake) and waterline shadow
  R.line(-124, -5, 120, -5, MAT_INK, 0);
  R.line(-123, -4, 119, -4, MAT_INK, 0);
  // stern: quarter gallery with windows (glow at night)
  R.quad(108, -27, 124, -27, 122, -15, 111, -15, MAT_WOOD, 0.62, null);
  R.line(108, -27, 111, -15, MAT_INK, 0);
  R.line(124, -27, 122, -15, MAT_INK, 0);
  R.line(111, -15, 122, -15, MAT_INK, 0);
  for (let i = 0; i < 3; i++) {
    const wx = 111 + i * 4;
    R.rect(wx, -24, wx + 2.6, -19.5, MAT_GLOW, 0.2, null);
  }
  R.line(109, -18, 123, -18, MAT_INK, 0);
  // figurehead and stem
  if (d.figurehead) {
    R.quad(-133, -20, -138, -23, -139, -18, -131, -13, MAT_WOOD, 0.85, null);
    R.line(-138, -23, -139, -18, MAT_INK, 0);
  }
  // anchor at the cathead
  R.line(-116, -16, -116, -8, MAT_INK, 0);
  R.line(-118, -9, -114, -9, MAT_INK, 0);
  R.line(-119, -10, -118, -8, MAT_INK, 0);
  R.line(-113, -10, -114, -8, MAT_INK, 0);
  R.line(-117, -15, -115, -15, MAT_INK, 0);
  // hull outline (not along the waterline)
  for (let k = 0; k < 14; k++) R.line(HULL_X[k], HULL_Y[k], HULL_X[k + 1], HULL_Y[k + 1], MAT_INK, 0);
  for (let k = 16; k < HULL.length; k++) {
    const j = (k + 1) % HULL.length;
    R.line(HULL_X[k], HULL_Y[k], HULL_X[j], HULL_Y[j], MAT_INK, 0);
  }

}

/**
 * Per-frame details drawn directly with the rock transform: flags, the crew
 * (between hull and rails so the rail crosses their feet), rails and lanterns.
 */
export function drawShipDetails(R, d, t, drawCrew) {
  drawPennant(R, d, t);
  drawEnsign(R, d, t);
  if (drawCrew) drawCrew();

  // --- rails with balusters (in front of the crew's legs) -----------------------------
  rail(R, -131, -99, -21);
  rail(R, -97, 58, -16);
  rail(R, 60, 100, -22);
  rail(R, 102, 127, -27);

  // --- lanterns -------------------------------------------------------------------------
  for (let i = 0; i < d.lanternPos.length; i++) {
    const [lx, ly, big] = d.lanternPos[i];
    drawLantern(R, lx, ly, big);
  }
}

function rail(R, x0, x1, deck) {
  // low rail: a cap line and short stanchions, so the crew's legs stay readable
  R.line(x0, deck - 2, x1, deck - 2, MAT_INK, 0);
  for (let x = x0; x <= x1; x += 8) R.line(x, deck - 1, x, deck - 1, MAT_INK, 0);
}
