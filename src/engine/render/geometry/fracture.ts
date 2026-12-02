// Voronoi fracture: a convex shape cut into convex pieces, one per seed point. Each piece is the shape clipped by
// the planes halfway between its seed and every other seed. Faces remember whether they are cuts (inside).
import * as THREE from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';

export interface Face {
  pts: THREE.Vector3[];
  /** a new face made by a cut (the inside of the object) */
  cut: boolean;
}

const EPS = 1e-7;

/** Keep the part of a convex polyhedron where n·x <= d; the cut is closed with a new face. */
export function clipConvex(faces: Face[], n: THREE.Vector3, d: number): Face[] {
  const out: Face[] = [];
  const cutPts: THREE.Vector3[] = [];
  for (const f of faces) {
    const res: THREE.Vector3[] = [];
    const m = f.pts.length;
    for (let i = 0; i < m; i++) {
      const a = f.pts[i], b = f.pts[(i + 1) % m];
      const da = n.dot(a) - d, db = n.dot(b) - d;
      if (da <= EPS) res.push(a);
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
        const p = a.clone().lerp(b, da / (da - db));
        res.push(p);
        cutPts.push(p);
      } else if (Math.abs(da) <= EPS) cutPts.push(a);
    }
    if (res.length >= 3) out.push({ pts: res, cut: f.cut });
  }
  // the cap: the points on the plane, in order around their centre (counter-clockwise seen from +n)
  const uniq: THREE.Vector3[] = [];
  for (const p of cutPts) if (!uniq.some((q) => q.distanceToSquared(p) < 1e-12)) uniq.push(p);
  if (uniq.length >= 3 && out.length) {
    const c = uniq.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / uniq.length);
    const u = new THREE.Vector3().crossVectors(n, Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
    const v = new THREE.Vector3().crossVectors(n, u);
    uniq.sort((p, q) => {
      const dp = p.clone().sub(c), dq = q.clone().sub(c);
      return Math.atan2(dp.dot(v), dp.dot(u)) - Math.atan2(dq.dot(v), dq.dot(u));
    });
    out.push({ pts: uniq, cut: true });
  }
  return out;
}

/** The convex hull of a set of points, as faces (outward, counter-clockwise). */
export function hullFaces(points: THREE.Vector3[]): Face[] {
  const hull = new ConvexHull().setFromPoints(points);
  const faces: Face[] = [];
  for (const f of hull.faces) {
    const pts: THREE.Vector3[] = [];
    let e = f.edge;
    do {
      pts.push(e.head().point.clone());
      e = e.next;
    } while (e !== f.edge);
    faces.push({ pts, cut: false });
  }
  return faces;
}

/** Voronoi cells of the seeds, clipped to the shape. Empty cells (seeds outside the shape) are left out. */
export function voronoiPieces(shape: Face[], seeds: THREE.Vector3[]): Face[][] {
  const pieces: Face[][] = [];
  const n = new THREE.Vector3();
  for (let i = 0; i < seeds.length; i++) {
    let faces = shape;
    for (let j = 0; j < seeds.length && faces.length; j++) {
      if (i === j) continue;
      n.subVectors(seeds[j], seeds[i]);
      const len = n.length();
      if (len < 1e-9) continue;
      n.multiplyScalar(1 / len);
      faces = clipConvex(faces, n.clone(), n.dot(seeds[i].clone().add(seeds[j]).multiplyScalar(0.5)));
    }
    if (faces.length >= 4) pieces.push(faces);
  }
  return pieces;
}

/** A piece as a mesh geometry centred on its own middle: group 0 = outside faces, group 1 = cut faces. */
export function pieceGeometry(faces: Face[]): { geometry: THREE.BufferGeometry; centre: THREE.Vector3 } {
  const centre = new THREE.Vector3();
  let k = 0;
  for (const f of faces) for (const p of f.pts) (centre.add(p), k++);
  centre.multiplyScalar(1 / Math.max(1, k));
  const pos: number[] = [];
  const nor: number[] = [];
  const g = new THREE.BufferGeometry();
  for (const cut of [false, true]) {
    const start = pos.length / 3;
    for (const f of faces) {
      if (f.cut !== cut) continue;
      const a = f.pts[0];
      const fn = new THREE.Vector3().subVectors(f.pts[1], a).cross(new THREE.Vector3().subVectors(f.pts[2], a)).normalize();
      for (let i = 1; i < f.pts.length - 1; i++)
        for (const p of [a, f.pts[i], f.pts[i + 1]]) {
          pos.push(p.x - centre.x, p.y - centre.y, p.z - centre.z);
          nor.push(fn.x, fn.y, fn.z);
        }
    }
    g.addGroup(start, pos.length / 3 - start, cut ? 1 : 0);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.computeBoundingSphere();
  return { geometry: g, centre };
}
