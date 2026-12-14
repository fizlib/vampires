// Ties a canvas + DOM overlay to the renderer and crew controller.
// Owns the animation loop: ~20 fps cap, paused when off-screen or the tab is
// hidden, slowed down under prefers-reduced-motion, palette/lighting transitions.
import { W, H } from './tables.js';
import { Renderer } from './renderer.js';
import { CrewController } from './crew.js';
import { MOODS, copyParams, lerpParams } from './moods.js';
import { PALETTES } from '../theme.js';
import { hexToRgb, packRGB } from './dither.js';
import { smoothstep } from './rng.js';

const TRANSITION_MS = 2500;

export class SceneEngine {
  constructor({ canvas, root, seed, compact, mood, labelEls }) {
    this.frame = this.frame.bind(this);
    // callbacks handed to the renderer every frame (bound once: no per-frame closures)
    this.now = 0;
    this.dt = 0.05;
    this.drawCrewCb = (raster) => this.crew.drawFigures(raster, this.t, this.now, true);
    this.overlayCb = (L) => this.crew.updateLabels(this.renderer.R, L, this.now, this.t, this.dt);
    this.canvas = canvas;
    this.root = root;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.labelEls = labelEls;
    this.renderer = new Renderer(seed, compact);
    this.crew = new CrewController();
    this.crew.renderer = this.renderer;
    this.compact = !!compact;
    this.crowded = false;

    // mood state
    // object spread gives V8 fast (in-object) properties; the render loops read these a lot
    this.P = { ...(MOODS[mood] || MOODS.morning) };
    this.from = { ...this.P };
    this.to = MOODS[mood] || MOODS.morning;
    this.mood = mood;
    this.tStart = -1e9;
    const pal = PALETTES[mood] || PALETTES.morning;
    this.inkFrom = hexToRgb(pal.ink); this.inkTo = this.inkFrom.slice(); this.ink = this.inkFrom.slice();
    this.paperFrom = hexToRgb(pal.paper); this.paperTo = this.paperFrom.slice(); this.paper = this.paperFrom.slice();
    this.cssInk = ''; this.cssPaper = '';

    // loop state
    this.t = Math.random() * 100; // animation time (s), desynchronises multiple ships
    this.last = 0;
    this.raf = 0;
    this.visible = true;
    this.pageVisible = typeof document === 'undefined' ? true : !document.hidden;
    this.destroyed = false;

    this.mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reduced = !!(this.mql && this.mql.matches);
    this.onMotion = () => { this.reduced = !!this.mql.matches; };
    if (this.mql) this.mql.addEventListener?.('change', this.onMotion);

    this.onVis = () => { this.pageVisible = !document.hidden; this.updateRunning(); };
    document.addEventListener('visibilitychange', this.onVis);

    if (typeof IntersectionObserver !== 'undefined') {
      this.io = new IntersectionObserver((entries) => {
        for (const e of entries) this.visible = e.isIntersecting;
        this.updateRunning();
      }, { rootMargin: '64px' });
      this.io.observe(root);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.onResize());
      this.ro.observe(root);
    }
    this.onFonts = () => { this.crew.measureDirty = true; };
    if (document.fonts) {
      document.fonts.ready.then(() => { if (!this.destroyed) this.onFonts(); });
      document.fonts.addEventListener?.('loadingdone', this.onFonts);
    }
    this.onResize();
    this.applyPaletteCSS();
    this.updateRunning();
  }

  // --- configuration ----------------------------------------------------------
  setMood(mood) {
    if (mood === this.mood || !MOODS[mood]) return;
    this.mood = mood;
    copyParams(this.from, this.P);
    this.to = MOODS[mood];
    this.inkFrom = this.ink.slice();
    this.paperFrom = this.paper.slice();
    const pal = PALETTES[mood] || PALETTES.morning;
    this.inkTo = hexToRgb(pal.ink);
    this.paperTo = hexToRgb(pal.paper);
    this.tStart = performance.now();
    this.kick();
  }

  setSeed(seed) {
    if (seed === this.renderer.seed) return;
    this.renderer.setSeed(seed);
    this.kick();
  }

  setCompact(c) {
    c = !!c;
    if (c === this.compact) return;
    this.compact = c;
    this.renderer.setCompact(c);
    this.onResize();
  }

  setLabels(on) {
    this.crew.labels = !!on;
  }

  setPlate(el) {
    this.crew.plateEl = el;
    this.crew.plateT = '';
    this.crew.measureDirty = true;
  }

  setCrew(items) {
    this.crew.sync(items, performance.now());
    this.crew.bindLabels(this.labelEls);
    const n = items.filter((c) => c.alive !== false && !c.removing).length;
    const crowded = n > 10;
    if (crowded !== this.crowded) { this.crowded = crowded; this.onResize(); }
    this.kick();
  }

  onResize() {
    const w = this.root.clientWidth || W;
    this.crew.scale = w / W;
    this.small = w < 520;
    // label font: scales with the scene, readable minimum on phones
    // (compact: phones ~360 px -> ~9.4 px; normal: 600 px -> 11 px, 1400 px -> ~24 px)
    let f = this.compact ? Math.min(15, Math.max(9, w * 0.026)) : Math.min(24, Math.max(11, w * 0.0175));
    if (this.crowded) f = Math.max(this.compact ? 8.5 : 10, f * 0.9);
    this.root.style.setProperty('--ss-font', `${f.toFixed(2)}px`);
    this.crew.measureDirty = true;
    this.kick();
  }

  // --- loop ---------------------------------------------------------------------
  updateRunning() {
    const run = this.visible && this.pageVisible && !this.destroyed;
    if (run && !this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  /** Make sure at least one frame renders soon (e.g. after a prop change). */
  kick() {
    this.updateRunning();
  }

  frame(now) {
    this.raf = requestAnimationFrame(this.frame);
    // ~20 fps; small (phone / thumbnail) instances 14 fps; reduced motion 10 fps
    const minDt = this.reduced ? 100 : this.small ? 1000 / 14 : 50;
    if (this.last && now - this.last < minDt - 2) return;
    const dt = this.last ? Math.min(0.15, (now - this.last) / 1000) : 1 / 20;
    this.last = now;
    this.step(now, dt);
  }

  step(now, dt) {
    const speed = this.reduced ? 0.3 : 1;
    const motion = this.reduced ? 0.3 : 1;
    this.t += dt * speed;
    // lighting + palette transition
    const u = Math.min(1, (now - this.tStart) / TRANSITION_MS);
    const k = smoothstep(u);
    lerpParams(this.P, this.from, this.to, k);
    for (let i = 0; i < 3; i++) {
      this.ink[i] = Math.round(this.inkFrom[i] + (this.inkTo[i] - this.inkFrom[i]) * k);
      this.paper[i] = Math.round(this.paperFrom[i] + (this.paperTo[i] - this.paperFrom[i]) * k);
    }
    this.applyPaletteCSS();

    const R = this.renderer;
    const crew = this.crew;
    crew.update(now, dt);
    R.updateEffects(dt);
    this.now = now;
    this.dt = dt;
    R.render(this.t, this.P, motion, this.drawCrewCb, this.overlayCb);
    const img = R.dither(packRGB(this.ink[0], this.ink[1], this.ink[2]), packRGB(this.paper[0], this.paper[1], this.paper[2]));
    this.ctx.putImageData(img, 0, 0);
    crew.applyDOM(R.R, now);
  }

  applyPaletteCSS() {
    const [ir, ig, ib] = this.ink;
    const [pr, pg, pb] = this.paper;
    const ink = `rgb(${ir},${ig},${ib})`;
    if (ink === this.cssInk && `${pr},${pg},${pb}` === this.cssPaper) return;
    const st = this.root.style;
    st.setProperty('--ss-ink', ink);
    st.setProperty('--ss-paper', `rgb(${pr},${pg},${pb})`);
    // Name tags use a contrast-boosted pair from the same palette (paper pushed
    // towards white, ink towards black) so they stay legible on a projector even
    // in the dark moods.
    const L = (c) => Math.round(c + (255 - c) * 0.5);
    const D = (c) => Math.round(c * 0.45);
    st.setProperty('--ss-tag-paper', `rgb(${L(pr)},${L(pg)},${L(pb)})`);
    st.setProperty('--ss-tag-ink', `rgb(${D(ir)},${D(ig)},${D(ib)})`);
    this.cssInk = ink;
    this.cssPaper = `${pr},${pg},${pb}`;
  }

  destroy() {
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.io?.disconnect();
    this.ro?.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    if (this.mql) this.mql.removeEventListener?.('change', this.onMotion);
    document.fonts?.removeEventListener?.('loadingdone', this.onFonts);
  }
}

export { W, H };
