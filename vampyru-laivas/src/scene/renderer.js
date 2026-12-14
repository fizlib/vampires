// Per-instance scene renderer: sky, sea, ship, effects -> luminance -> 1-bit dither.
//
// Frame pipeline (all into preallocated typed arrays, no per-frame allocation):
//   1. rasterise the ship (+ crew) into material/albedo buffers with the rock transform
//   2. sky + sea background into the luminance buffer L
//   3. composite ship pixels over L (lit per material), masked by the water surface
//   4. ship reflection, lantern halos + water streaks, fog, splash particles, birds
//   5. caller overlays (crew leader lines), then Bayer dither to ink/paper ImageData
import {
  W, H, HZ, SHIP_CX, WL_Y, SIN, SIN_N, SIN_MASK, BAYER,
  getNoiseTex, TEXW, TEXH, TEXW_MASK, getSwirl,
} from './tables.js';
import { mulberry32 } from './rng.js';
import { Raster, blitRotated, MAT_WOOD, MAT_SAIL, MAT_INK, MAT_FIG, MAT_HALO, MAT_GLOW, MAT_PAPER, MAT_BAND } from './raster.js';
import {
  buildShip, drawShipBody, drawShipDetails, lanternCentre,
  SPRITE_OX, SPRITE_OY, SPRITE_W, SPRITE_H, HL_LINE, HL_GAP,
} from './ship.js';
import { ditherToImage } from './dither.js';

const MAX_PARTICLES = 96;
const MAX_RIPPLES = 8;
const COAST_W = 200;
const REFLECT_ROWS = 36;
/** Seconds between re-rasterising the ship body (sails breathing with the wind). */
const SPRITE_DT = 0.12;

export class Renderer {
  constructor(seed, compact) {
    this.R = new Raster(W, H);
    // unrotated ship body, re-rasterised a few times per second (sail billow)
    this.sprite = new Raster(SPRITE_W, SPRITE_H);
    this.sprite.setTransform(SPRITE_OX, SPRITE_OY, 0);
    this.spriteT = -1e9;
    // sky caches: static part (gradient, sun, moon, coast) and the finished rows;
    // a row is only recomputed when its drifting clouds moved by a whole pixel
    this.skyBuf = new Float32Array(W * HZ);
    this.rowOff = new Int32Array(HZ);
    this.skyStatic = new Float32Array(W * HZ);
    this.skyDisc = new Uint8Array(W * HZ);
    this.skySig = -1;
    this.skyStaticT = -1e9;
    this.skyDirty = true;
    this.dynSig = -1;
    this.swirlT = -1;
    this.L = new Float32Array(W * H);
    this.wave = new Float32Array(W * (H - HZ)); // sea wave value per pixel (for reflections)
    this.surf = new Float32Array(W); // water surface row per column
    this.image = new ImageData(W, H);
    this.out32 = new Uint32Array(this.image.data.buffer);
    this.tex = getNoiseTex();
    // particles: x, y, vx, vy, life, maxLife
    this.parts = new Float32Array(MAX_PARTICLES * 6);
    // ripples: x, y, age, alive
    this.ripples = new Float32Array(MAX_RIPPLES * 4);
    this.lanternScr = new Float32Array(16 * 3);
    this.crownX = 0;
    this.crownY = 0;
    this.crownAge = 99;
    this.nLanterns = 0;
    this.angle = 0;
    this.heave = 0;
    this.wind = 1;
    this.prevAngle = 0;
    this.angleVel = 0;
    this.compact = !!compact;
    this.crewCb = null;
    this.drawCrewBound = () => { if (this.crewCb) this.crewCb(this.R); };
    this.setSeed(seed);
  }

  setSeed(seed) {
    this.seed = seed | 0;
    this.design = buildShip(this.seed);
    this.spriteT = -1e9;
    this.buildEnv();
    this.skySig = -1;
  }

  setCompact(c) {
    this.compact = !!c;
    this.buildEnv();
    this.skyDirty = true;
    this.skySig = -1;
  }

  /** Static per-seed environment data: stars, wave rows, coastline. */
  buildEnv() {
    const r = mulberry32(this.seed * 31 + 7);
    const nStars = this.compact ? 50 : 110;
    this.stars = new Float32Array(nStars * 4);
    for (let i = 0; i < nStars; i++) {
      this.stars[i * 4] = Math.floor(r() * W);
      this.stars[i * 4 + 1] = Math.floor(Math.pow(r(), 1.25) * (HZ - 14));
      this.stars[i * 4 + 2] = 0.55 + r() * 0.5; // brightness (>0.98: a 4-point star)
      this.stars[i * 4 + 3] = r() * 6.28;
    }
    // sea rows: frequency (SIN index units per px), phase, speed for two wave trains
    this.rowF1 = new Float32Array(H);
    this.rowF2 = new Float32Array(H);
    this.rowP1 = new Float32Array(H);
    this.rowP2 = new Float32Array(H);
    this.rowS = new Float32Array(H);
    for (let y = HZ; y < H; y++) {
      const k = (y - HZ + 1) / (H - HZ);
      const lambda = 3 + 26 * Math.pow(k, 1.2); // stroke spacing grows towards the viewer
      this.rowF1[y] = SIN_N / lambda;
      this.rowF2[y] = (SIN_N / lambda) * (2.1 + r() * 0.5);
      // phase varies slowly with y so neighbouring rows form coherent wave bands
      this.rowP1[y] = (Math.sin(y * 0.55) * 0.5 + Math.sin(y * 0.17 + 1) * 0.8) * SIN_N + r() * 40;
      this.rowP2[y] = r() * SIN_N;
      this.rowS[y] = (0.7 + r() * 0.6) * (20 + 50 * k);
    }
    this.nLines = 34;
    this.lineP = new Float32Array(this.nLines * 3);
    for (let i = 0; i < this.lineP.length; i++) this.lineP[i] = r() * SIN_N;
    // harbour headland (only visible in harbour moods): a hill with a lighthouse at the
    // left edge (the rest of the horizon is hidden behind the ship's sails anyway)
    this.hill = new Float32Array(COAST_W);
    for (let x = 0; x < COAST_W; x++) {
      const u = x / 70;
      let h = u < 1 ? 16 * Math.cos(u * Math.PI * 0.5) + 3 * Math.sin(x * 0.35) * (1 - u) + 4 : 4 * Math.max(0, 1 - (x - 70) / 40);
      if (x >= 44 && x < 62) {
        // a few houses on the slope
        const hx = (x - 44) % 6;
        h = Math.max(h, 10 + (((x / 6) | 0) % 2) * 2 + (hx === 2 || hx === 3 ? 2 : 0));
      }
      this.hill[x] = Math.max(0, h);
    }
  }

  /** Bow spray: a fan of small drops thrown forward and up when the bow dips. */
  spawnSpray(x, y, count, power) {
    const P = this.parts;
    let made = 0;
    for (let i = 0; i < MAX_PARTICLES && made < count; i++) {
      if (P[i * 6 + 4] > 0) continue;
      const sp = (26 + Math.random() * 34) * power;
      const a = -0.35 - Math.random() * 0.9; // forward (left) and up
      P[i * 6] = x + (Math.random() - 0.3) * 8;
      P[i * 6 + 1] = y - 1 - Math.random() * 2;
      P[i * 6 + 2] = Math.sin(a) * sp * 0.9;
      P[i * 6 + 3] = -Math.cos(a) * sp;
      P[i * 6 + 5] = P[i * 6 + 4] = 0.45 + Math.random() * 0.45;
      made++;
    }
  }

  spawnSplash(x, y) {
    const P = this.parts;
    let made = 0;
    for (let i = 0; i < MAX_PARTICLES && made < 34; i++) {
      if (P[i * 6 + 4] > 0) continue;
      const a = (Math.random() - 0.5) * 1.9;
      const sp = 38 + Math.random() * 52;
      P[i * 6] = x + (Math.random() - 0.5) * 6;
      P[i * 6 + 1] = y - 1;
      P[i * 6 + 2] = Math.sin(a) * sp * 0.75;
      P[i * 6 + 3] = -Math.cos(a) * sp;
      P[i * 6 + 5] = P[i * 6 + 4] = 0.8 + Math.random() * 0.7;
      made++;
    }
    const RP = this.ripples;
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < MAX_RIPPLES; i++) {
        if (RP[i * 4 + 3] > 0) continue;
        RP[i * 4] = x; RP[i * 4 + 1] = y + 1 + k; RP[i * 4 + 2] = -k * 0.3; RP[i * 4 + 3] = 1;
        break;
      }
    }
    this.crownX = x;
    this.crownY = y;
    this.crownAge = 0;
  }

  updateEffects(dt) {
    const P = this.parts;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const o = i * 6;
      if (P[o + 4] <= 0) continue;
      P[o + 4] -= dt;
      P[o + 3] += 140 * dt; // gravity
      P[o] += P[o + 2] * dt;
      P[o + 1] += P[o + 3] * dt;
      if (P[o + 1] > WL_Y + 2 && P[o + 3] > 0) P[o + 4] = 0;
    }
    this.crownAge += dt;
    const RP = this.ripples;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (RP[i * 4 + 3] <= 0) continue;
      RP[i * 4 + 2] += dt;
      if (RP[i * 4 + 2] > 1.8) RP[i * 4 + 3] = 0;
    }
  }

  /**
   * Render one frame. `P` = current mood params, `t` = animation time (s),
   * `motion` = 0..1 motion scale (reduced-motion), `drawCrew(R)` draws figures,
   * `overlay(L)` draws anything on top of the final luminance (leader lines).
   */
  render(t, P, motion, drawCrew, overlay) {
    const R = this.R;
    const L = this.L;
    // ---- 1. ship ------------------------------------------------------------
    const rock = P.rock * motion;
    // pitch: a long swell plus a shorter chop; heave lags the pitch a little so the
    // ship rides over each swell (bow up, then the whole hull lifts, then bow down)
    const angle = rock * 0.021 * (0.7 * Math.sin(t * 0.55) + 0.3 * Math.sin(t * 1.31 + 1));
    this.heave = rock * 0.85 * Math.sin(t * 0.55 - 0.9) + rock * 0.25 * Math.sin(t * 1.31 + 0.2);
    // wind: slow gusts; fresher in rough moods
    const gust = 1 + 0.16 * Math.sin(t * 0.37) + 0.09 * Math.sin(t * 0.93 + 1.3) + 0.05 * Math.sin(t * 2.1);
    this.wind = gust * (0.82 + 0.18 * Math.min(1.6, P.rock)) * (motion < 1 ? 0.85 : 1);
    if (Math.abs(t - this.spriteT) > (this.compact ? SPRITE_DT * 2 : SPRITE_DT)) {
      this.spriteT = t;
      this.sprite.clear();
      drawShipBody(this.sprite, this.design, t, this.wind);
    }
    // bow spray when the bow bottoms out in a trough (pitch velocity turns upward)
    const vel = angle - this.prevAngle;
    if (motion >= 1 && this.angleVel < 0 && vel >= 0 && angle < -0.006 && P.rock > 0.6) {
      const d = this.design;
      R.setTransform(SHIP_CX, WL_Y + this.heave, angle);
      this.spawnSpray(R.X(d.stemX, 0) | 0, WL_Y, this.compact ? 8 : 14, Math.min(1.3, 0.6 + P.rock * 0.4));
    }
    if (vel !== 0) this.angleVel = vel;
    this.prevAngle = angle;
    this.angle = angle;
    R.clear();
    R.setTransform(SHIP_CX, WL_Y + this.heave, this.angle);
    blitRotated(R, this.sprite, SPRITE_OX, SPRITE_OY);
    this.crewCb = drawCrew;
    drawShipDetails(R, this.design, t, this.wind, drawCrew ? this.drawCrewBound : null);
    // lantern screen positions for halos
    const d = this.design;
    this.nLanterns = d.lanternPos.length;
    for (let i = 0; i < this.nLanterns; i++) {
      const [lx, ly] = lanternCentre(d, i);
      this.lanternScr[i * 3] = R.X(lx, ly);
      this.lanternScr[i * 3 + 1] = R.Y(lx, ly);
      this.lanternScr[i * 3 + 2] = d.lanternPos[i][2];
    }
    // water surface line
    const surf = this.surf;
    for (let x = 0; x < W; x++) {
      surf[x] = WL_Y + 0.7 * Math.sin(x * 0.13 + t * 2.1) + 0.45 * Math.sin(x * 0.29 - t * 1.4);
    }

    // ---- 2. background ------------------------------------------------------
    this.renderSky(t, P);
    this.renderSea(t, P);

    // ---- 3. composite ship ---------------------------------------------------
    const M = R.mat;
    const A = R.alb;
    const hullL = P.hull;
    const sailL = P.sail;
    const halo = P.figOutline;
    const glow = P.lantern * 1.15;
    const bx0 = R.bx0, bx1 = R.bx1;
    for (let y = R.by0; y <= R.by1; y++) {
      const row = y * W;
      for (let x = bx0; x <= bx1; x++) {
        const i = row + x;
        const m = M[i];
        if (m === 0) continue;
        if (y >= surf[x]) { M[i] = 0; continue; } // under water: hidden, and not reflected
        let v;
        switch (m) {
          case MAT_WOOD:
          case MAT_SAIL: {
            // hatch phase chosen in ship space (see ship.js), else by screen row
            let a = A[i];
            let lr;
            if (a > 15) { a -= HL_GAP; lr = false; } else if (a > 5) { a -= HL_LINE; lr = true; } else lr = y % 3 === (m === MAT_WOOD ? 1 : 0);
            v = engrave(a * (m === MAT_WOOD ? hullL : sailL), lr);
            break;
          }
          case MAT_HALO: v = halo > 0.02 ? halo : L[i]; break;
          case MAT_GLOW: { const b = A[i] * hullL; v = glow > b ? glow : b; break; }
          case MAT_PAPER: v = 1.1; break;
          case MAT_BAND: v = A[i] * hullL * hullL; break;
          default: v = 0; // ink, figures
        }
        L[i] = v;
      }
    }
    // foam where the hull meets the water: broken white streaks running aft
    const fo = (t * 14) | 0;
    for (let x = 1; x < W - 1; x++) {
      const y = surf[x] | 0;
      if (y <= 0 || y >= H) continue;
      const above = (y - 1) * W + x;
      if (M[above] !== 0 && M[above] !== MAT_FIG && ((x - fo) * 7 & 15) < 11) L[y * W + x] = 1.1;
    }

    // ---- 4. effects -----------------------------------------------------------
    this.renderReflection(t, P);
    this.renderSeaLines(t, P);
    this.renderWake(t, P, motion);
    if (P.lantern > 0.02) this.renderLanterns(t, P);
    if (P.fog > 0.02) this.renderFog(t, P);
    this.renderParticles();
    if (P.gulls > 0.02) this.renderBirds(t, P.gulls, false, P);
    if (P.bats > 0.02) this.renderBirds(t, P.bats, true, P);

    if (overlay) overlay(L);
  }

  /** Final step: dither to the two palette colours. */
  dither(ink, paper) {
    ditherToImage(this.L, this.out32, W, H, ink, paper);
    return this.image;
  }

  // -------------------------------------------------------------------------
  /**
   * The slowly-changing part of the sky (gradient, sun/moon glow and discs, rays,
   * coast). Cached; recomputed only while lighting changes or every ~2 s.
   */
  renderSkyStatic(t, P) {
    const S = this.skyStatic;
    const D = this.skyDisc;
    const tex = this.tex;
    const sunX = P.sunX, sunY = P.sunY, sunR = P.sunR;
    const sunR2 = sunR * sunR;
    const ringR2 = (sunR + 1.3) * (sunR + 1.3);
    const sunVis = P.sunVis;
    const sunGlow = P.sunGlow * sunVis;
    const sgR2 = P.sunGlowR * P.sunGlowR;
    const rays = P.sunRays * sunVis;
    const rayR = sunR * 5.5;
    const rayR2 = rayR * rayR;
    const moonX = P.moonX, moonY = P.moonY, moonR = Math.max(1, P.moonR);
    const moonR2 = moonR * moonR;
    const moonVis = P.moonVis;
    const moonGlow = P.moonGlow * moonVis;
    const mgR2 = P.moonGlowR * P.moonGlowR;
    const shX = moonX + moonR * P.moonPhase * 1.15;
    const shY = moonY - moonR * P.moonPhase * 0.35;
    const crater = P.moonCrater;
    const cScale = 26 / moonR;
    const coast = P.coast;
    const hill = this.hill;
    const coastLum = P.skyHor * 0.45;
    const rayPhase = t * 0.04;
    const sunRing = P.sunRing;
    const sunBars = P.sunBars;
    const moonPhase = P.moonPhase;
    for (let y = 0; y < HZ; y++) {
      const ky = y / HZ;
      const base = P.skyTop + (P.skyHor - P.skyTop) * Math.pow(ky, 1.6);
      const dys = y - sunY;
      const dys2 = dys * dys;
      const dym = y - moonY;
      const dym2 = dym * dym;
      const row = y * W;
      const sunRowNear = dys2 < rayR2 || dys2 < sunR2 * 4;
      const moonRowNear = dym2 < moonR2 * 1.1;
      for (let x = 0; x < W; x++) {
        let v = base;
        let disc = 0;
        if (sunGlow > 0.001 || sunVis > 0.01) {
          const dx = x - sunX;
          const d2 = dx * dx + dys2;
          v += (sunGlow * sgR2) / (d2 + sgR2);
          if (sunRowNear) {
            if (d2 < sunR2) {
              // engraved sun: optional hatch lines across its lower part (low sun)
              const rel = dys / sunR;
              const bar = sunBars > 0.05 && rel > 0.05 && (y % 3 === 0 || (rel > 0.55 && y % 3 === 1));
              v = v + ((bar ? v * (1 - sunBars) : 1.15) - v) * sunVis;
              disc = 1;
            }
            else if (d2 < ringR2) v = v + (v * (1 - sunRing * 0.9) - v) * sunVis;
            else if (rays > 0.01 && d2 < rayR2) {
              const ang = Math.atan2(dys, dx) / (Math.PI * 2) + rayPhase;
              const sn = SIN[((ang * 14 * SIN_N) | 0) & SIN_MASK];
              const fall = 1 - Math.sqrt(d2) / rayR;
              v += (sn > 0.2 ? 0.22 : sn < -0.2 ? -0.1 : 0) * rays * fall;
            }
          }
        }
        if (moonVis > 0.01) {
          const dx = x - moonX;
          const d2 = dx * dx + dym2;
          v += (moonGlow * mgR2) / (d2 + mgR2);
          if (moonRowNear && d2 < moonR2) {
            const sx = x - shX;
            const sy = y - shY;
            const inShadow = moonPhase > 0.02 && sx * sx + sy * sy < moonR2;
            if (!inShadow) {
              disc = 1;
              const tx = ((dx * cScale + 300) | 0) & TEXW_MASK;
              const ty = (dym * cScale * 0.4 + 60) | 0;
              const n = tex[(ty < 0 ? 0 : ty >= TEXH ? TEXH - 1 : ty) * TEXW + tx];
              const lim = d2 / moonR2;
              const mv = 1.3 - (n > 0.62 ? (n - 0.62) * crater * 6 : 0) - lim * lim * 0.12;
              v = v + (mv - v) * moonVis;
            }
          }
        }
        if (coast > 0.01 && x < COAST_W) {
          const top = HZ - hill[x];
          // lighthouse: tower, gallery, lit lantern room, roof
          const lhy = HZ - 20 - hill[24];
          let lh = -1;
          if (x >= 22 && x <= 27 && y >= lhy && y < top) lh = x === 22 || x === 27 ? 0 : ((y >> 2) & 1 ? 1.1 : 0.05);
          if (x >= 21 && x <= 28 && y === lhy) lh = 0; // gallery
          if (x >= 23 && x <= 26 && y >= lhy - 4 && y < lhy) lh = x === 23 || x === 26 ? 0 : 1.2; // lantern
          if (x >= 22 && x <= 27 && y >= lhy - 6 && y < lhy - 4 && Math.abs(x - 24.5) <= 2.5 - (lhy - 5 - y) * 1.5) lh = 0; // roof
          if (lh >= 0) {
            v = v + (lh - v) * coast;
            if (coast > 0.5) disc = 1;
          } else if (y >= top) {
            const edge = y < top + 1;
            v = v + ((edge ? 0 : coastLum) - v) * coast;
            if (edge && coast > 0.5) disc = 1; // engraved outline stays solid
          }
        }
        S[row + x] = v;
        D[row + x] = disc;
      }
    }
  }

  renderSky(t, P) {
    // refresh the cached static sky when the lighting moved (transition) or now and then
    const sig = P.sunX * 1.3 + P.sunY * 1.7 + P.moonX * 2.1 + P.moonY * 2.3 + P.moonR * 3.1 + P.skyTop * 11 +
      P.skyHor * 13 + P.sunGlow * 17 + P.moonGlow * 19 + P.coast * 23 + P.moonPhase * 29 + P.sunVis * 31 +
      P.moonVis * 37 + P.sunRays * 41 + P.sunR * 43;
    let full = this.skyDirty;
    if (sig !== this.skySig || t - this.skyStaticT > 2 || t < this.skyStaticT) {
      this.skySig = sig;
      this.skyStaticT = t;
      this.renderSkyStatic(t, P);
      full = true;
    }
    const dsig = P.clouds * 3 + P.cloudLum * 5 + P.cloudShade * 7 + P.cloudEdge * 11 + P.cloudSpeed * 13;
    if (dsig !== this.dynSig) { this.dynSig = dsig; full = true; }
    this.skyDirty = false;
    const cache = this.skyBuf;
    const rowOff = this.rowOff;
    const L = this.L;
    const S = this.skyStatic;
    const Dm = this.skyDisc;
    const tex = this.tex;
    const clouds = P.clouds;
    const cloudLum = P.cloudLum;
    const cloudShade = P.cloudShade;
    const cloudEdge = P.cloudEdge;
    const drift = t * 2.4 * P.cloudSpeed;
    const swirlOn = P.swirl > 0.01;
    const sw = swirlOn ? getSwirl() : null;
    const swirlAmp = P.swirl;
    // the swirl turns in small steps (~10 updates/s) so cached rows can be reused between
    const swirlT = ((t * 90) / 8 | 0) * 8;
    if (swirlOn && swirlT !== this.swirlT) { this.swirlT = swirlT; full = true; }
    const cloudsOn = clouds > 0.01;
    for (let y = 0; y < HZ; y++) {
      const ky = y / HZ;
      // cloud band: thin near the zenith, densest mid-sky, thinning at the horizon
      const band = y < 6 ? 0 : y < 26 ? (y - 6) / 20 : y > HZ - 30 ? Math.max(0.25, (HZ - y) / 30) : 1;
      const thr = 1 - clouds * 0.75 * band;
      const off = (drift * (1.5 - ky)) | 0;
      const row = y * W;
      // unchanged row (clouds have not moved a whole pixel): reuse the cached row
      if (!full && off === rowOff[y]) {
        L.set(cache.subarray(row, row + W), row);
        continue;
      }
      rowOff[y] = off;
      const trow = (y % TEXH) * TEXW;
      const trowUp = ((y + TEXH - 2) % TEXH) * TEXW;
      const trowDn = ((y + 3) % TEXH) * TEXW;
      const hatchRow = y % 3 === 0;
      for (let x = 0; x < W; x++) {
        const i = row + x;
        let v = S[i];
        if (Dm[i]) { L[i] = v; continue; }
        if (swirlOn) {
          // jester sky: hard-edged spiral bands, light and dark, slowly turning
          const sn = SIN[(((sw.phase[i] - swirlT) | 0) & SIN_MASK)];
          const a = swirlAmp * sw.amp[i];
          if (sn > 0.35) { L[i] = v + (1.1 - v) * a; continue; }
          if (sn < -0.35) { L[i] = v - v * a * 0.85; continue; }
        }
        // clouds: thresholded fBm; bright tops with an engraved contour, shaded bellies
        if (cloudsOn) {
          const tx = (x + off) & TEXW_MASK;
          const dd = tex[trow + tx] - thr;
          if (dd > 0) {
            const dens = dd > 0.05 ? 1 : dd / 0.05;
            const below = tex[trowDn + tx] - thr;
            // belly: where density falls off downwards the cloud is in its own shadow
            let c = cloudLum - cloudShade * (below < dd ? Math.min(1, (dd - below) * 9 + (below < 0 ? 0.5 : 0)) : 0);
            if (dd < 0.05 && tex[trowUp + tx] - thr <= 0) c = cloudEdge;
            L[i] = v + (c - v) * dens;
            continue;
          }
        }
        // engraved sky: tone is gathered into every third row (horizontal hatching)
        L[i] = hatch(v, hatchRow);
      }
      cache.set(L.subarray(row, row + W), row);
    }

    // stars (only where the sky is dark), twinkling
    if (P.stars > 0.01) {
      const S = this.stars;
      const n = S.length / 4;
      const amt = P.stars;
      for (let i = 0; i < n; i++) {
        const x = S[i * 4];
        const y = S[i * 4 + 1];
        const k = y * W + x;
        if (L[k] > 0.4) continue;
        const b = S[i * 4 + 2];
        const tw = 0.65 + 0.35 * Math.sin(t * (1.5 + b * 2) + S[i * 4 + 3]);
        const v = b * tw * amt * 1.2;
        if (v > L[k]) L[k] = v;
        if (b > 0.98 && !this.compact && x > 0 && x < W - 1 && y > 0) {
          const arm = v * 0.6;
          if (L[k - 1] < arm) L[k - 1] = arm;
          if (L[k + 1] < arm) L[k + 1] = arm;
          if (L[k - W] < arm) L[k - W] = arm;
          if (L[k + W] < arm && y + 1 < HZ) L[k + W] = arm;
        }
      }
    }
  }

  /** Sea base tone: a smooth gradient plus the sun/moon road (no per-pixel waves). */
  renderSea(t, P) {
    const L = this.L;
    const sunEl = Math.max(0, Math.min(1, (HZ + 4 - P.sunY) / 24));
    const moonEl = Math.max(0, Math.min(1, (HZ + 4 - P.moonY) / 24));
    const sunG = P.glitter * P.sunVis * sunEl * 0.35;
    const moonG = P.glitter * P.moonVis * moonEl * 0.35;
    for (let y = HZ; y < H; y++) {
      const row = y * W;
      if (y === HZ) {
        L.fill(P.horizon, row, row + W);
        continue;
      }
      const k = (y - HZ + 0.5) / (H - HZ);
      const base = P.seaFar + (P.seaNear - P.seaFar) * Math.sqrt(k);
      L.fill(hatch(base, (y - HZ) % 3 === 1), row, row + W);
      // a soft brighter road under the sun / moon
      const gw = 6 + k * 40;
      if (sunG > 0.01) this.road(row, P.sunX, gw, sunG);
      if (moonG > 0.01) this.road(row, P.moonX, gw * 0.7, moonG);
    }
  }

  road(row, cx, gw, amt) {
    const L = this.L;
    const x0 = Math.max(0, Math.floor(cx - gw));
    const x1 = Math.min(W - 1, Math.ceil(cx + gw));
    for (let x = x0; x <= x1; x++) {
      const g = 1 - Math.abs(x - cx) / gw;
      if (g > 0) L[row + x] += amt * g * g;
    }
  }

  /**
   * Engraved wave lines: ~34 wavy, broken strokes, dense at the horizon and
   * wide-spaced in the foreground. Ink by day, moonlit (paper) strokes at night.
   * Drawn after the ship and its reflection so they also break the reflection up.
   */
  renderSeaLines(t, P) {
    const L = this.L;
    const M = this.R.mat;
    const WV = this.wave;
    const surf = this.surf;
    const lineV = P.seaLine;
    const gapT = 1 - 2 * P.seaGap; // sin threshold above which a stroke is broken
    const ws = P.waveSpeed;
    const amp = P.waveAmp * 5;
    const sunEl = Math.max(0, Math.min(1, (HZ + 4 - P.sunY) / 24));
    const moonEl = Math.max(0, Math.min(1, (HZ + 4 - P.moonY) / 24));
    const sunG = P.glitter * P.sunVis * sunEl;
    const moonG = P.glitter * P.moonVis * moonEl;
    const K = SIN_N / 6.283;
    WV.fill(0);
    const N = this.nLines;
    for (let j = 0; j < N; j++) {
      const u = (j + 0.5) / N;
      const y0 = HZ + 1 + (H - HZ) * Math.pow(u, 1.75);
      const A = (0.25 + 2.4 * u * u) * amp;
      const f = (0.22 / (0.25 + 2.2 * u)) * K;
      const sp = ws * (0.6 + 0.8 * u) * K;
      const p1 = this.lineP[j * 3] + t * sp;
      const p2 = this.lineP[j * 3 + 1] - t * sp * 1.2;
      const p3 = this.lineP[j * 3 + 2] + t * sp * 0.25;
      const thick = u > 0.62;
      const sunX = P.sunX;
      const moonX = P.moonX;
      const gw = 3 + u * 40;
      const mw = 2 + u * 28;
      for (let x = 0; x < W; x++) {
        const s1 = SIN[((x * f + p1) | 0) & SIN_MASK];
        const yy = (y0 + A * (s1 + 0.45 * SIN[((x * f * 2.3 + p2) | 0) & SIN_MASK])) | 0;
        if (yy <= HZ || yy >= H) continue;
        if (yy >= surf[x] - 1 || M[yy * W + x] === 0) {
          // not on the ship (or below the waterline)
        } else continue;
        const i = yy * W + x;
        WV[(yy - HZ) * W + x] = 1;
        // glitter: strokes inside the sun / moon road turn into bright sparkles
        let dx = x - sunX;
        if (dx < 0) dx = -dx;
        if (sunG > 0.05 && dx < gw && s1 > 0.2 + dx / gw) { L[i] = 1.2; if (yy > HZ + 1) L[i - W] = 1.2 * sunG; continue; }
        let mx = x - moonX;
        if (mx < 0) mx = -mx;
        if (moonG > 0.05 && mx < mw && s1 > 0.15 + mx / mw) { L[i] = 1.2; continue; }
        if (SIN[((x * f * 0.55 + p3) | 0) & SIN_MASK] > gapT) continue; // broken stroke
        L[i] = lineV;
        if (thick && s1 < -0.35 && yy + 1 < H) L[i + W] = lineV;
      }
    }
  }

  /**
   * White water: the bow wave piled up against the stem ("a bone in her teeth"),
   * foam sliding aft along the hull, and a spreading wake behind the stern.
   * Contrast-aware so it reads in 1-bit on a light (day) or dark (night) sea:
   * the churned water is smoothed into a slick, foam is drawn as white with an ink
   * contour on a light sea and as bright flecks on a dark one.
   */
  renderWake(t, P, motion) {
    const L = this.L;
    const M = this.R.mat;
    const R = this.R;
    const d = this.design;
    const surf = this.surf;
    const light = P.seaFar + P.seaNear > 0.9;
    const FOAM = 1.15;
    const MARK = light ? 0 : 1.15; // turbulence strokes inside the slick
    const SLICK = light ? 1.1 : Math.min(0.08, P.seaNear);
    const sp = 15 * (0.6 + 0.4 * motion);
    const ts = t * sp;
    const tf = (t * 9) | 0;

    // --- wake: a widening fan of smoothed water behind the stern, streaked with foam
    const sx = R.X(d.sternWL, 0);
    for (let k = 0; k < 10; k++) {
      const y = WL_Y + 1 + k;
      if (y >= H) break;
      const x0 = (sx - 10 + k * 2.6) | 0;
      const len = 30 + k * 7;
      const row = y * W;
      for (let x = Math.max(0, x0); x < Math.min(W, x0 + len); x++) {
        const u = (x - x0) / len;
        const i = row + x;
        // slick dissolves towards its far end and outer edge
        if (BAYER[((y & 7) << 3) | (x & 7)] > (1 - u) * 1.3 - k * 0.04) continue;
        const s = SIN[(((x - ts * 0.8) * 26 + k * 157) | 0) & SIN_MASK];
        const s2 = SIN[(((x - ts * 0.45) * 9 + k * 93) | 0) & SIN_MASK];
        const f = s * 0.65 + s2 * 0.35;
        if (f > 0.42 + u * 0.4) L[i] = k < 2 && light ? FOAM : light ? MARK : FOAM;
        else L[i] = SLICK;
      }
    }

    // --- foam sliding aft along the hull just below the waterline
    const bx = R.X(d.stemX, 0);
    for (let k = 1; k <= 3; k++) {
      const y = WL_Y + k;
      if (y >= H) break;
      const x0 = (bx + 2 + k * 3) | 0;
      const x1 = (bx + 80 - k * 16) | 0;
      for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
        const s = SIN[(((x - ts) * 30 + k * 211) | 0) & SIN_MASK];
        const fade = (x - x0) / (x1 - x0 + 1);
        const i = y * W + x;
        if (s > 0.3 + fade * 0.6) {
          L[i] = FOAM;
          if (light && y + 1 < H && L[i + W] > 0.5) L[i + W] = 0;
        } else if (light && k === 1) L[i] = SLICK;
      }
    }

    // --- bow wave: a white mound against the stem, rising as the bow dips
    const dip = Math.max(-1, Math.min(1, -this.angle / 0.018)); // 1 = bow down
    const crest = (3 + 1.8 * dip) * (0.75 + 0.25 * this.wind);
    for (let dx = -8; dx <= 44; dx++) {
      const x = (bx + dx) | 0;
      if (x < 1 || x >= W - 1) continue;
      // steep face forward of the stem, long tail running aft along the hull
      const prof = dx < 1 ? Math.max(0, (dx + 8) / 9) : Math.max(0, 1 - (dx - 1) / 43);
      const hh = prof * crest + (0.6 + 0.4 * prof) * Math.sin(t * 6.5 - dx * 0.55) * prof;
      const ys = surf[x] | 0;
      const top = Math.round(ys - hh);
      for (let y = top; y <= ys + 1; y++) {
        if (y < 1 || y >= H) continue;
        // a few ink curls in the churn, travelling aft
        if (dx > 4 && y > top + 1 && ((x * 3 + y * 5 - tf) % 11) === 0) { L[y * W + x] = 0; continue; }
        L[y * W + x] = FOAM;
      }
      // engraved contour over the sea (not over the hull)
      const ty = top - 1;
      if (prof > 0.1 && ty > 0 && M[ty * W + x] === 0 && (light || L[ty * W + x] > 0.5)) L[ty * W + x] = 0;
      if (light && dx < 1 && ys + 2 < H) L[(ys + 2) * W + x] = 0;
    }
  }

  /** Mirror the (already lit) ship into the water just below the waterline. */
  renderReflection(t, P) {
    const L = this.L;
    const M = this.R.mat;
    const k0 = P.reflect;
    const wl = WL_Y + 1;
    const ph = t * 3;
    for (let y = wl; y < wl + REFLECT_ROWS && y < H; y++) {
      const dy = y - wl;
      const fade = k0 * (1 - dy / REFLECT_ROWS);
      const sy = wl - 2 - dy - ((dy * 0.15) | 0);
      if (sy < 0) break;
      const xoff = Math.round(Math.sin(y * 1.7 + ph) * (0.6 + dy * 0.06));
      const row = y * W;
      const srow = sy * W;
      for (let x = 2; x < W - 2; x++) {
        const si = srow + x + xoff;
        if (M[si] === 0) continue;
        const src = L[si] * 0.8;
        const i = row + x;
        L[i] = L[i] + (src - L[i]) * fade;
      }
    }
  }

  renderLanterns(t, P) {
    const L = this.L;
    const M = this.R.mat;
    const amt = P.lantern;
    for (let n = 0; n < this.nLanterns; n++) {
      const cx = this.lanternScr[n * 3];
      const cy = this.lanternScr[n * 3 + 1];
      const big = this.lanternScr[n * 3 + 2] > 0;
      const flick = 0.9 + 0.1 * Math.sin(t * 9 + n * 2.1) * Math.sin(t * 5.3 + n);
      const r = (big ? 26 : 19) * (0.97 + 0.03 * flick);
      const r2 = r * r;
      const s = amt * 1.15 * flick;
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(W - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(H - 1, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;
          const i = y * W + x;
          const m = M[i];
          if (m === MAT_INK || m === MAT_FIG) continue;
          const f = 1 - d2 / r2;
          L[i] += s * f * f * f;
        }
      }
      // broken vertical streak on the water below the lantern
      const sx = cx | 0;
      for (let y = WL_Y + 2; y < Math.min(H, WL_Y + 30); y += 1) {
        const dy = y - WL_Y;
        if ((y + ((t * 5) | 0)) % 3 === 0) continue;
        const x = sx + Math.round(Math.sin(y * 0.9 + t * 3 + n) * (1 + dy * 0.05));
        if (x < 0 || x >= W) continue;
        const v = amt * (1.05 - dy / 30);
        const i = y * W + x;
        if (v > L[i]) L[i] = v;
      }
    }
  }

  renderFog(t, P) {
    const L = this.L;
    const tex = this.tex;
    const amt = P.fog;
    const lum = P.fogLum;
    const M = this.R.mat;
    const drift = t * 3.5;
    const y0 = HZ - 16;
    for (let y = y0; y < H; y++) {
      // fog hugs the sea: strongest just above the waterline, thin near the horizon
      const ky = y < HZ ? (y - y0) / 16 : y < WL_Y ? 1 : Math.max(0, 1 - (y - WL_Y) / 30);
      const thr = 1 - amt * 0.7 * ky;
      const trow = ((y * 3) % TEXH) * TEXW;
      const off = (drift * (0.6 + (y - y0) / 80)) | 0;
      const row = y * W;
      const hrow = y % 3 === 2;
      for (let x = 0; x < W; x++) {
        const n = tex[trow + (((x >> 1) + off + 200) & TEXW_MASK)];
        const d = n - thr;
        if (d <= 0) continue;
        const i = row + x;
        if (M[i] !== 0) continue; // fog lies behind the ship: keep the crew readable
        const dens = d > 0.15 ? 0.6 : d * 4;
        // misty streaks: the fog tone is hatched too, so it reads as drifting lines
        L[i] = hatch(L[i] + (lum - L[i]) * dens, hrow);
      }
    }
  }

  renderParticles() {
    const L = this.L;
    const P = this.parts;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const o = i * 6;
      if (P[o + 4] <= 0) continue;
      const x = P[o] | 0;
      const y = P[o + 1] | 0;
      if (x < 0 || x >= W || y < 1 || y >= H - 1) continue;
      const life = P[o + 4] / P[o + 5];
      if (BAYER[((y & 7) << 3) | (x & 7)] > life + 0.25) continue; // dissolve out
      // a drop: paper core with an ink rim so it reads on any background
      L[y * W + x] = 1.2;
      if (P[o + 3] < 0) L[(y - 1) * W + x] = 1.2;
      L[(y + 1) * W + x] = 0;
      if (x + 1 < W && L[y * W + x + 1] > 0.5) L[y * W + x + 1] = 0;
    }
    // splash crown: a burst of white water rising and collapsing at the entry point,
    // paper body with an ink rim so it reads against the dark hull and light sea
    if (this.crownAge < 0.8) {
      const a = this.crownAge / 0.8;
      const hgt = Math.sin(Math.min(1, a * 1.4) * Math.PI) * 20 + 2;
      const half = 4 + a * 5;
      const cx = this.crownX;
      const cy = this.crownY + 1;
      const fade = a < 0.5 ? 1 : 1 - (a - 0.5) * 2;
      for (let dx = -half - 1; dx <= half + 1; dx++) {
        const x = (cx + dx) | 0;
        if (x < 0 || x >= W) continue;
        const u = Math.min(1, Math.abs(dx) / half);
        const outside = Math.abs(dx) > half;
        // crown profile: spiky rim, lower in the middle
        const spike = ((x * 7) % 3) === 0 ? 1.0 : 0.8;
        const top = outside ? 0 : hgt * (0.5 + 0.5 * u * u) * spike * (1 - u * 0.35);
        for (let k = 0; k <= top + 1; k++) {
          const y = (cy - k) | 0;
          if (y < 0 || y >= H) continue;
          if (fade < 1 && BAYER[((y & 7) << 3) | (x & 7)] > fade) continue;
          L[y * W + x] = k > top - 1 || outside ? 0 : 1.2;
        }
      }
    }
    const RP = this.ripples;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (RP[i * 4 + 3] <= 0 || RP[i * 4 + 2] < 0) continue;
      const age = RP[i * 4 + 2];
      const rx = 3 + age * 16;
      const ry = rx * 0.28;
      const life = 1 - age / 1.8;
      const steps = (rx * 5) | 0;
      for (let s = 0; s < steps; s++) {
        const a = (s / steps) * Math.PI * 2;
        const x = Math.round(RP[i * 4] + Math.cos(a) * rx);
        const y = Math.round(RP[i * 4 + 1] + Math.sin(a) * ry);
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        if (BAYER[((y & 7) << 3) | (x & 7)] > life) continue;
        L[y * W + x] = s & 1 ? 1.2 : 0;
      }
    }
  }

  /** Gulls by day, bats around the blood moon. Tiny 2-frame sprites. */
  renderBirds(t, amount, bats, P) {
    const L = this.L;
    const n = bats ? 7 : this.compact ? 3 : 5;
    for (let i = 0; i < n; i++) {
      if (i / n >= amount) break;
      let x;
      let y;
      if (bats) {
        const f = 0.7 + (i % 3) * 0.25;
        x = P.moonX + Math.cos(t * 0.9 * f + i * 2.3) * (P.moonR + 14 + i * 5) + Math.sin(t * 3.1 + i) * 3;
        y = P.moonY + Math.sin(t * 1.3 * f + i * 1.7) * (P.moonR * 0.7 + 8 + i * 2) + Math.cos(t * 4 + i) * 2;
      } else {
        const speed = 7 + (i % 3) * 3;
        x = W + 30 - ((i * 113 + t * speed) % (W + 60));
        y = 18 + ((i * 37) % 60) + Math.sin(t * 0.6 + i * 1.9) * 5;
      }
      const flap = ((t * (bats ? 9 : 4.5) + i * 1.3) | 0) & 1;
      const xi = x | 0;
      const yi = y | 0;
      // gull: "v" / "-v-"; bat: jagged wings
      if (bats) {
        if (flap) {
          plotL(L, xi - 3, yi - 1, 0); plotL(L, xi - 2, yi, 0); plotL(L, xi - 1, yi, 0); plotL(L, xi, yi, 0);
          plotL(L, xi + 1, yi, 0); plotL(L, xi + 2, yi, 0); plotL(L, xi + 3, yi - 1, 0); plotL(L, xi, yi + 1, 0);
        } else {
          plotL(L, xi - 3, yi + 1, 0); plotL(L, xi - 2, yi, 0); plotL(L, xi - 1, yi, 0); plotL(L, xi, yi, 0);
          plotL(L, xi + 1, yi, 0); plotL(L, xi + 2, yi, 0); plotL(L, xi + 3, yi + 1, 0); plotL(L, xi, yi - 1, 0);
        }
      } else if (flap) {
        plotL(L, xi - 2, yi - 1, 0); plotL(L, xi - 1, yi, 0); plotL(L, xi, yi + 1, 0);
        plotL(L, xi + 1, yi, 0); plotL(L, xi + 2, yi - 1, 0);
      } else {
        plotL(L, xi - 2, yi + 1, 0); plotL(L, xi - 1, yi, 0); plotL(L, xi, yi, 0);
        plotL(L, xi + 1, yi, 0); plotL(L, xi + 2, yi + 1, 0);
      }
    }
  }
}

/**
 * Engraving-style tone: the tone of three rows is gathered into one row, so mid
 * tones become horizontal hatch lines (dark lines on light, light lines on dark)
 * instead of an even dot screen. Returns the value for this row.
 */
function hatch(v, lineRow) {
  if (v >= 1) return v;
  if (v <= 0) return v;
  if (v >= 0.5) {
    const dk = (1 - v) * 3;
    return lineRow ? 1 - (dk > 1 ? 1 : dk) : 1 - (dk > 1 ? (dk - 1) * 0.5 : 0);
  }
  const lt = v * 3;
  return lineRow ? (lt > 1 ? 1 : lt) : lt > 1 ? (lt - 1) * 0.5 : 0;
}

/**
 * Crisper engraving for the ship: hatch lines snap to solid ink (or solid light on
 * dark) quickly, so shading reads as clean strokes rather than dither noise.
 */
function engrave(v, lineRow) {
  if (v >= 1) return v;
  if (v <= 0) return v;
  if (v >= 0.5) {
    const dk = (1 - v) * 3;
    if (lineRow) return dk > 0.25 ? 0 : 1;
    return dk > 1 ? 1 - (dk - 1) * 0.5 : 1;
  }
  const lt = v * 3;
  if (lineRow) return lt > 0.5 ? 1 : lt * 2;
  return lt > 1 ? (lt - 1) * 0.5 : 0;
}

function plotL(L, x, y, v) {
  if (x < 0 || y < 0 || x >= W || y >= HZ) return;
  L[y * W + x] = v;
}

/** Dotted leader line (alternating ink/paper) so it reads on any background. */
export function leaderLine(L, x0, y0, x1, y1) {
  x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let s = 0;
  for (;;) {
    if (x0 >= 0 && y0 >= 0 && x0 < W && y0 < H) L[y0 * W + x0] = s & 1 ? 1.2 : 0;
    s++;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}
