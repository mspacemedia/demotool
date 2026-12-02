// Splines and the geometry built from them (sweep, lathe), plus terrain heights. Pure functions of their
// inputs, so the nodes can rebuild every frame while their params are animated and still seek exactly.
import * as THREE from 'three';

export const SPLINE_KINDS = ['Smooth', 'Corners'];
export const PROFILE_SHAPES = ['Circle', 'Rectangle', 'Star', 'Profile spline'];
export const LATHE_PROFILES = ['Vase', 'Bowl', 'Goblet', 'Profile spline'];

/** A path through points: smooth (centripetal Catmull-Rom) or straight segments. */
export function makeCurve(points: THREE.Vector3[], closed: boolean, smooth: boolean, tension = 0.5): THREE.Curve<THREE.Vector3> {
  if (points.length < 2) return new THREE.LineCurve3(points[0] ?? new THREE.Vector3(), (points[0] ?? new THREE.Vector3()).clone());
  if (smooth) return new THREE.CatmullRomCurve3(points, closed, 'centripetal', tension);
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < points.length - 1; i++) path.add(new THREE.LineCurve3(points[i], points[i + 1]));
  if (closed) path.add(new THREE.LineCurve3(points[points.length - 1], points[0]));
  return path;
}

/** Default control points of a spline with n points: a gentle S across the origin. */
export function defaultSplinePoint(i: number, n: number): number[] {
  const u = n > 1 ? i / (n - 1) : 0;
  return [Math.round((u - 0.5) * 4 * 100) / 100, Math.round(Math.sin(u * Math.PI * 2) * 0.6 * 100) / 100, 0];
}

/** Rotation-minimising frames at `count + 1` evenly spaced points (arc length) of a curve. */
export function curveFrames(curve: THREE.Curve<THREE.Vector3>, count: number, closed: boolean): { T: THREE.Vector3[]; N: THREE.Vector3[]; B: THREE.Vector3[] } {
  const T: THREE.Vector3[] = [];
  const N: THREE.Vector3[] = [];
  const B: THREE.Vector3[] = [];
  for (let i = 0; i <= count; i++) T.push(curve.getTangentAt(Math.min(1, i / count)).normalize());
  // start: the normal closest to "up" so a flat path lies flat
  const up = Math.abs(T[0].y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  N.push(up.clone().sub(T[0].clone().multiplyScalar(up.dot(T[0]))).normalize());
  for (let i = 1; i <= count; i++) {
    const n = N[i - 1].clone().sub(T[i].clone().multiplyScalar(N[i - 1].dot(T[i])));
    N.push(n.lengthSq() > 1e-12 ? n.normalize() : N[i - 1].clone());
  }
  if (closed) {
    // spread the twist left at the seam evenly along the loop
    let a = Math.acos(THREE.MathUtils.clamp(N[0].dot(N[count]), -1, 1));
    if (T[0].dot(new THREE.Vector3().crossVectors(N[count], N[0])) < 0) a = -a;
    for (let i = 1; i <= count; i++) N[i].applyAxisAngle(T[i], (a * i) / count);
  }
  for (let i = 0; i <= count; i++) B.push(new THREE.Vector3().crossVectors(T[i], N[i]));
  return { T, N, B };
}

/** A 2D cross-section: points with their outward normals (corners repeat a point, for hard edges). */
export interface Profile {
  pts: THREE.Vector2[];
  normals: THREE.Vector2[];
  /** the outline is a loop (can be capped) */
  closed: boolean;
}

export function profileShape(shape: number, p: { radius: number; width: number; height: number; points: number; inner: number; sides: number }, custom?: THREE.Vector2[]): Profile {
  const pts: THREE.Vector2[] = [];
  const normals: THREE.Vector2[] = [];
  const edge = (a: THREE.Vector2, b: THREE.Vector2) => {
    // two points per edge, both with the edge's normal
    const d = b.clone().sub(a);
    const n = new THREE.Vector2(d.y, -d.x).normalize();
    pts.push(a.clone(), b.clone());
    normals.push(n.clone(), n.clone());
  };
  if (shape === 1) {
    const w = p.width / 2, h = p.height / 2;
    const c = [new THREE.Vector2(w, -h), new THREE.Vector2(w, h), new THREE.Vector2(-w, h), new THREE.Vector2(-w, -h)];
    for (let i = 0; i < 4; i++) edge(c[i], c[(i + 1) % 4]);
    return { pts, normals, closed: true };
  }
  if (shape === 2) {
    const n = Math.max(2, Math.round(p.points));
    const c: THREE.Vector2[] = [];
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2;
      const r = i % 2 ? p.radius * p.inner : p.radius;
      c.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    }
    for (let i = 0; i < c.length; i++) edge(c[i], c[(i + 1) % c.length]);
    return { pts, normals, closed: true };
  }
  if (shape === 3 && custom && custom.length > 1) {
    // a spline as the profile: smooth normals from the neighbours
    const closed = custom[0].distanceTo(custom[custom.length - 1]) < 1e-4;
    const list = closed ? custom.slice(0, -1) : custom;
    for (let i = 0; i < list.length; i++) {
      const a = list[closed ? (i - 1 + list.length) % list.length : Math.max(0, i - 1)];
      const b = list[closed ? (i + 1) % list.length : Math.min(list.length - 1, i + 1)];
      const d = b.clone().sub(a);
      pts.push(list[i].clone());
      normals.push(new THREE.Vector2(d.y, -d.x).normalize());
    }
    if (closed) (pts.push(pts[0].clone()), normals.push(normals[0].clone()));
    return { pts, normals, closed };
  }
  const sides = Math.max(3, Math.round(p.sides));
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    pts.push(new THREE.Vector2(Math.cos(a) * p.radius, Math.sin(a) * p.radius));
    normals.push(new THREE.Vector2(Math.cos(a), Math.sin(a)));
  }
  return { pts, normals, closed: true };
}

export interface SweepOptions {
  segments: number;
  start: number;
  end: number;
  /** degrees of twist from the start of the path to its end */
  twist: number;
  /** size of the profile at the path's end (1 = same as the start) */
  taper: number;
  caps: boolean;
  closedPath: boolean;
}

/** A profile swept along a path. The frames are fixed along the whole path, so animating start / end doesn't twist. */
export function sweepGeometry(curve: THREE.Curve<THREE.Vector3>, profile: Profile, o: SweepOptions): THREE.BufferGeometry {
  const S = Math.max(2, Math.round(o.segments));
  const frames = curveFrames(curve, S, o.closedPath);
  const a = THREE.MathUtils.clamp(Math.min(o.start, o.end), 0, 1);
  const b = THREE.MathUtils.clamp(Math.max(o.start, o.end), 0, 1);
  const rows = Math.max(1, Math.ceil((b - a) * S));
  const P = profile.pts.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const frameAt = (u: number) => {
    const k = u * S;
    const i0 = Math.min(S - 1, Math.floor(k));
    const f = k - i0;
    const T = curve.getTangentAt(u).normalize();
    const N = frames.N[i0].clone().lerp(frames.N[i0 + 1], f);
    N.sub(T.clone().multiplyScalar(N.dot(T))).normalize();
    return { T, N, B: new THREE.Vector3().crossVectors(T, N) };
  };
  const ring = (u: number) => {
    const c = curve.getPointAt(u);
    const { N, B } = frameAt(u);
    const tw = THREE.MathUtils.degToRad(o.twist * u);
    const cs = Math.cos(tw), sn = Math.sin(tw);
    const sc = 1 + (o.taper - 1) * u;
    const out: { p: THREE.Vector3; n: THREE.Vector3 }[] = [];
    for (let j = 0; j < P; j++) {
      const q = profile.pts[j], qn = profile.normals[j];
      const x = (q.x * cs - q.y * sn) * sc, y = (q.x * sn + q.y * cs) * sc;
      const nx = qn.x * cs - qn.y * sn, ny = qn.x * sn + qn.y * cs;
      out.push({ p: c.clone().addScaledVector(N, x).addScaledVector(B, y), n: N.clone().multiplyScalar(nx).addScaledVector(B, ny).normalize() });
    }
    return out;
  };
  // perimeter lengths for v
  const vAt: number[] = [0];
  for (let j = 1; j < P; j++) vAt.push(vAt[j - 1] + profile.pts[j].distanceTo(profile.pts[j - 1]));
  const vLen = vAt[P - 1] || 1;
  const rings: ReturnType<typeof ring>[] = [];
  for (let i = 0; i <= rows; i++) {
    const u = a + ((b - a) * i) / rows;
    const r = ring(u);
    rings.push(r);
    for (let j = 0; j < P; j++) {
      pos.push(r[j].p.x, r[j].p.y, r[j].p.z);
      nor.push(r[j].n.x, r[j].n.y, r[j].n.z);
      uv.push(u, vAt[j] / vLen);
    }
  }
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < P - 1; j++) {
      // skip the zero-length step between two copies of a corner point
      if (profile.pts[j].distanceToSquared(profile.pts[j + 1]) < 1e-12) continue;
      const k0 = i * P + j, k1 = k0 + P;
      // counter-clockwise seen from outside (along the profile normal)
      idx.push(k0, k0 + 1, k1, k1, k0 + 1, k1 + 1);
    }
  // caps: the profile's outline triangulated at both ends
  if (o.caps && profile.closed && b - a > 1e-4 && !(o.closedPath && a <= 0 && b >= 1)) {
    const outline: THREE.Vector2[] = [];
    const map: number[] = [];
    for (let j = 0; j < P - 1; j++) {
      if (outline.length && profile.pts[j].distanceToSquared(outline[outline.length - 1]) < 1e-12) continue;
      outline.push(profile.pts[j]);
      map.push(j);
    }
    if (outline.length > 1 && outline[0].distanceToSquared(outline[outline.length - 1]) < 1e-12) (outline.pop(), map.pop());
    const tris = THREE.ShapeUtils.triangulateShape(outline, []);
    for (const [end, r] of [[0, rings[0]], [1, rings[rings.length - 1]]] as const) {
      const T = frameAt(end ? b : a).T.multiplyScalar(end ? 1 : -1);
      const base = pos.length / 3;
      for (const j of map) {
        pos.push(r[j].p.x, r[j].p.y, r[j].p.z);
        nor.push(T.x, T.y, T.z);
        uv.push(profile.pts[j].x, profile.pts[j].y);
      }
      // the outline runs counter-clockwise seen from +T: the start cap faces backwards, so flip it
      for (const t of tris) end ? idx.push(base + t[0], base + t[1], base + t[2]) : idx.push(base + t[0], base + t[2], base + t[1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  // for line drawings of the sweep (ringLines): the first rings × P vertices are the rings
  g.userData.sweep = { P, rings: rows + 1 };
  return g;
}

export const SWEEP_LINES = ['Edges (by angle)', 'Rings', 'Rings + lengthwise', 'Lengthwise'];

/**
 * The lines an outline style draws for a sweep: its cross-section rings (every `every`-th), the lines running
 * along it through each corner of the profile, or both. Null for mode 0 (the usual edges by angle).
 */
export function ringLines(g: THREE.BufferGeometry, mode: number, every: number): THREE.BufferGeometry | null {
  const info = g.userData.sweep as { P: number; rings: number } | undefined;
  if (!mode || !info) return null;
  const { P, rings } = info;
  const pos = g.getAttribute('position');
  const out: number[] = [];
  const v = (k: number) => [pos.getX(k), pos.getY(k), pos.getZ(k)];
  const same = (a: number, b: number) => Math.abs(pos.getX(a) - pos.getX(b)) + Math.abs(pos.getY(a) - pos.getY(b)) + Math.abs(pos.getZ(a) - pos.getZ(b)) < 1e-7;
  const seg = (a: number, b: number) => out.push(...v(a), ...v(b));
  const step = Math.max(1, Math.round(every));
  if (mode === 1 || mode === 2) {
    for (let i = 0; i < rings; i++) {
      // every step-th ring, and always the last one (the end of the tube)
      if (i % step !== 0 && i !== rings - 1) continue;
      for (let j = 0; j < P - 1; j++) if (!same(i * P + j, i * P + j + 1)) seg(i * P + j, i * P + j + 1);
    }
  }
  if (mode === 2 || mode === 3) {
    // one line per distinct profile point (corners are stored twice; a closed outline repeats its first point)
    const firsts: number[] = [];
    for (let j = 0; j < P; j++) if (!firsts.some((k) => same(k, j))) firsts.push(j);
    for (const j of firsts) for (let i = 0; i < rings - 1; i++) seg(i * P + j, (i + 1) * P + j);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return lg;
}

/** Built-in lathe outlines (radius, height). */
export function latheProfile(kind: number): THREE.Vector2[] {
  const P = (pts: number[][]) => pts.map(([x, y]) => new THREE.Vector2(x, y));
  if (kind === 1) return P([[0, 0], [0.35, 0.02], [0.6, 0.12], [0.75, 0.35], [0.8, 0.55], [0.76, 0.56], [0.7, 0.37], [0.55, 0.16], [0.3, 0.08], [0, 0.07]]);
  if (kind === 2) return P([[0, 0], [0.4, 0.02], [0.4, 0.06], [0.08, 0.1], [0.05, 0.4], [0.08, 0.7], [0.4, 0.8], [0.5, 1.2], [0.47, 1.21], [0.37, 0.85], [0, 0.78]]);
  return P([[0, 0], [0.3, 0], [0.45, 0.2], [0.5, 0.5], [0.38, 0.85], [0.22, 1.05], [0.25, 1.25], [0.3, 1.3], [0.27, 1.31], [0.2, 1.2]]);
}

/** Smooth a polyline outline (Catmull-Rom through the points) into n points. */
export function smoothOutline(pts: THREE.Vector2[], n: number): THREE.Vector2[] {
  if (pts.length < 3) return pts;
  const c = new THREE.SplineCurve(pts);
  return c.getSpacedPoints(Math.max(2, n));
}

// ---------- terrain ----------

export const TERRAIN_MODES = ['Noise (fbm)', 'Ridged', 'Height image', 'Audio waterfall'];

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(seed + 1, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export function noise2(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Fractal noise height, 0..1 (ridged: sharp crests). */
export function fbm2(x: number, y: number, octaves: number, gain: number, seed: number, ridged: boolean): number {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    let n = noise2(x * f, y * f, seed + o * 31);
    if (ridged) n = 1 - Math.abs(n * 2 - 1);
    if (ridged) n *= n;
    sum += n * amp;
    norm += amp;
    amp *= gain;
    f *= 2.03;
  }
  return sum / (norm || 1);
}

/** A grid of heights (rows along z) as a displaced plane, with smooth normals and optional height colours. */
export function terrainGeometry(res: number, size: [number, number], height: (ix: number, iz: number) => number, colour?: (h: number) => [number, number, number]): THREE.BufferGeometry {
  const n = Math.max(2, Math.round(res));
  const g = new THREE.PlaneGeometry(size[0], size[1], n - 1, n - 1);
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const cols = colour ? new Float32Array(pos.count * 3) : null;
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) {
      const k = iz * n + ix;
      const h = height(ix, iz);
      pos.setY(k, h);
      if (cols) cols.set(colour!(h), k * 3);
    }
  if (cols) g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
