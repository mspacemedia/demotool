// Cloth: a grid of points joined by distance constraints, solved with XPBD in small substeps. Pinned points follow
// the node's transform (so keyframing the cloth's position drags it). Stepped at a fixed 60 Hz from the start of the
// scene, with snapshots, so any frame can be reached the same way (seeking, export and the player agree).
import * as THREE from 'three';
import { noise3 } from '../fields';

export const CLOTH_HZ = 60;
export const PIN_MODES = ['Top edge', 'Top corners', 'Left edge', 'Four corners', 'Nothing (falls)'];

export interface ClothSettings {
  /** cloth size (local x, y) */
  width: number;
  height: number;
  pin: number;
  /** 0..1: how much it resists stretching (1 = not at all stretchy) */
  stiffness: number;
  /** 0..1: how much it resists folding */
  bend: number;
  /** velocity lost per second */
  damping: number;
  gravity: number[];
  wind: number[];
  turbulence: number;
  floorOn: boolean;
  floorY: number;
  /** a sphere it drapes over (world space), radius 0 = none */
  sphere: number[];
  sphereRadius: number;
  substeps: number;
  /** 0..1: how much contacts (floor, sphere) stop the cloth sliding */
  friction: number;
  /** local → world: where the cloth hangs and where its pins are */
  pose: THREE.Matrix4;
}

export class ClothSim {
  readonly res: number;
  readonly n: number;
  x: Float64Array;
  v: Float64Array;
  private p: Float64Array;
  private w: Float64Array;
  /** constraint i joins a[i] and b[i]; du / dv = their grid offset (as a part of the cloth's size) */
  private a: Int32Array;
  private b: Int32Array;
  private du: Float64Array;
  private dv: Float64Array;
  private bending: Uint8Array;

  constructor(res: number) {
    this.res = res;
    this.n = res * res;
    this.x = new Float64Array(this.n * 3);
    this.v = new Float64Array(this.n * 3);
    this.p = new Float64Array(this.n * 3);
    this.w = new Float64Array(this.n);
    const a: number[] = [], b: number[] = [], du: number[] = [], dv: number[] = [], bend: number[] = [];
    const id = (i: number, j: number) => j * res + i;
    const link = (i: number, j: number, di: number, dj: number, isBend: number) => {
      const i2 = i + di, j2 = j + dj;
      if (i2 < 0 || j2 < 0 || i2 >= res || j2 >= res) return;
      a.push(id(i, j));
      b.push(id(i2, j2));
      du.push(di / (res - 1));
      dv.push(dj / (res - 1));
      bend.push(isBend);
    };
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        link(i, j, 1, 0, 0);
        link(i, j, 0, 1, 0);
        link(i, j, 1, 1, 0);
        link(i, j, 1, -1, 0);
        link(i, j, 2, 0, 1);
        link(i, j, 0, 2, 1);
      }
    this.a = Int32Array.from(a);
    this.b = Int32Array.from(b);
    this.du = Float64Array.from(du);
    this.dv = Float64Array.from(dv);
    this.bending = Uint8Array.from(bend);
  }

  /** Grid point k in the cloth's own space (flat, hanging in x/y, top row first). */
  local(k: number, s: ClothSettings, out: THREE.Vector3): THREE.Vector3 {
    const i = k % this.res, j = Math.floor(k / this.res);
    return out.set((i / (this.res - 1) - 0.5) * s.width, (0.5 - j / (this.res - 1)) * s.height, 0);
  }

  pinned(k: number, pin: number): boolean {
    const r = this.res, i = k % r, j = Math.floor(k / r);
    const last = r - 1;
    switch (pin) {
      case 0:
        return j === 0;
      case 1:
        return j === 0 && (i === 0 || i === last);
      case 2:
        return i === 0;
      case 3:
        return (j === 0 || j === last) && (i === 0 || i === last);
      default:
        return false;
    }
  }

  /** Flat and still, placed by the pose. */
  reset(s: ClothSettings): void {
    const v = new THREE.Vector3();
    for (let k = 0; k < this.n; k++) {
      this.local(k, s, v).applyMatrix4(s.pose);
      this.x[k * 3] = v.x;
      this.x[k * 3 + 1] = v.y;
      this.x[k * 3 + 2] = v.z;
    }
    this.v.fill(0);
  }

  /**
   * One step of `dt` seconds at scene time t. `force(x, y, z, out)` adds outside forces (fields) per point.
   */
  step(dt: number, t: number, s: ClothSettings, force?: (x: number, y: number, z: number, out: THREE.Vector3) => void): void {
    const { x, v, p, w, n } = this;
    const sub = Math.max(1, Math.round(s.substeps));
    const h = dt / sub;
    const tmp = new THREE.Vector3();
    // outside forces once per step
    const F = new Float64Array(n * 3);
    for (let k = 0; k < n; k++) {
      const px = x[k * 3], py = x[k * 3 + 1], pz = x[k * 3 + 2];
      const gust = s.turbulence ? 1 + s.turbulence * noise3(px * 0.6 + t * 0.9, py * 0.6, pz * 0.6 - t * 0.4) : 1;
      F[k * 3] = s.gravity[0] + s.wind[0] * gust;
      F[k * 3 + 1] = s.gravity[1] + s.wind[1] * gust;
      F[k * 3 + 2] = s.gravity[2] + s.wind[2] * gust;
      if (force) {
        force(px, py, pz, tmp.set(0, 0, 0));
        F[k * 3] += tmp.x;
        F[k * 3 + 1] += tmp.y;
        F[k * 3 + 2] += tmp.z;
      }
    }
    // pins: where they are at the start and end of the step (they glide between the two)
    const pins: number[] = [];
    for (let k = 0; k < n; k++) if (this.pinned(k, s.pin)) pins.push(k);
    for (let k = 0; k < n; k++) w[k] = 1;
    const target = new Float64Array(pins.length * 3);
    pins.forEach((k, i) => {
      w[k] = 0;
      this.local(k, s, tmp).applyMatrix4(s.pose);
      target[i * 3] = tmp.x;
      target[i * 3 + 1] = tmp.y;
      target[i * 3 + 2] = tmp.z;
    });
    const start = Float64Array.from(pins.flatMap((k) => [x[k * 3], x[k * 3 + 1], x[k * 3 + 2]]));
    const stretchC = Math.pow(1 - THREE.MathUtils.clamp(s.stiffness, 0, 1), 2) * 1e-3 / (h * h);
    const bendC = Math.pow(1 - THREE.MathUtils.clamp(s.bend, 0, 1), 2) * 0.05 / (h * h);
    const keep = Math.max(0, 1 - s.damping * h);
    const [sx, sy, sz] = s.sphere;
    const sr = s.sphereRadius;
    const { a, b, du, dv, bending } = this;
    const W = s.width, H = s.height;
    for (let it = 0; it < sub; it++) {
      const f = (it + 1) / sub;
      for (let k = 0; k < n; k++) {
        const o = k * 3;
        if (w[k]) {
          v[o] = (v[o] + F[o] * h) * keep;
          v[o + 1] = (v[o + 1] + F[o + 1] * h) * keep;
          v[o + 2] = (v[o + 2] + F[o + 2] * h) * keep;
        }
        p[o] = x[o] + v[o] * h;
        p[o + 1] = x[o + 1] + v[o + 1] * h;
        p[o + 2] = x[o + 2] + v[o + 2] * h;
      }
      pins.forEach((k, i) => {
        for (let c = 0; c < 3; c++) p[k * 3 + c] = start[i * 3 + c] + (target[i * 3 + c] - start[i * 3 + c]) * f;
      });
      for (let c = 0; c < a.length; c++) {
        const i = a[c], j = b[c];
        const wi = w[i], wj = w[j];
        const ws = wi + wj;
        if (!ws) continue;
        const ex = p[j * 3] - p[i * 3], ey = p[j * 3 + 1] - p[i * 3 + 1], ez = p[j * 3 + 2] - p[i * 3 + 2];
        const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (len < 1e-12) continue;
        const rest = Math.hypot(du[c] * W, dv[c] * H);
        const lambda = -(len - rest) / (ws + (bending[c] ? bendC : stretchC));
        const sx2 = (ex / len) * lambda, sy2 = (ey / len) * lambda, sz2 = (ez / len) * lambda;
        p[i * 3] -= sx2 * wi;
        p[i * 3 + 1] -= sy2 * wi;
        p[i * 3 + 2] -= sz2 * wi;
        p[j * 3] += sx2 * wj;
        p[j * 3 + 1] += sy2 * wj;
        p[j * 3 + 2] += sz2 * wj;
      }
      for (let k = 0; k < n; k++) {
        if (!w[k]) continue;
        const o = k * 3;
        if (sr > 0) {
          const dx = p[o] - sx, dy = p[o + 1] - sy, dz = p[o + 2] - sz;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          const r = sr * 1.02;
          if (d < r && d > 1e-9) {
            p[o] = sx + (dx / d) * r;
            p[o + 1] = sy + (dy / d) * r;
            p[o + 2] = sz + (dz / d) * r;
          }
        }
        if (s.floorOn && p[o + 1] < s.floorY) p[o + 1] = s.floorY;
      }
      const inv = 1 / h;
      for (let o = 0; o < n * 3; o++) {
        v[o] = (p[o] - x[o]) * inv;
        x[o] = p[o];
      }
      // friction on the floor and the sphere: contacts lose their sliding (tangential) speed
      const fr = THREE.MathUtils.clamp(s.friction, 0, 1);
      if (fr > 0)
        for (let k = 0; k < n; k++) {
          const o = k * 3;
          let nx = 0, ny = 0, nz = 0;
          if (s.floorOn && x[o + 1] <= s.floorY + 1e-6) ny = 1;
          else if (sr > 0) {
            const dx = x[o] - sx, dy = x[o + 1] - sy, dz = x[o + 2] - sz;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (d <= sr * 1.02 + 1e-6 && d > 1e-9) (nx = dx / d), (ny = dy / d), (nz = dz / d);
          }
          if (!nx && !ny && !nz) continue;
          const vn = v[o] * nx + v[o + 1] * ny + v[o + 2] * nz;
          const k2 = 1 - fr;
          v[o] = nx * vn + (v[o] - nx * vn) * k2;
          v[o + 1] = ny * vn + (v[o + 1] - ny * vn) * k2;
          v[o + 2] = nz * vn + (v[o + 2] - nz * vn) * k2;
        }
    }
  }
}
