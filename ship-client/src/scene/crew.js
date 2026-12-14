// Crew state: deck slots, idle/walk animation, the overboard sequence, and the
// HTML name labels (positioned every frame from the same transform as the ship,
// written straight to the DOM - React does not re-render per frame).
import { W, H, WL_Y, SHIP_CX } from './tables.js';
import { hashStr, mulberry32 } from './rng.js';
import { deckY, CREW_X0, CREW_X1, PLATE_POS } from './ship.js';
import {
  getSprite, drawSprite, FIG_H, HAT_COUNT, BODY_COUNT,
  POSE_IDLE, POSE_WALK, POSE_ARMS, POSE_FALL,
} from './figures.js';
import { leaderLine } from './renderer.js';

// Overboard timeline (ms)
const CLIMB = 450;
const TEETER = 900;
const FALL_END = 1400;
const DEATH_MS = 2700;
const FADE_MS = 600;
const REVIVE_MS = 700;
const WALK_SPEED = 26; // px/s

const easeInOut = (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);

export class CrewController {
  constructor() {
    this.members = new Map();
    this.list = [];
    this.mounted = false;
    this.slotsDirty = true;
    this.layoutDirty = true;
    this.measureDirty = true;
    this.labels = true;
    this.lostCounter = 0;
    this.scale = 1;
    this.plateEl = null;
    this.plateW = 0;
    this.plateH = 0;
    this.renderer = null;
  }

  // ---------------------------------------------------------------------------
  // React -> engine sync (called on prop change, not per frame)
  // ---------------------------------------------------------------------------
  sync(items, now) {
    const seen = new Set();
    items.forEach((c, idx) => {
      seen.add(c.id);
      let m = this.members.get(c.id);
      const alive = c.alive !== false;
      if (!m) {
        const h = hashStr(c.id);
        const rnd = mulberry32(h);
        m = {
          id: c.id, alive, order: idx,
          hat: h % HAT_COUNT, body: (h >>> 8) % BODY_COUNT,
          facing: rnd() < 0.7 ? -1 : 1, nextTurn: now + 1500 + rnd() * 6000, rnd,
          phase: rnd() * 6.28,
          x: 0, tx: 0, placed: false, walking: false,
          addedAt: this.mounted ? now : -1e9, removedAt: -1,
          deathStart: -1, reviveStart: -1, lostOrder: 0, splashed: false, lostStyled: false,
          // figure screen positions (canvas px), written while drawing
          fx: 0, fy: 0, onDeck: false,
          // label
          el: null, lw: 0, lh: 0, lx: 0, ly: 0, lPlaced: false, ltx: 0, lty: 0,
          sx: 0, sy: 0, lostX: 0, lostY: 0, fromX: 0, fromY: 0, lastT: '', lastO: '',
        };
        if (!alive) {
          m.deathStart = -1e9; // already lost at sea: no animation
          m.lostOrder = this.lostCounter++;
        }
        this.members.set(c.id, m);
      } else {
        if (m.alive && !alive) {
          m.deathStart = now;
          m.splashed = false;
          m.lostOrder = this.lostCounter++;
        } else if (!m.alive && alive) {
          m.reviveStart = now;
          m.deathStart = -1;
          m.lostStyled = false;
          m.lPlaced = false; // label re-enters from its lost position
          m.placed = false;
        }
        m.alive = alive;
      }
      if (c.removing) { if (m.removedAt < 0) m.removedAt = now; } else m.removedAt = -1;
      m.order = idx;
      m.name = c.name;
    });
    for (const [id] of this.members) if (!seen.has(id)) this.members.delete(id);
    this.list = Array.from(this.members.values()).sort((a, b) => a.order - b.order);
    this.mounted = true;
    this.slotsDirty = true;
    this.measureDirty = true;
  }

  bindLabels(map) {
    for (const m of this.list) {
      const el = map.get(m.id) || null;
      if (el !== m.el) {
        m.el = el;
        m.lastT = '';
        m.lastO = '';
        m.lostStyled = false; // a fresh element needs its lost-at-sea style re-applied
        this.measureDirty = true;
      }
    }
  }

  state(m, now) {
    if (m.alive) return 'deck';
    if (now - m.deathStart < DEATH_MS) return 'dying';
    return 'lost';
  }

  // ---------------------------------------------------------------------------
  // Per-frame simulation (positions in ship-local coordinates)
  // ---------------------------------------------------------------------------
  update(now, dt) {
    const list = this.list;
    // finished deaths free their deck slot
    for (const m of list) {
      if (!m.alive && m.deathStart > 0 && !m.lostDone && now - m.deathStart >= DEATH_MS) {
        m.lostDone = true;
        this.slotsDirty = true;
      }
      if (m.alive) m.lostDone = false;
    }
    if (this.slotsDirty) this.assignSlots(now);
    for (const m of list) {
      if (!m.alive) continue;
      const d = m.tx - m.x;
      if (Math.abs(d) > 0.4) {
        const step = Math.sign(d) * Math.min(Math.abs(d), WALK_SPEED * dt);
        m.x += step;
        m.walking = true;
        m.facing = d < 0 ? -1 : 1;
        this.layoutDirty = true;
      } else {
        m.x = m.tx;
        if (m.walking) { m.walking = false; this.layoutDirty = true; }
        if (now > m.nextTurn) {
          m.facing = -m.facing;
          m.nextTurn = now + 2500 + m.rnd() * 7000;
        }
      }
    }
  }

  assignSlots(now) {
    this.slotsDirty = false;
    this.layoutDirty = true;
    // standing crew: alive (or mid-fall: they keep their spot until the splash is over)
    const onDeck = this.list.filter((m) => m.removedAt < 0 && (m.alive || (m.deathStart > 0 && now - m.deathStart < DEATH_MS)));
    const n = onDeck.length;
    onDeck.forEach((m, i) => {
      m.tx = n === 1 ? -20 : CREW_X0 + ((CREW_X1 - CREW_X0) * (i + 0.5)) / n;
      if (!m.placed) { m.x = m.tx; m.placed = true; }
    });
  }

  // ---------------------------------------------------------------------------
  // Figures (called from inside the ship draw so rails overlap their legs)
  // ---------------------------------------------------------------------------
  drawFigures(R, t, now, haloOn) {
    for (const m of this.list) {
      m.onDeck = false;
      const st = this.state(m, now);
      if (st === 'lost') continue;
      let alpha = 1;
      if (m.addedAt > 0 && now - m.addedAt < FADE_MS) alpha = (now - m.addedAt) / FADE_MS;
      if (m.reviveStart > 0 && now - m.reviveStart < REVIVE_MS) alpha = Math.min(alpha, (now - m.reviveStart) / REVIVE_MS);
      if (m.removedAt > 0) alpha = Math.min(alpha, 1 - (now - m.removedAt) / FADE_MS);
      if (alpha <= 0) continue;
      const dk = deckY(m.x);
      if (st === 'deck') {
        const sway = Math.sin(t * 0.7 + m.phase) > 0.92 ? 1 : 0; // the odd shift of weight
        const sx = Math.round(R.X(m.x, dk)) + sway * m.facing;
        const sy = Math.round(R.Y(m.x, dk));
        const pose = m.walking && ((t * 7 + m.phase) | 0) & 1 ? POSE_WALK : POSE_IDLE;
        drawSprite(R, getSprite(m.hat, m.body, pose, m.facing), sx, sy, alpha, haloOn);
        m.fx = sx; m.fy = sy - FIG_H; m.onDeck = true;
      } else {
        // overboard: climb the rail, teeter, fall in front of the hull, splash
        const e = now - m.deathStart;
        if (e < TEETER) {
          const u = Math.min(1, e / CLIMB);
          const ly = dk - 4 * easeInOut(u);
          let sx = Math.round(R.X(m.x, ly));
          const sy = Math.round(R.Y(m.x, ly));
          let pose = u < 1 ? POSE_WALK : POSE_ARMS;
          if (e > CLIMB) sx += ((e / 110) | 0) & 1 ? 1 : 0;
          drawSprite(R, getSprite(m.hat, m.body, pose, -1), sx, sy, alpha, haloOn);
          m.fx = sx; m.fy = sy - FIG_H;
          m.fallX = sx; m.fallY = sy;
        } else if (e < FALL_END) {
          const u = (e - TEETER) / (FALL_END - TEETER);
          const sx = Math.round(m.fallX - 4 * u);
          const sy = Math.round(m.fallY - 5 * u + (WL_Y + 14 - m.fallY) * u * u * 1.0 + 5 * u * u);
          drawSprite(R, getSprite(0, 0, POSE_FALL, -1), sx, sy, alpha, haloOn);
          m.fx = sx; m.fy = sy - FIG_H;
          if (!m.splashed && sy - 6 >= WL_Y) {
            m.splashed = true;
            this.renderer.spawnSplash(sx, WL_Y);
          }
        } else if (!m.splashed) {
          m.splashed = true;
          this.renderer.spawnSplash(Math.round(m.fallX - 4), WL_Y);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Labels
  // ---------------------------------------------------------------------------
  measure() {
    this.measureDirty = false;
    const s = this.scale || 1;
    for (const m of this.list) {
      if (!m.el) continue;
      m.lw = m.el.offsetWidth / s;
      m.lh = m.el.offsetHeight / s;
    }
    if (this.plateEl) {
      this.plateW = this.plateEl.offsetWidth / s;
      this.plateH = this.plateEl.offsetHeight / s;
    }
    this.layoutDirty = true;
  }

  /** Lay out deck labels in 1-4 staggered rows without overlaps, plus the lost-at-sea rows. */
  layout(now) {
    this.layoutDirty = false;
    const deck = this.list.filter((m) => m.el && m.alive && m.removedAt < 0);
    if (deck.length) {
      let hmax = 0;
      for (const m of deck) hmax = Math.max(hmax, m.lh);
      const rowStep = hmax + 1.5;
      const baseY = -36 - hmax / 2;
      const n = deck.length;
      const maxRows = Math.min(n, 4);
      let chosen = 1;
      for (let r = 1; r <= maxRows; r++) {
        const res = this.placeRows(deck, r);
        chosen = r;
        const allowed = r === 1 ? 2 : r === 2 ? 7 : r === 3 ? 1e9 : 1e9;
        if (res.disp <= allowed && !res.overflow) break;
        if (r === 3 && !res.overflow) break;
      }
      this.placeRows(deck, chosen);
      deck.forEach((m, i) => { m.lty = baseY - (i % chosen) * rowStep; });
    }
    // lost at sea: dead labels floating in rows along the bottom
    const lost = this.list.filter((m) => m.el && !m.alive && m.removedAt < 0).sort((a, b) => a.lostOrder - b.lostOrder);
    if (lost.length) {
      const gap = 2;
      const maxW = W - 8;
      const rows = [[]];
      let rowW = 0;
      for (const m of lost) {
        const w = m.lw || 20;
        if (rowW > 0 && rowW + gap + w > maxW) { rows.push([]); rowW = 0; }
        rows[rows.length - 1].push(m);
        rowW += (rowW > 0 ? gap : 0) + w;
      }
      let lh = 0;
      for (const m of lost) lh = Math.max(lh, m.lh || 8);
      const nr = rows.length;
      rows.forEach((row, ri) => {
        let total = 0;
        for (const m of row) total += (m.lw || 20) + gap;
        total -= gap;
        let x = W / 2 - total / 2;
        // first row sits highest; keep the block anchored to the bottom edge
        const y = H - 2 - lh / 2 - (nr - 1 - ri) * (lh + 1.5);
        for (const m of row) {
          const w = m.lw || 20;
          m.lostX = x + w / 2;
          m.lostY = Math.max(WL_Y + 4 + lh / 2, y);
          x += w + gap;
        }
      });
    }
  }

  /** Assign deck labels round-robin to `r` rows and spread each row without overlap. */
  placeRows(deck, r) {
    let disp = 0;
    let overflow = false;
    const gap = 2;
    const lo = -SHIP_CX + 3;
    const hi = W - SHIP_CX - 3;
    for (let k = 0; k < r; k++) {
      const row = deck.filter((_, i) => i % r === k);
      const n = row.length;
      if (!n) continue;
      let total = -gap;
      for (const m of row) total += m.lw + gap;
      if (total > hi - lo) overflow = true;
      const p = row.map((m) => m.tx);
      // iterative symmetric push-apart, clamped to the scene
      for (let it = 0; it < 60; it++) {
        let moved = false;
        for (let i = 1; i < n; i++) {
          const need = (row[i - 1].lw + row[i].lw) / 2 + gap;
          const ov = p[i - 1] + need - p[i];
          if (ov > 0.01) { p[i - 1] -= ov / 2; p[i] += ov / 2; moved = true; }
        }
        for (let i = 0; i < n; i++) {
          const half = row[i].lw / 2;
          if (p[i] - half < lo) p[i] = lo + half;
          if (p[i] + half > hi) p[i] = hi - half;
        }
        if (!moved) break;
      }
      // final guarantee: forward sweep
      for (let i = 1; i < n; i++) {
        const need = (row[i - 1].lw + row[i].lw) / 2 + gap;
        if (p[i] < p[i - 1] + need) p[i] = p[i - 1] + need;
      }
      for (let i = 0; i < n; i++) {
        row[i].ltx = p[i];
        disp = Math.max(disp, Math.abs(p[i] - row[i].tx));
      }
    }
    return { disp, overflow };
  }

  /**
   * Compute label screen positions for this frame and draw leader lines into L.
   * Called after the ship was rasterised (the raster holds the current transform).
   */
  updateLabels(R, L, now, t, dt) {
    if (!this.labels) return;
    if (this.measureDirty) this.measure();
    if (this.layoutDirty) this.layout(now);
    const k = 1 - Math.exp(-dt * 7);
    for (const m of this.list) {
      if (!m.el) continue;
      const st = this.state(m, now);
      m.leader = false;
      if (st === 'deck') {
        if (!m.lPlaced) {
          if (m.reviveStart > 0 && now - m.reviveStart < 2000) {
            // rise from the sea: convert the lost position into ship space
            const dx = m.sx - R.e;
            const dy = m.sy - R.f;
            m.lx = R.a * dx + R.b * dy;
            m.ly = -R.b * dx + R.a * dy;
          } else { m.lx = m.ltx; m.ly = m.lty; }
          m.lPlaced = true;
        }
        m.lx += (m.ltx - m.lx) * k;
        m.ly += (m.lty - m.ly) * k;
        m.sx = R.X(m.lx, m.ly);
        m.sy = R.Y(m.lx, m.ly);
        m.leader = m.onDeck && Math.abs(m.ly - m.lty) < 3;
      } else if (st === 'dying') {
        const e = now - m.deathStart;
        if (e < FALL_END) {
          // ride along above the head of the falling figure
          const u = Math.min(1, e / 400);
          const tx = m.fx + 0.5;
          const ty = m.fy - 3 - m.lh / 2;
          const rx = R.X(m.lx, m.ly);
          const ry = R.Y(m.lx, m.ly);
          m.sx = rx + (tx - rx) * easeInOut(u);
          m.sy = ry + (ty - ry) * easeInOut(u);
          m.fromX = m.sx; m.fromY = m.sy;
        } else {
          if (!m.lostStyled) {
            m.lostStyled = true;
            m.el.setAttribute('data-lost', '1');
            this.measureDirty = true;
          }
          const u = easeInOut(Math.min(1, (e - FALL_END) / (DEATH_MS - FALL_END)));
          m.sx = m.fromX + (m.lostX - m.fromX) * u + Math.sin(u * Math.PI * 2) * 3 * (1 - u);
          m.sy = m.fromY + (m.lostY - m.fromY) * u;
        }
      } else {
        if (!m.lostStyled) {
          m.lostStyled = true;
          m.el.setAttribute('data-lost', '1');
          this.measureDirty = true;
          m.sx = m.lostX; m.sy = m.lostY;
        }
        const bob = Math.sin(t * 1.4 + m.phase) * 0.8;
        m.sx += (m.lostX - m.sx) * k;
        m.sy += (m.lostY + bob - m.sy) * k;
      }
      if (st === 'deck' && m.el.getAttribute('data-lost')) {
        m.el.removeAttribute('data-lost');
        this.measureDirty = true;
      }
      if (m.leader && L) {
        const by = m.sy + m.lh / 2;
        const hy = m.fy - 2;
        if (hy - by > 1) leaderLine(L, m.sx, by, m.fx, hy);
      }
    }
  }

  /** Write label transforms / opacity to the DOM (only when changed). */
  applyDOM(R, now) {
    const s = this.scale;
    if (this.labels) {
      for (const m of this.list) {
        if (!m.el) continue;
        const x = Math.round(m.sx * s - (m.lw * s) / 2);
        const y = Math.round(m.sy * s - (m.lh * s) / 2);
        const tr = `translate(${x}px,${y}px)`;
        if (tr !== m.lastT) { m.el.style.transform = tr; m.lastT = tr; }
        let o = 1;
        if (m.addedAt > 0 && now - m.addedAt < FADE_MS) o = (now - m.addedAt) / FADE_MS;
        if (m.removedAt > 0) o = Math.max(0, 1 - (now - m.removedAt) / FADE_MS);
        const os = o >= 1 ? '' : o.toFixed(2);
        if (os !== m.lastO) { m.el.style.opacity = os; m.lastO = os; }
      }
    }
    if (this.plateEl) {
      const px = R.X(PLATE_POS.x, PLATE_POS.y);
      const py = R.Y(PLATE_POS.x, PLATE_POS.y);
      const x = Math.round(px * s - (this.plateW * s) / 2);
      const y = Math.round(py * s - (this.plateH * s) / 2);
      const tr = `translate(${x}px,${y}px)`;
      if (tr !== this.plateT) { this.plateEl.style.transform = tr; this.plateT = tr; }
    }
  }
}
