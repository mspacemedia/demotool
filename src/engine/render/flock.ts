// Boids: particles that steer by their neighbours (separation, alignment, cohesion), stepped together at a fixed
// 60 Hz from the start of the scene, with snapshots, so seeking, export and the player give the same flock.
import * as THREE from 'three';

export const FLOCK_HZ = 60;
const DT = 1 / FLOCK_HZ;
/** emission record layout (see particles.ts): t0, px, py, pz, vx, vy, vz, id */
const REC = 8;
/** neighbours looked at per boid (the nearest cells first), to bound the cost */
const MAX_NEIGHBOURS = 24;

export interface FlockSettings {
  separation: number;
  alignment: number;
  cohesion: number;
  /** how far a boid sees its neighbours */
  radius: number;
  minSpeed: number;
  maxSpeed: number;
  /** pull back towards `home` */
  home: number;
  homePos: number[];
  /** beyond this distance from home the pull grows (0 = no edge) */
  range: number;
  drag: number;
  floorOn: boolean;
  floorY: number;
  /** a boid's life in seconds (from its id) */
  lifeOf(id: number): number;
  /** outside forces (fields) at a point, or null */
  force: ((x: number, y: number, z: number, out: THREE.Vector3) => void) | null;
}

export interface Births {
  data: Float32Array;
  count: number;
}

export class Flock {
  /** state is at time step / FLOCK_HZ */
  step = 0;
  n = 0;
  ids = new Float64Array(256);
  born = new Float64Array(256);
  pos = new Float64Array(256 * 3);
  vel = new Float64Array(256 * 3);
  private snaps = new Map<number, { n: number; ids: Float64Array; born: Float64Array; pos: Float64Array; vel: Float64Array }>();
  private snapEvery = 30;
  private sig = '';
  private lookup: Map<number, number> | null = null;

  /** A change to anything the flight depends on starts over. */
  setSignature(sig: string): void {
    if (sig === this.sig) return;
    this.sig = sig;
    this.snaps.clear();
    this.snapEvery = 30;
    this.reset();
  }

  reset(): void {
    this.step = 0;
    this.n = 0;
    this.lookup = null;
  }

  /** Index of the boid with this id, or -1. */
  indexOf(id: number): number {
    if (!this.lookup) {
      this.lookup = new Map();
      for (let i = 0; i < this.n; i++) this.lookup.set(this.ids[i], i);
    }
    return this.lookup.get(id) ?? -1;
  }

  /** Bring the flock to step K (time K / 60), from the nearest snapshot if K is behind. */
  advance(K: number, births: Births, settingsAt: (t: number) => FlockSettings): void {
    if (K < this.step) {
      let best = -1;
      for (const k of this.snaps.keys()) if (k <= K && k > best) best = k;
      if (best >= 0) this.restore(best);
      else this.reset();
    }
    while (this.step < K) {
      this.stepOnce(births, settingsAt(this.step * DT));
      this.step++;
      if (this.step % this.snapEvery === 0 && !this.snaps.has(this.step)) this.snapshot();
    }
  }

  private snapshot(): void {
    const n = this.n;
    this.snaps.set(this.step, { n, ids: this.ids.slice(0, n), born: this.born.slice(0, n), pos: this.pos.slice(0, n * 3), vel: this.vel.slice(0, n * 3) });
    if (this.snaps.size > 240) {
      // keep memory bounded: drop every other snapshot and take them half as often
      this.snapEvery *= 2;
      for (const k of [...this.snaps.keys()]) if (k % this.snapEvery !== 0) this.snaps.delete(k);
    }
  }

  private restore(k: number): void {
    const s = this.snaps.get(k)!;
    this.ensure(s.n);
    this.n = s.n;
    this.ids.set(s.ids);
    this.born.set(s.born);
    this.pos.set(s.pos);
    this.vel.set(s.vel);
    this.step = k;
    this.lookup = null;
  }

  private ensure(n: number): void {
    if (n <= this.ids.length) return;
    let cap = this.ids.length;
    while (cap < n) cap *= 2;
    const grow = (a: Float64Array, k: number) => {
      const b = new Float64Array(cap * k);
      b.set(a);
      return b;
    };
    this.ids = grow(this.ids, 1);
    this.born = grow(this.born, 1);
    this.pos = grow(this.pos, 3);
    this.vel = grow(this.vel, 3);
  }

  /** One step from time step·DT to (step+1)·DT. */
  private stepOnce(births: Births, s: FlockSettings): void {
    const { pos, vel } = this;
    const n = this.n;
    const t1 = (this.step + 1) * DT;
    if (n) {
      const R = Math.max(1e-3, s.radius);
      // spatial hash: cells of the neighbour radius
      const cells = new Map<number, number[]>();
      // cells that share a hash are merged: harmless, the distance test sorts them out
      const hash = (cx: number, cy: number, cz: number) => (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) | 0;
      const key = (x: number, y: number, z: number) => hash(Math.floor(x / R), Math.floor(y / R), Math.floor(z / R));
      for (let i = 0; i < n; i++) {
        const k = key(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
        let c = cells.get(k);
        if (!c) cells.set(k, (c = []));
        c.push(i);
      }
      const acc = new Float64Array(n * 3);
      const F = new THREE.Vector3();
      const R2 = R * R;
      const sepR2 = R2 * 0.25;
      for (let i = 0; i < n; i++) {
        const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2];
        const cx = Math.floor(px / R), cy = Math.floor(py / R), cz = Math.floor(pz / R);
        let cnt = 0;
        let sx = 0, sy = 0, sz = 0, ax = 0, ay = 0, az = 0, mx = 0, my = 0, mz = 0;
        for (let dz = -1; dz <= 1 && cnt < MAX_NEIGHBOURS; dz++)
          for (let dy = -1; dy <= 1 && cnt < MAX_NEIGHBOURS; dy++)
            for (let dx = -1; dx <= 1 && cnt < MAX_NEIGHBOURS; dx++) {
              const c = cells.get(hash(cx + dx, cy + dy, cz + dz));
              if (!c) continue;
              for (const j of c) {
                if (j === i) continue;
                const ex = pos[j * 3] - px, ey = pos[j * 3 + 1] - py, ez = pos[j * 3 + 2] - pz;
                const d2 = ex * ex + ey * ey + ez * ez;
                if (d2 > R2) continue;
                cnt++;
                mx += ex;
                my += ey;
                mz += ez;
                ax += vel[j * 3];
                ay += vel[j * 3 + 1];
                az += vel[j * 3 + 2];
                if (d2 < sepR2 && d2 > 1e-12) {
                  // push apart, harder the closer they are
                  const w = 1 / d2;
                  sx -= ex * w;
                  sy -= ey * w;
                  sz -= ez * w;
                }
                if (cnt >= MAX_NEIGHBOURS) break;
              }
            }
        let fx = 0, fy = 0, fz = 0;
        if (cnt) {
          // cohesion: towards the neighbours' centre; alignment: match their mean velocity
          fx += (s.cohesion * mx) / cnt + (s.alignment * (ax / cnt - vel[i * 3])) + s.separation * sx * R * 0.1;
          fy += (s.cohesion * my) / cnt + (s.alignment * (ay / cnt - vel[i * 3 + 1])) + s.separation * sy * R * 0.1;
          fz += (s.cohesion * mz) / cnt + (s.alignment * (az / cnt - vel[i * 3 + 2])) + s.separation * sz * R * 0.1;
        }
        if (s.home) {
          const hx = s.homePos[0] - px, hy = s.homePos[1] - py, hz = s.homePos[2] - pz;
          const d = Math.sqrt(hx * hx + hy * hy + hz * hz);
          const k = s.range > 0 && d > s.range ? s.home * (1 + 4 * (d / s.range - 1)) : s.home * 0.2;
          fx += hx * k;
          fy += hy * k;
          fz += hz * k;
        }
        if (s.force) {
          s.force(px, py, pz, F.set(0, 0, 0));
          fx += F.x;
          fy += F.y;
          fz += F.z;
        }
        acc[i * 3] = fx - s.drag * vel[i * 3];
        acc[i * 3 + 1] = fy - s.drag * vel[i * 3 + 1];
        acc[i * 3 + 2] = fz - s.drag * vel[i * 3 + 2];
      }
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        let vx = vel[o] + acc[o] * DT, vy = vel[o + 1] + acc[o + 1] * DT, vz = vel[o + 2] + acc[o + 2] * DT;
        const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const lim = sp > s.maxSpeed ? s.maxSpeed / sp : sp < s.minSpeed && sp > 1e-9 ? s.minSpeed / sp : 1;
        vx *= lim;
        vy *= lim;
        vz *= lim;
        vel[o] = vx;
        vel[o + 1] = vy;
        vel[o + 2] = vz;
        pos[o] += vx * DT;
        pos[o + 1] += vy * DT;
        pos[o + 2] += vz * DT;
        if (s.floorOn && pos[o + 1] < s.floorY) (pos[o + 1] = s.floorY), (vel[o + 1] = Math.abs(vel[o + 1]));
      }
    }
    // births during this step join, flown straight to the step's end
    const t0 = this.step * DT;
    const d = births.data;
    let lo = 0, hi = births.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (d[mid * REC] < t0 - 1e-9) lo = mid + 1;
      else hi = mid;
    }
    for (let r = lo; r < births.count && d[r * REC] < t1 - 1e-9; r++) {
      const o = r * REC;
      const a = t1 - d[o];
      this.ensure(this.n + 1);
      const i = this.n++;
      this.ids[i] = d[o + 7];
      this.born[i] = d[o];
      // (this.pos: ensure() may have grown the arrays)
      this.pos[i * 3] = d[o + 1] + d[o + 4] * a;
      this.pos[i * 3 + 1] = d[o + 2] + d[o + 5] * a;
      this.pos[i * 3 + 2] = d[o + 3] + d[o + 6] * a;
      this.vel[i * 3] = d[o + 4];
      this.vel[i * 3 + 1] = d[o + 5];
      this.vel[i * 3 + 2] = d[o + 6];
    }
    // the dead leave (keeping the order, so the result never depends on anything but the steps)
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      if (t1 - this.born[i] > s.lifeOf(this.ids[i])) continue;
      if (w !== i) {
        this.ids[w] = this.ids[i];
        this.born[w] = this.born[i];
        for (let c = 0; c < 3; c++) (this.pos[w * 3 + c] = this.pos[i * 3 + c]), (this.vel[w * 3 + c] = this.vel[i * 3 + c]);
      }
      w++;
    }
    this.n = w;
    this.lookup = null;
  }
}
