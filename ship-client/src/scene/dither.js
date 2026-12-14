// Palette handling and the final 1-bit ordered dither.
import { BAYER } from './tables.js';

/** '#rrggbb' -> [r, g, b] */
export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Pack an RGB triple into a little-endian RGBA uint32 (ImageData byte order). */
export function packRGB(r, g, b) {
  return ((255 << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
}

/**
 * Threshold the luminance buffer `L` (floats, ~0..1) against the 8x8 Bayer matrix
 * and write exactly two colours (ink / paper) into `out32` (Uint32 view of ImageData).
 * Values <= 0 are always ink, values >= 1 always paper.
 */
export function ditherToImage(L, out32, w, h, ink, paper) {
  // unrolled by the 8-px Bayer period (w is a multiple of 8)
  let i = 0;
  for (let y = 0; y < h; y++) {
    const b = (y & 7) << 3;
    const t0 = BAYER[b], t1 = BAYER[b + 1], t2 = BAYER[b + 2], t3 = BAYER[b + 3];
    const t4 = BAYER[b + 4], t5 = BAYER[b + 5], t6 = BAYER[b + 6], t7 = BAYER[b + 7];
    for (let x = 0; x < w; x += 8, i += 8) {
      out32[i] = L[i] > t0 ? paper : ink;
      out32[i + 1] = L[i + 1] > t1 ? paper : ink;
      out32[i + 2] = L[i + 2] > t2 ? paper : ink;
      out32[i + 3] = L[i + 3] > t3 ? paper : ink;
      out32[i + 4] = L[i + 4] > t4 ? paper : ink;
      out32[i + 5] = L[i + 5] > t5 ? paper : ink;
      out32[i + 6] = L[i + 6] > t6 ? paper : ink;
      out32[i + 7] = L[i + 7] > t7 ? paper : ink;
    }
  }
}
