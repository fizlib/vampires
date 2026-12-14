// Crew figures: tiny 1-bit sprites (7 x 12 px) composed from hat / head / body parts.
// Sprites are compiled once into flat offset lists (ink pixels + outline pixels).
import { BAYER } from './tables.js';
import { MAT_FIG, MAT_HALO } from './raster.js';

export const FIG_H = 12;

// Rows 0-2: hat. All drawn facing LEFT (the ship's heading); mirrored for right.
const HATS = [
  ['.......', '..###..', '.#####.'], // tricorn
  ['...#...', '..###..', '..###..'], // knit cap with bobble
  ['.......', '..###..', '..####.'], // bandana, knot behind
  ['.......', '.......', '..###..'], // bare head / short hair
  ['..###..', '..###..', '#######'], // tall hat with brim (captain-ish)
  ['.......', '..##...', '..####.'], // pony-tail
];
const HEAD = ['.####..', '..###..'];
const BODIES = [
  // shirt
  ['...#...', '.#####.', '#.###.#', '#.###.#', '..###..', '..#.#..', '..#.#..'],
  // long coat
  ['...#...', '.#####.', '#.###.#', '#.###.#', '.#####.', '.##.##.', '..#.#..'],
  // skirt / dress
  ['...#...', '.#####.', '#.###.#', '#.###.#', '.#####.', '.#####.', '..#.#..'],
];
const WALK_LEGS = ['.#...#.', '#.....#'];
const ARMS_OUT = ['#######', '..###..', '..###..'];
const FALLING = [
  '.......', '#.....#', '#.###.#', '.#####.', '..###..', '...#...',
  '..###..', '..###..', '..###..', '..###..', '.#...#.', '#.....#',
];

export const POSE_IDLE = 0;
export const POSE_WALK = 1;
export const POSE_ARMS = 2;
export const POSE_FALL = 3;

const cache = new Map();

function compose(hat, body, pose) {
  if (pose === POSE_FALL) return FALLING.slice();
  const rows = [...HATS[hat], ...HEAD, ...BODIES[body]];
  if (pose === POSE_WALK) { rows[10] = WALK_LEGS[0]; rows[11] = WALK_LEGS[1]; }
  if (pose === POSE_ARMS) { rows[6] = ARMS_OUT[0]; rows[7] = ARMS_OUT[1]; rows[8] = ARMS_OUT[2]; }
  return rows;
}

/**
 * Get a compiled sprite: { ink: Int8Array [dx,dy,...], halo: Int8Array [dx,dy,...] }
 * Offsets are relative to the feet (bottom centre).
 */
export function getSprite(hat, body, pose, facing) {
  const key = hat * 1000 + body * 100 + pose * 10 + (facing > 0 ? 1 : 0);
  let s = cache.get(key);
  if (s) return s;
  const rows = compose(hat % HATS.length, body % BODIES.length, pose);
  const ink = [];
  const on = new Set();
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < 7; x++) {
      if (rows[y][x] === '#') {
        const dx = facing > 0 ? 3 - x : x - 3;
        const dy = y - rows.length;
        ink.push(dx, dy);
        on.add(dx * 100 + dy);
      }
    }
  }
  const halo = [];
  const seen = new Set();
  for (let i = 0; i < ink.length; i += 2) {
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = ink[i] + ox;
      const ny = ink[i + 1] + oy;
      const k = nx * 100 + ny;
      if (ny >= 0 || on.has(k) || seen.has(k)) continue;
      seen.add(k);
      halo.push(nx, ny);
    }
  }
  s = { ink: Int8Array.from(ink), halo: Int8Array.from(halo) };
  cache.set(key, s);
  return s;
}

export const HAT_COUNT = HATS.length;
export const BODY_COUNT = BODIES.length;

/**
 * Draw a sprite with its feet at screen (sx, sy). `alpha` < 1 dissolves it with the
 * Bayer pattern (a 1-bit fade). `halo` draws a thin outline (readability at night).
 */
export function drawSprite(R, spr, sx, sy, alpha, halo) {
  const { w, h, mat, alb } = R;
  if (halo) {
    const hl = spr.halo;
    for (let i = 0; i < hl.length; i += 2) {
      const x = sx + hl[i];
      const y = sy + hl[i + 1];
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      if (alpha < 1 && BAYER[((y & 7) << 3) | (x & 7)] > alpha) continue;
      const k = y * w + x;
      if (mat[k] === MAT_FIG) continue;
      mat[k] = MAT_HALO;
      alb[k] = 1;
    }
  }
  const ink = spr.ink;
  for (let i = 0; i < ink.length; i += 2) {
    const x = sx + ink[i];
    const y = sy + ink[i + 1];
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    if (alpha < 1 && BAYER[((y & 7) << 3) | (x & 7)] > alpha) continue;
    const k = y * w + x;
    mat[k] = MAT_FIG;
    alb[k] = 0;
  }
}
