// A tiny software rasteriser for the ship layer.
//
// Shapes are given in ship-local coordinates (origin = hull centre at the waterline,
// +x towards the stern, +y down) and transformed by the current rock/heave matrix.
// Everything is aliased (pixel-exact) on purpose: crisp 1-px lines that stay
// connected while the ship rolls, like engraved linework. No allocations per draw.
//
// Output per pixel: a material id (`mat`) and an albedo (`alb`). Lighting for the
// current mood is applied later in the compositor, per material.

export const MAT_NONE = 0;
export const MAT_WOOD = 1; // lit by hull light
export const MAT_SAIL = 2; // lit by sail light
export const MAT_INK = 3; // always ink
export const MAT_FIG = 4; // crew figure (ink)
export const MAT_HALO = 5; // thin outline around figures (night readability)
export const MAT_GLOW = 6; // emissive at night (windows, lantern cores)
export const MAT_PAPER = 7; // always paper
export const MAT_BAND = 8; // flat backdrop behind the crew (darkens fast at night, never hatched)

export class Raster {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.mat = new Uint8Array(w * h);
    this.alb = new Float32Array(w * h);
    this.tx = new Float32Array(160);
    this.ty = new Float32Array(160);
    this.xs = new Float32Array(64);
    // affine: sx = a*x + c*y + e ; sy = b*x + d*y + f (pure rotation + translation)
    this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
    this.bx0 = 0; this.by0 = 0; this.bx1 = w - 1; this.by1 = h - 1;
  }

  clear() {
    this.mat.fill(0);
  }

  setTransform(ox, oy, angle) {
    const cs = Math.cos(angle);
    const sn = Math.sin(angle);
    this.a = cs; this.b = sn; this.c = -sn; this.d = cs; this.e = ox; this.f = oy;
  }

  X(x, y) { return this.a * x + this.c * y + this.e; }
  Y(x, y) { return this.b * x + this.d * y + this.f; }

  /**
   * Scanline polygon fill (even-odd). `px`/`py` are local-coordinate arrays with at
   * least `n` points. `shader(lx, ly)` returns an albedo; a negative result means
   * "ink" (engraved detail). If `shader` is null, `value` is used.
   */
  fillPoly(px, py, n, mat, value, shader) {
    const { tx, ty, xs, w, h } = this;
    let ymin = 1e9;
    let ymax = -1e9;
    for (let i = 0; i < n; i++) {
      const X = this.a * px[i] + this.c * py[i] + this.e;
      const Y = this.b * px[i] + this.d * py[i] + this.f;
      tx[i] = X; ty[i] = Y;
      if (Y < ymin) ymin = Y;
      if (Y > ymax) ymax = Y;
    }
    let y0 = Math.ceil(ymin - 0.5);
    let y1 = Math.floor(ymax - 0.5);
    if (y0 < 0) y0 = 0;
    if (y1 > h - 1) y1 = h - 1;
    // inverse rotation for local coordinates (shaders work in ship space)
    const ia = this.a, ib = this.b, e = this.e, f = this.f;
    const { mat: M, alb: A } = this;
    for (let yi = y0; yi <= y1; yi++) {
      const yc = yi + 0.5;
      let cnt = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const ya = ty[j], yb = ty[i];
        if ((ya <= yc && yb > yc) || (yb <= yc && ya > yc)) {
          xs[cnt++] = tx[j] + ((yc - ya) * (tx[i] - tx[j])) / (yb - ya);
        }
      }
      // insertion sort (tiny counts)
      for (let i = 1; i < cnt; i++) {
        const v = xs[i];
        let k = i - 1;
        while (k >= 0 && xs[k] > v) { xs[k + 1] = xs[k]; k--; }
        xs[k + 1] = v;
      }
      const row = yi * w;
      for (let k = 0; k + 1 < cnt; k += 2) {
        let xa = Math.ceil(xs[k] - 0.5);
        let xb = Math.floor(xs[k + 1] - 0.5);
        if (xa < 0) xa = 0;
        if (xb > w - 1) xb = w - 1;
        if (shader) {
          const dy = yc - f;
          for (let x = xa; x <= xb; x++) {
            const dx = x + 0.5 - e;
            // inverse of rotation [a c; b d] with c=-b, d=a
            const lx = ia * dx + ib * dy;
            const ly = -ib * dx + ia * dy;
            const v = shader(lx, ly);
            if (v < 0) { M[row + x] = MAT_INK; A[row + x] = 0; }
            else { M[row + x] = mat; A[row + x] = v; }
          }
        } else {
          for (let x = xa; x <= xb; x++) { M[row + x] = mat; A[row + x] = value; }
        }
      }
    }
  }

  /** Axis-aligned (in local space) rectangle. */
  rect(x0, y0, x1, y1, mat, value, shader) {
    const { px4, py4 } = RECT;
    px4[0] = x0; py4[0] = y0;
    px4[1] = x1; py4[1] = y0;
    px4[2] = x1; py4[2] = y1;
    px4[3] = x0; py4[3] = y1;
    this.fillPoly(px4, py4, 4, mat, value, shader || null);
  }

  /** Quad from 4 local points. */
  quad(x0, y0, x1, y1, x2, y2, x3, y3, mat, value, shader) {
    const { px4, py4 } = RECT;
    px4[0] = x0; py4[0] = y0; px4[1] = x1; py4[1] = y1;
    px4[2] = x2; py4[2] = y2; px4[3] = x3; py4[3] = y3;
    this.fillPoly(px4, py4, 4, mat, value, shader || null);
  }

  /** Set one screen pixel. */
  plot(x, y, mat, value) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = y * this.w + x;
    this.mat[i] = mat;
    this.alb[i] = value;
  }

  /**
   * 1-px aliased line between two local points (Bresenham on the transformed ends).
   * `dash` > 0 draws every dash-th pixel only (dotted rigging far away).
   */
  line(x0, y0, x1, y1, mat, value, dash) {
    let ax = Math.floor(this.a * x0 + this.c * y0 + this.e);
    let ay = Math.floor(this.b * x0 + this.d * y0 + this.f);
    const bx = Math.floor(this.a * x1 + this.c * y1 + this.e);
    const by = Math.floor(this.b * x1 + this.d * y1 + this.f);
    this.screenLine(ax, ay, bx, by, mat, value, dash || 0);
  }

  screenLine(ax, ay, bx, by, mat, value, dash) {
    const dx = Math.abs(bx - ax);
    const dy = -Math.abs(by - ay);
    const sx = ax < bx ? 1 : -1;
    const sy = ay < by ? 1 : -1;
    let err = dx + dy;
    let step = 0;
    const { w, h, mat: M, alb: A } = this;
    for (;;) {
      if ((!dash || step % dash === 0) && ax >= 0 && ay >= 0 && ax < w && ay < h) {
        const i = ay * w + ax;
        M[i] = mat;
        A[i] = value;
      }
      step++;
      if (ax === bx && ay === by) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; ax += sx; }
      if (e2 <= dx) { err += dx; ay += sy; }
    }
  }
}

/**
 * Copy an unrotated sprite raster `src` (whose pixel (ox, oy) is local (0, 0)) into
 * `dst` using dst's current transform, sampling nearest-neighbour. With the tiny
 * roll angles involved this keeps 1-px lines continuous.
 */
export function blitRotated(dst, src, ox, oy) {
  const { w, h } = dst;
  const sw = src.w;
  const sh = src.h;
  // destination bounding box of the sprite rectangle
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let k = 0; k < 4; k++) {
    const lx = (k & 1 ? sw : 0) - ox;
    const ly = (k & 2 ? sh : 0) - oy;
    const X = dst.X(lx, ly);
    const Y = dst.Y(lx, ly);
    if (X < x0) x0 = X; if (X > x1) x1 = X;
    if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
  }
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(w - 1, Math.ceil(x1)); y1 = Math.min(h - 1, Math.ceil(y1));
  // remember the touched area so the compositor can skip the rest
  dst.bx0 = x0; dst.by0 = y0; dst.bx1 = x1; dst.by1 = y1;
  const ca = dst.a, sb = dst.b, e = dst.e, f = dst.f;
  const SM = src.mat, SA = src.alb, DM = dst.mat, DA = dst.alb;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - f;
    // local = R^-1 * (p - t); step per +1 x is (ca, -sb)
    let lx = ca * (x0 + 0.5 - e) + sb * dy + ox;
    let ly = -sb * (x0 + 0.5 - e) + ca * dy + oy;
    const row = y * w;
    for (let x = x0; x <= x1; x++, lx += ca, ly -= sb) {
      const sx = lx | 0;
      const sy = ly | 0;
      if (lx < 0 || ly < 0 || sx >= sw || sy >= sh) continue;
      const si = sy * sw + sx;
      const m = SM[si];
      if (m === 0) continue;
      DM[row + x] = m;
      DA[row + x] = SA[si];
    }
  }
}

const RECT = { px4: new Float32Array(4), py4: new Float32Array(4) };
