// Particles hitting objects (Particles "hit objects" param).
//
// Every mesh of the chosen objects becomes a simple collider, as it is posed in this frame: spheres for sphere
// meshes, otherwise the mesh's own bounding box (oriented with the mesh, so a turned Plane or a letter is a thin
// tilted box). Particles test the segment they travel in one step against them, so even fast ones can't pass
// through a thin Plane, and bounce off with the emitter's bounce and friction.
// A uniform grid keeps the tests local when there are many colliders (an Array of copies).
import * as THREE from 'three';
import { isSurfaceMesh } from './outline';

interface Collider {
  sphere: boolean;
  /** world centre / radius (sphere) */
  c: THREE.Vector3;
  r: number;
  /** box: mesh world matrix, its inverse and normal matrix; the box in mesh space */
  m: THREE.Matrix4;
  inv: THREE.Matrix4;
  nm: THREE.Matrix3;
  min: THREE.Vector3;
  max: THREE.Vector3;
  /** world scale of the mesh per axis (to grow the box by a world-space radius) */
  sc: THREE.Vector3;
  /** world bounds (broad phase) */
  aabb: THREE.Box3;
  /** last segment it was tested against (avoids testing a collider twice per query) */
  mark: number;
}

const EPS = 1e-3;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _box = new THREE.Box3();
const _lo = new THREE.Vector3();
const _hi = new THREE.Vector3();
const _sph = new THREE.Sphere();

export interface Hit {
  /** fraction of the segment where it hits */
  t: number;
  /** world normal at the hit, out of the collider */
  n: THREE.Vector3;
  /** the start of the segment was inside: push out to this point */
  inside: boolean;
  out: THREE.Vector3;
}

export class ParticleColliders {
  private list: Collider[] = [];
  private big: Collider[] = [];
  private grid = new Map<string, Collider[]>();
  private cell = 1;
  private mark = 0;
  /** changes when any collider moves or the set changes */
  hash = 0;

  get size(): number {
    return this.list.length;
  }

  /** Rebuild from the meshes under `roots` (world matrices must be current). */
  build(roots: THREE.Object3D[]): void {
    const list: Collider[] = [];
    let h = 2166136261;
    const mix = (x: number) => (h = Math.imul(h ^ Math.round(x * 1000), 16777619));
    for (const root of roots) {
      root.traverseVisible((o) => {
        const mesh = o as THREE.Mesh;
        if (!isSurfaceMesh(mesh) || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
        const geo = mesh.geometry;
        if (!geo?.attributes.position) return;
        if (!geo.boundingBox) geo.computeBoundingBox();
        const m = mesh.matrixWorld.clone();
        for (const e of m.elements) mix(e);
        const aabb = geo.boundingBox!.clone().applyMatrix4(m);
        const sphere = /Sphere|Icosahedron/.test(geo.type);
        const col: Collider = {
          sphere,
          c: new THREE.Vector3(),
          r: 0,
          m,
          inv: m.clone().invert(),
          nm: new THREE.Matrix3().getNormalMatrix(m),
          sc: new THREE.Vector3().setFromMatrixScale(m),
          min: geo.boundingBox!.min.clone(),
          max: geo.boundingBox!.max.clone(),
          aabb,
          mark: 0,
        };
        if (sphere) {
          if (!geo.boundingSphere) geo.computeBoundingSphere();
          _sph.copy(geo.boundingSphere!).applyMatrix4(m);
          col.c.copy(_sph.center);
          col.r = _sph.radius;
        }
        list.push(col);
      });
    }
    mix(list.length);
    this.hash = h >>> 0;
    this.list = list;
    // broad phase: a grid sized from the typical collider
    this.grid.clear();
    this.big = [];
    if (list.length <= 8) {
      this.big = list;
      return;
    }
    const sizes = list.map((c) => c.aabb.getSize(_a).length()).sort((x, y) => x - y);
    this.cell = Math.min(8, Math.max(0.1, sizes[sizes.length >> 1]));
    for (const c of list) {
      const [x0, y0, z0] = this.cellOf(c.aabb.min);
      const [x1, y1, z1] = this.cellOf(c.aabb.max);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 512) {
        this.big.push(c);
        continue;
      }
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          for (let z = z0; z <= z1; z++) {
            const k = `${x},${y},${z}`;
            const l = this.grid.get(k);
            if (l) l.push(c);
            else this.grid.set(k, [c]);
          }
    }
  }

  private cellOf(p: THREE.Vector3): [number, number, number] {
    return [Math.floor(p.x / this.cell), Math.floor(p.y / this.cell), Math.floor(p.z / this.cell)];
  }

  /** First hit of a ball of radius `pr` moving from a to b, or null. */
  segment(ax: number, ay: number, az: number, bx: number, by: number, bz: number, out: Hit, pr = 0): Hit | null {
    if (!this.list.length) return null;
    const mark = ++this.mark;
    let best: Hit | null = null;
    out.t = Infinity;
    const test = (c: Collider) => {
      if (c.mark === mark) return;
      c.mark = mark;
      if (c.sphere ? this.sphere(c, ax, ay, az, bx, by, bz, out, pr) : this.box(c, ax, ay, az, bx, by, bz, out, pr)) best = out;
    };
    for (const c of this.big) test(c);
    if (this.grid.size) {
      _box.makeEmpty().expandByPoint(_a.set(ax, ay, az)).expandByPoint(_b.set(bx, by, bz)).expandByScalar(pr);
      const [x0, y0, z0] = this.cellOf(_box.min);
      const [x1, y1, z1] = this.cellOf(_box.max);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 64) for (const c of this.list) test(c);
      else
        for (let x = x0; x <= x1; x++)
          for (let y = y0; y <= y1; y++)
            for (let z = z0; z <= z1; z++) {
              const l = this.grid.get(`${x},${y},${z}`);
              if (l) for (const c of l) test(c);
            }
    }
    return best;
  }

  private sphere(c: Collider, ax: number, ay: number, az: number, bx: number, by: number, bz: number, out: Hit, pr: number): boolean {
    const ox = ax - c.c.x, oy = ay - c.c.y, oz = az - c.c.z;
    const R = c.r + pr;
    const r2 = R * R;
    const o2 = ox * ox + oy * oy + oz * oz;
    if (o2 < r2) {
      // started inside: out along the radius
      if (out.t <= 0) return false;
      const l = Math.sqrt(o2) || 1;
      out.t = 0;
      out.inside = true;
      out.n.set(ox / l, oy / l, oz / l);
      if (o2 === 0) out.n.set(0, 1, 0);
      out.out.copy(c.c).addScaledVector(out.n, R + EPS);
      return true;
    }
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const A = dx * dx + dy * dy + dz * dz;
    if (A < 1e-14) return false;
    const B = ox * dx + oy * dy + oz * dz;
    if (B >= 0) return false; // moving away
    const disc = B * B - A * (o2 - r2);
    if (disc < 0) return false;
    const t = (-B - Math.sqrt(disc)) / A;
    if (t < 0 || t > 1 || t >= out.t) return false;
    out.t = t;
    out.inside = false;
    out.n.set(ox + dx * t, oy + dy * t, oz + dz * t).normalize();
    return true;
  }

  private box(c: Collider, ax: number, ay: number, az: number, bx: number, by: number, bz: number, out: Hit, pr: number): boolean {
    const a = _a.set(ax, ay, az).applyMatrix4(c.inv);
    const b = _b.set(bx, by, bz).applyMatrix4(c.inv);
    const d = _d.subVectors(b, a);
    // the box grown by the particle's radius (in mesh space, so divided by the mesh's scale)
    const lo = _lo.set(pr / Math.max(1e-9, c.sc.x), pr / Math.max(1e-9, c.sc.y), pr / Math.max(1e-9, c.sc.z));
    const hi = _hi.copy(c.max).add(lo);
    lo.subVectors(c.min, lo);
    // started inside (a solid box): out through the nearest face
    if (a.x > lo.x && a.x < hi.x && a.y > lo.y && a.y < hi.y && a.z > lo.z && a.z < hi.z) {
      if (out.t <= 0) return false;
      let axis = 0, side = 1, depth = Infinity;
      for (let k = 0; k < 3; k++) {
        const v = a.getComponent(k);
        const dl = v - lo.getComponent(k), dh = hi.getComponent(k) - v;
        if (dl < depth) (depth = dl), (axis = k), (side = -1);
        if (dh < depth) (depth = dh), (axis = k), (side = 1);
      }
      a.setComponent(axis, side > 0 ? hi.getComponent(axis) : lo.getComponent(axis));
      out.t = 0;
      out.inside = true;
      this.worldNormal(c, axis, side, out.n);
      out.out.copy(a).applyMatrix4(c.m).addScaledVector(out.n, EPS);
      return true;
    }
    // slab test
    let tmin = 0, tmax = 1, axis = -1, side = 0;
    for (let k = 0; k < 3; k++) {
      const o = a.getComponent(k), dk = d.getComponent(k), l = lo.getComponent(k), h = hi.getComponent(k);
      if (Math.abs(dk) < 1e-12) {
        if (o < l || o > h) return false;
        continue;
      }
      // entering through the min face when moving up the axis, the max face when moving down (also for a flat box)
      const s = dk > 0 ? -1 : 1;
      const ta = (l - o) / dk, tb = (h - o) / dk;
      const t0 = Math.min(ta, tb), t1 = Math.max(ta, tb);
      if (t0 > tmin) (tmin = t0), (axis = k), (side = s);
      if (t1 < tmax) tmax = t1;
      if (tmin > tmax) return false;
    }
    if (axis < 0 || tmin >= out.t) return false; // no entry face (inside on the start), or a closer hit already
    out.t = tmin;
    out.inside = false;
    this.worldNormal(c, axis, side, out.n);
    return true;
  }

  private worldNormal(c: Collider, axis: number, side: number, n: THREE.Vector3): void {
    _n.set(0, 0, 0).setComponent(axis, side);
    n.copy(_n).applyMatrix3(c.nm).normalize();
  }
}

/**
 * Move a particle state [*, px, py, pz, vx, vy, vz] that went from (ax, ay, az) to its current position this
 * step: if it hit a collider, put it at the surface and bounce its velocity.
 */
export function collideStep(set: ParticleColliders, st: Float64Array, ax: number, ay: number, az: number, bounce: number, friction: number, hit: Hit, pr = 0): void {
  const h = set.segment(ax, ay, az, st[1], st[2], st[3], hit, pr);
  if (!h) return;
  const n = h.n;
  if (h.inside) {
    st[1] = h.out.x;
    st[2] = h.out.y;
    st[3] = h.out.z;
  } else {
    const t = h.t;
    st[1] = ax + (st[1] - ax) * t + n.x * EPS;
    st[2] = ay + (st[2] - ay) * t + n.y * EPS;
    st[3] = az + (st[3] - az) * t + n.z * EPS;
  }
  const vn = st[4] * n.x + st[5] * n.y + st[6] * n.z;
  if (vn >= 0) return;
  // split into along the normal (bounced) and along the surface (slowed by friction)
  const k = 1 - Math.min(1, Math.max(0, friction));
  const nx = vn * n.x, ny = vn * n.y, nz = vn * n.z;
  st[4] = (st[4] - nx) * k - nx * bounce;
  st[5] = (st[5] - ny) * k - ny * bounce;
  st[6] = (st[6] - nz) * k - nz * bounce;
}

export function newHit(): Hit {
  return { t: Infinity, n: new THREE.Vector3(), inside: false, out: new THREE.Vector3() };
}
