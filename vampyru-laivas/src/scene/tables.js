// Shared, lazily-built lookup tables used by every ShipScene instance.
// Everything here is computed once per page and is read-only afterwards.
import { mulberry32 } from './rng.js';

/** Internal (low) resolution of the scene. 16:9, upscaled with crisp pixels. */
export const W = 384;
export const H = 216;
/** Horizon row. */
export const HZ = 120;
/** Screen position of the ship's origin (centre of the hull at the waterline). */
export const SHIP_CX = 200;
export const WL_Y = 177;

/** Sine lookup table: 1024 entries per full turn (index with `& SIN_MASK`). */
export const SIN_N = 1024;
export const SIN_MASK = SIN_N - 1;
export const SIN = new Float32Array(SIN_N);
for (let i = 0; i < SIN_N; i++) SIN[i] = Math.sin((i / SIN_N) * Math.PI * 2);

/** 8x8 Bayer ordered-dither thresholds in (0, 1), row-major. */
export const BAYER = (() => {
  let m = [[0]];
  let size = 1;
  while (size < 8) {
    const n = [];
    for (let y = 0; y < size * 2; y++) n.push(new Array(size * 2));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = m[y][x] * 4;
        n[y][x] = v;
        n[y][x + size] = v + 2;
        n[y + size][x] = v + 3;
        n[y + size][x + size] = v + 1;
      }
    }
    m = n;
    size *= 2;
  }
  const out = new Float32Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out[y * 8 + x] = (m[y][x] + 0.5) / 64;
  return out;
})();

/** Noise texture size (horizontally tileable). */
export const TEXW = 512;
export const TEXH = 128;
export const TEXW_MASK = TEXW - 1;

let noiseTex = null;
/**
 * Horizontally tileable value-noise fBm (values ~0..1). Cells are wider than tall,
 * which gives long, flat cloud banks and fog wisps.
 */
export function getNoiseTex() {
  if (noiseTex) return noiseTex;
  const rnd = mulberry32(1337);
  const out = new Float32Array(TEXW * TEXH);
  let ampSum = 0;
  const octaves = [
    [128, 40, 0.5],
    [64, 20, 0.26],
    [32, 10, 0.14],
    [16, 5, 0.07],
    [8, 3, 0.03],
  ];
  for (const [cw, ch, amp] of octaves) {
    ampSum += amp;
    const gw = TEXW / cw; // integer: texture tiles horizontally
    const gh = Math.ceil(TEXH / ch) + 1;
    const grid = new Float32Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    for (let y = 0; y < TEXH; y++) {
      const fy = y / ch;
      const iy = Math.floor(fy);
      let ty = fy - iy;
      ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < TEXW; x++) {
        const fx = x / cw;
        const ix = Math.floor(fx);
        let tx = fx - ix;
        tx = tx * tx * (3 - 2 * tx);
        const x0 = ix % gw;
        const x1 = (ix + 1) % gw;
        const a = grid[iy * gw + x0];
        const b = grid[iy * gw + x1];
        const c = grid[(iy + 1) * gw + x0];
        const d = grid[(iy + 1) * gw + x1];
        const top = a + (b - a) * tx;
        const bot = c + (d - c) * tx;
        out[y * TEXW + x] += (top + (bot - top) * ty) * amp;
      }
    }
  }
  // normalise to 0..1 with a little contrast stretch
  let lo = 1e9;
  let hi = -1e9;
  for (let i = 0; i < out.length; i++) {
    out[i] /= ampSum;
    if (out[i] < lo) lo = out[i];
    if (out[i] > hi) hi = out[i];
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  noiseTex = out;
  return out;
}

/** Centre of the jester's swirl in the sky. */
export const SWIRL_X = 292;
export const SWIRL_Y = 52;
let swirl = null;
/**
 * Polar field for the jester sky: per sky pixel a spiral phase (in SIN index units)
 * and an amplitude falloff. Computed once so no atan2/log per frame.
 */
export function getSwirl() {
  if (swirl) return swirl;
  const phase = new Float32Array(W * HZ);
  const amp = new Float32Array(W * HZ);
  for (let y = 0; y < HZ; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - SWIRL_X;
      const dy = (y - SWIRL_Y) * 1.25;
      const r = Math.sqrt(dx * dx + dy * dy) + 0.001;
      const ang = Math.atan2(dy, dx);
      // 3 spiral arms, twisting with log(r)
      phase[y * W + x] = ((ang * 3) / (Math.PI * 2)) * SIN_N + Math.log(r) * 300;
      amp[y * W + x] = Math.min(1, r / 14) * Math.max(0, 1 - r / 260) * 0.9;
    }
  }
  swirl = { phase, amp };
  return swirl;
}
