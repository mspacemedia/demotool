// Runtimes of Trail, Morph, Metaballs and Fracture.
import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import type { ParamValues } from '../../project';
import { hash01 } from '../array';
import { applyShading, applyStandardMaterial, applyTransform, StyleKit, type FrameCtx, type ObjectRuntime } from '../objects';
import { DeformProgram } from '../shaderProgram';
import { isSurfaceMesh } from '../outline';
import { fracturePieces, fractureSurface, voronoiCells } from './fracture';
import { makeCurve, profileShape, ringLines, sweepGeometry } from './spline';
import { CLOTH_HZ, ClothSim, type ClothSettings } from '../../physics/cloth';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];
const DEG = Math.PI / 180;

/** A single shaded mesh with Mesh's material, style and deform (geometry is up to the subclass). */
abstract class SurfaceRuntime implements ObjectRuntime {
  object: THREE.Mesh;
  deform = new DeformProgram();
  /** shown in the Inspector (e.g. why a morph is approximate) */
  note = '';
  protected material = new THREE.MeshStandardMaterial();
  private kit = new StyleKit(this.deform);

  constructor(geometry: THREE.BufferGeometry = new THREE.BufferGeometry()) {
    this.object = new THREE.Mesh(geometry, this.material);
    this.deform.patch(this.material);
  }

  abstract build(p: ParamValues, ctx: FrameCtx): void;

  update(p: ParamValues, ctx: FrameCtx): void {
    this.build(p, ctx);
    applyTransform(this.object, p);
    applyStandardMaterial(this.material, p);
    this.kit.update(p);
    this.kit.apply(this.object, this.material);
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
    this.kit.dispose();
  }
}

// ---------- trail ----------

export class TrailRuntime extends SurfaceRuntime {
  /** where the leading object is at scene time t (set by the engine; null = nothing wired) */
  leaderAt: ((t: number) => THREE.Vector3) | null = null;
  private key = '';

  build(p: ParamValues, ctx: FrameCtx): void {
    const lead = this.leaderAt;
    const len = Math.max(0.01, f1(p, 'length', 1));
    const n = Math.max(3, Math.min(256, Math.round(f1(p, 'samples', 48))));
    const pts: THREE.Vector3[] = [];
    if (lead) for (let i = 0; i <= n; i++) pts.push(lead(ctx.local - (len * i) / n));
    // drop points that didn't move (a still object leaves no trail)
    const kept: THREE.Vector3[] = [];
    for (const q of pts) if (!kept.length || kept[kept.length - 1].distanceToSquared(q) > 1e-10) kept.push(q);
    const keys = ['radius', 'taper', 'shape', 'width', 'sides', 'lines', 'ringEvery', 'samples'].map((k) => p[k]?.[0]);
    const key = JSON.stringify([kept.map((v) => [v.x, v.y, v.z]), keys]);
    if (key === this.key) return;
    this.key = key;
    this.object.geometry.dispose();
    if (kept.length < 2) {
      this.object.geometry = new THREE.BufferGeometry();
      return;
    }
    const ribbon = Math.round(f1(p, 'shape', 0)) === 1;
    const prof = ribbon
      ? profileShape(1, { radius: 0, width: f1(p, 'width', 0.3), height: 0.002, points: 0, inner: 0, sides: 0 })
      : profileShape(0, { radius: f1(p, 'radius', 0.05), width: 0, height: 0, points: 0, inner: 0, sides: f1(p, 'sides', 8) });
    // head first, so the taper (size at the end) is the tail's size
    // one ring per sample: a line drawing of the trail shows the outline once per step of time
    const g = sweepGeometry(makeCurve(kept, false, true), prof, { segments: Math.max(2, kept.length - 1), start: 0, end: 1, twist: 0, taper: f1(p, 'taper', 0), caps: !ribbon, closedPath: false });
    g.userData.lines = ringLines(g, Math.round(f1(p, 'lines', 0)), f1(p, 'ringEvery', 1)) ?? undefined;
    this.object.geometry = g;
  }
}

// ---------- morph ----------

/** Vertex positions and normals of all meshes under an object, in the object's own space. */
function bakedVertices(root: THREE.Object3D): { pos: Float32Array; nor: Float32Array; index: number[] | null; key: string } | null {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  let mesh: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!mesh && isSurfaceMesh(o) && o.geometry.getAttribute('position')) mesh = o;
  });
  if (!mesh) return null;
  const m = mesh as THREE.Mesh;
  const g = m.geometry;
  const toRoot = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
  // the root's own transform is the morph node's to set: keep only the mesh's place inside its object
  const P = g.getAttribute('position'), N = g.getAttribute('normal');
  const pos = new Float32Array(P.count * 3), nor = new Float32Array(P.count * 3);
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(toRoot);
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(toRoot);
    pos.set([v.x, v.y, v.z], i * 3);
    if (N) v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
    else v.set(0, 1, 0);
    nor.set([v.x, v.y, v.z], i * 3);
  }
  const idx = g.getIndex();
  return { pos, nor, index: idx ? Array.from(idx.array as ArrayLike<number>) : null, key: `${g.uuid}|${toRoot.elements.map((x) => x.toFixed(4)).join(',')}` };
}

/** For each vertex of a, the vertex of b in the most similar direction from b's centre (shape-to-shape morphs). */
function mapByDirection(a: Float32Array, b: Float32Array): Int32Array {
  const centre = (p: Float32Array) => {
    const c = new THREE.Vector3();
    for (let i = 0; i < p.length; i += 3) c.x += p[i], c.y += p[i + 1], c.z += p[i + 2];
    return c.multiplyScalar(3 / Math.max(3, p.length));
  };
  const ca = centre(a), cb = centre(b);
  // bin b's directions on a 16x16 grid of (latitude, longitude)
  const G = 16;
  const bins: number[][] = Array.from({ length: G * G }, () => []);
  const dirB: THREE.Vector3[] = [];
  const bin = (d: THREE.Vector3) => {
    const lat = Math.min(G - 1, Math.floor(((Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI) + 0.5) * G));
    const lon = Math.min(G - 1, Math.floor(((Math.atan2(d.z, d.x) / (2 * Math.PI)) + 0.5) * G));
    return [lat, lon];
  };
  for (let i = 0; i < b.length / 3; i++) {
    const d = new THREE.Vector3(b[i * 3] - cb.x, b[i * 3 + 1] - cb.y, b[i * 3 + 2] - cb.z).normalize();
    dirB.push(d);
    const [la, lo] = bin(d);
    bins[la * G + lo].push(i);
  }
  const out = new Int32Array(a.length / 3);
  const d = new THREE.Vector3();
  for (let i = 0; i < out.length; i++) {
    d.set(a[i * 3] - ca.x, a[i * 3 + 1] - ca.y, a[i * 3 + 2] - ca.z).normalize();
    const [la, lo] = bin(d);
    let best = 0, bestDot = -2;
    for (let r = 1; r <= G && bestDot < -1; r++)
      for (let y = la - r; y <= la + r; y++)
        for (let x = lo - r; x <= lo + r; x++) {
          if (y < 0 || y >= G) continue;
          for (const j of bins[y * G + ((x % G) + G) % G]) {
            const dd = d.dot(dirB[j]);
            if (dd > bestDot) (bestDot = dd), (best = j);
          }
        }
    out[i] = best;
  }
  return out;
}

export class MorphRuntime extends SurfaceRuntime {
  from: THREE.Object3D | null = null;
  to: THREE.Object3D | null = null;
  private pairKey = '';
  private a: ReturnType<typeof bakedVertices> = null;
  private b: ReturnType<typeof bakedVertices> = null;
  private map: Int32Array | null = null;
  private lastAmount = NaN;

  build(p: ParamValues): void {
    const a = this.from ? bakedVertices(this.from) : null;
    const b = this.to ? bakedVertices(this.to) : null;
    const amount = THREE.MathUtils.clamp(f1(p, 'amount', 0), 0, 1);
    const key = `${a?.key ?? '-'}>${b?.key ?? '-'}`;
    if (key !== this.pairKey) {
      this.pairKey = key;
      this.a = a;
      this.b = b;
      this.lastAmount = NaN;
      this.map = a && b && a.pos.length !== b.pos.length ? mapByDirection(a.pos, b.pos) : null;
      this.note = !a ? 'Wire an object into "from" (and another into "to").' : !b ? 'Wire an object into "to".' : this.map ? 'The shapes have different vertex counts: each point of "from" goes to the point of "to" in the same direction from the centre. Shapes made with the same vertex count morph exactly.' : '';
      this.object.geometry.dispose();
      const g = new THREE.BufferGeometry();
      if (a) {
        g.setAttribute('position', new THREE.BufferAttribute(a.pos.slice(), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(a.nor.slice(), 3));
        if (a.index) g.setIndex(a.index);
      }
      this.object.geometry = g;
    }
    if (!this.a || !this.b || amount === this.lastAmount) return;
    this.lastAmount = amount;
    const g = this.object.geometry;
    const P = g.getAttribute('position') as THREE.BufferAttribute, N = g.getAttribute('normal') as THREE.BufferAttribute;
    const pa = this.a.pos, na = this.a.nor, pb = this.b.pos, nb = this.b.nor;
    const map = this.map;
    const n = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      const j = map ? map[i] : i;
      P.setXYZ(i, pa[i * 3] + (pb[j * 3] - pa[i * 3]) * amount, pa[i * 3 + 1] + (pb[j * 3 + 1] - pa[i * 3 + 1]) * amount, pa[i * 3 + 2] + (pb[j * 3 + 2] - pa[i * 3 + 2]) * amount);
      n.set(na[i * 3] + (nb[j * 3] - na[i * 3]) * amount, na[i * 3 + 1] + (nb[j * 3 + 1] - na[i * 3 + 1]) * amount, na[i * 3 + 2] + (nb[j * 3 + 2] - na[i * 3 + 2]) * amount).normalize();
      N.setXYZ(i, n.x, n.y, n.z);
    }
    P.needsUpdate = true;
    N.needsUpdate = true;
    g.computeBoundingSphere();
  }
}

// ---------- metaballs ----------

export class MetaballRuntime implements ObjectRuntime {
  object: THREE.Group = new THREE.Group();
  deform = new DeformProgram();
  private material = new THREE.MeshStandardMaterial();
  private kit = new StyleKit(this.deform);
  private mc: MarchingCubes | null = null;
  private res = 0;

  constructor() {
    this.deform.patch(this.material);
  }

  update(p: ParamValues, ctx: FrameCtx): void {
    const res = Math.max(12, Math.min(96, Math.round(f1(p, 'resolution', 40))));
    if (!this.mc || res !== this.res) {
      if (this.mc) (this.object.remove(this.mc), this.mc.geometry.dispose());
      this.mc = new MarchingCubes(res, this.material, false, false, 60000);
      this.mc.frustumCulled = false;
      this.res = res;
      this.object.add(this.mc);
    }
    const mc = this.mc;
    const count = Math.max(1, Math.min(32, Math.round(f1(p, 'count', 8))));
    const seed = Math.round(f1(p, 'seed', 1));
    const spread = f1(p, 'spread', 0.6);
    const speed = f1(p, 'speed', 0.5);
    const bass = f1(p, 'ballBass', 0.5);
    const strength = f1(p, 'strength', 0.5) * (1 + bass * (ctx.fft?.[0] ?? 0));
    const t = ctx.local * speed;
    mc.isolation = f1(p, 'isolation', 80);
    mc.reset();
    for (let i = 0; i < count; i++) {
      const r = (k: number) => hash01(i, k, seed);
      // each ball drifts on its own smooth orbit inside the box (closed form, so seeking is exact)
      const x = 0.5 + spread * 0.32 * Math.sin(t * (0.6 + r(1)) + r(2) * 6.28);
      const y = 0.5 + spread * 0.32 * Math.sin(t * (0.5 + r(3)) + r(4) * 6.28);
      const z = 0.5 + spread * 0.32 * Math.cos(t * (0.4 + r(5)) + r(6) * 6.28);
      mc.addBall(x, y, z, strength * (0.6 + 0.8 * r(7)), 12);
    }
    const sub = f1(p, 'floor', 0);
    if (sub > 0) mc.addPlaneY(sub * 2, 12);
    mc.update();
    applyTransform(this.object, p);
    applyStandardMaterial(this.material, p);
    this.kit.update(p);
    this.kit.apply(mc, this.material);
  }

  dispose(): void {
    this.mc?.geometry.dispose();
    this.material.dispose();
    this.kit.dispose();
  }
}

// ---------- fracture ----------

/**
 * Pieces of recent fractures by their key, shared by every engine: cutting is slow, and the clip engines of a layered
 * timeline (and the warm-up) fracture the same source. Cached geometries are only disposed when they drop out.
 */
const fractureCache = new Map<string, Fractured>();
interface Fractured {
  pieces: { geometry: THREE.BufferGeometry; centre: THREE.Vector3 }[];
  /** middle of the source's bounds (pieces fly out from it) */
  centre: THREE.Vector3;
}
const FRACTURE_CACHE = 8;

function fracturedPieces(key: string, leaves: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[], count: number, seed: number): Fractured {
  const hit = fractureCache.get(key);
  if (hit) {
    fractureCache.delete(key);
    fractureCache.set(key, hit);
    return hit;
  }
  const out: Fractured = { pieces: [], centre: new THREE.Vector3() };
  // seeds spread through the whole source's bounds; each mesh is cut by all of them
  const box = new THREE.Box3();
  const surfaces = leaves.map(({ g, m }) => fractureSurface(g, m));
  for (const surface of surfaces) box.union(surface.bounds);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(out.centre);
    const seeds: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) seeds.push(new THREE.Vector3(box.min.x + hash01(i, 1, seed) * size.x, box.min.y + hash01(i, 2, seed) * size.y, box.min.z + hash01(i, 3, seed) * size.z));
    const cells = voronoiCells(box, seeds);
    for (const surface of surfaces) out.pieces.push(...fracturePieces(surface, cells));
  }
  fractureCache.set(key, out);
  while (fractureCache.size > FRACTURE_CACHE) {
    const [oldest, dropped] = fractureCache.entries().next().value!;
    fractureCache.delete(oldest);
    for (const pc of dropped.pieces) pc.geometry.dispose(); // a runtime still showing them uploads them again
  }
  return out;
}

export class FractureRuntime implements ObjectRuntime {
  object = new THREE.Group();
  deform?: undefined;
  colliderShape = null;
  source: THREE.Object3D | null = null;
  private outer = new THREE.MeshStandardMaterial();
  private inner = new THREE.MeshStandardMaterial();
  private pieces: { mesh: THREE.Mesh; centre: THREE.Vector3; dir: THREE.Vector3; axis: THREE.Vector3; spin: number }[] = [];
  private key = '';

  update(p: ParamValues): void {
    const src = this.source;
    const count = Math.max(2, Math.min(200, Math.round(f1(p, 'pieces', 24))));
    const seed = Math.round(f1(p, 'seed', 1));
    const leaves: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[] = [];
    if (src) {
      src.updateMatrixWorld(true);
      // in the source object's own space: the fracture node's transform places the pieces
      const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
      src.traverse((o) => {
        if (isSurfaceMesh(o) && o.geometry.getAttribute('position')) leaves.push({ g: o.geometry, m: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld) });
      });
    }
    const key = JSON.stringify([count, seed, leaves.map((l) => [l.g.uuid, l.m.elements.map((x) => +x.toFixed(4))])]);
    if (key !== this.key) {
      this.key = key;
      this.rebuild(key, leaves, count, seed);
    }
    applyTransform(this.object, p);
    applyStandardMaterial(this.outer, p);
    this.inner.color.fromArray(v3(p, 'innerColor', [0.9, 0.5, 0.2]));
    this.inner.emissive.fromArray(v3(p, 'innerColor', [0.9, 0.5, 0.2]));
    this.inner.emissiveIntensity = f1(p, 'innerGlow', 0);
    this.inner.roughness = 0.8;
    applyShading(this.inner, p);
    this.inner.side = this.outer.side = THREE.FrontSide;
    // closed-form break-up (physics bodies take over their own pieces)
    const explode = f1(p, 'explode', 0);
    const dist = f1(p, 'distance', 2);
    const spin = f1(p, 'tumble', 180) * DEG;
    const gap = 1 - THREE.MathUtils.clamp(f1(p, 'gap', 0), 0, 0.9);
    for (const pc of this.pieces) {
      pc.mesh.position.copy(pc.centre).addScaledVector(pc.dir, explode * dist);
      pc.mesh.quaternion.setFromAxisAngle(pc.axis, explode * spin * pc.spin);
      pc.mesh.scale.setScalar(gap);
    }
  }

  private rebuild(key: string, leaves: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[], count: number, seed: number): void {
    for (const pc of this.pieces) this.object.remove(pc.mesh);
    this.pieces = [];
    if (!leaves.length) return;
    const { pieces, centre } = fracturedPieces(key, leaves, count, seed);
    pieces.forEach(({ geometry, centre: c }, k) => {
      const mesh = new THREE.Mesh(geometry, [this.outer, this.inner]);
      this.object.add(mesh);
      const dir = c.clone().sub(centre);
      if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
      this.pieces.push({ mesh, centre: c, dir: dir.normalize(), axis: new THREE.Vector3(hash01(k, 4, seed) - 0.5, hash01(k, 5, seed) - 0.5, hash01(k, 6, seed) - 0.5).normalize(), spin: 0.5 + hash01(k, 7, seed) });
    });
  }

  /** Every piece is a physics body of its own. */
  physicsParts(): THREE.Object3D[] {
    return this.pieces.map((p) => p.mesh);
  }

  dispose(): void {
    // the pieces' geometries belong to the shared cache
    this.outer.dispose();
    this.inner.dispose();
  }
}

// ---------- cloth ----------

/** Cloth: the simulation runs in world space, so the mesh itself is not moved (the transform places the pins). */
export class ClothRuntime extends SurfaceRuntime {
  /** the node's params at any scene time (keys and modulators; set by the engine) */
  paramsAt: ((t: number) => ParamValues) | null = null;
  /** outside forces (fields) at scene time t, or null */
  forceAt: ((t: number) => ((x: number, y: number, z: number, out: THREE.Vector3) => void) | null) | null = null;
  private sim: ClothSim | null = null;
  private stepNo = -1;
  private snaps = new Map<number, Float64Array>();
  private sig = '';

  /** Everything the motion depends on: a change restarts the simulation. */
  setSignature(sig: string): void {
    if (sig === this.sig) return;
    this.sig = sig;
    this.snaps.clear();
    this.stepNo = -1;
  }

  build(p: ParamValues, ctx: FrameCtx): void {
    const res = Math.max(4, Math.min(64, Math.round(f1(p, 'resolution', 24))));
    if (!this.sim || this.sim.res !== res) {
      this.sim = new ClothSim(res);
      this.snaps.clear();
      this.stepNo = -1;
      this.object.geometry.dispose();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(res * res * 3), 3));
      const uv: number[] = [], idx: number[] = [];
      for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) uv.push(i / (res - 1), 1 - j / (res - 1));
      for (let j = 0; j < res - 1; j++)
        for (let i = 0; i < res - 1; i++) {
          const k = j * res + i;
          idx.push(k, k + res, k + 1, k + 1, k + res, k + res + 1);
        }
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      this.object.geometry = g;
      this.object.frustumCulled = false;
    }
    const sim = this.sim;
    const at = (t: number) => clothSettings(this.paramsAt ? this.paramsAt(t) : p);
    const K = Math.max(0, Math.floor(ctx.local * CLOTH_HZ + 1e-6));
    if (this.stepNo < 0 || this.stepNo > K) {
      // restore the nearest snapshot at or before K (or start flat)
      let best = -1;
      for (const k of this.snaps.keys()) if (k <= K && k > best) best = k;
      if (best >= 0) {
        const snap = this.snaps.get(best)!;
        sim.x.set(snap.subarray(0, sim.n * 3));
        sim.v.set(snap.subarray(sim.n * 3));
        this.stepNo = best;
      } else {
        sim.reset(at(0));
        this.stepNo = 0;
      }
    }
    while (this.stepNo < K) {
      const t = this.stepNo / CLOTH_HZ;
      sim.step(1 / CLOTH_HZ, t, at(t + 1 / CLOTH_HZ), this.forceAt?.(t) ?? undefined);
      this.stepNo++;
      if (this.stepNo % 30 === 0 && !this.snaps.has(this.stepNo)) {
        if (this.snaps.size > 2000) this.snaps.clear();
        const snap = new Float64Array(sim.n * 6);
        snap.set(sim.x);
        snap.set(sim.v, sim.n * 3);
        this.snaps.set(this.stepNo, snap);
      }
    }
    const P = this.object.geometry.getAttribute('position') as THREE.BufferAttribute;
    (P.array as Float32Array).set(sim.x);
    P.needsUpdate = true;
    this.object.geometry.computeVertexNormals();
  }

  update(p: ParamValues, ctx: FrameCtx): void {
    super.update(p, ctx);
    // world-space points: the transform only places the pins
    this.object.position.set(0, 0, 0);
    this.object.quaternion.identity();
    this.object.scale.setScalar(1);
    this.object.updateMatrix();
  }
}

/** The cloth's settings from its params (pose = its transform). */
export function clothSettings(p: ParamValues): ClothSettings {
  const pos = v3(p, 'position', [0, 0, 0]), rot = v3(p, 'rotation', [0, 0, 0]), sc = v3(p, 'scale', [1, 1, 1]);
  const size = f1(p, 'size', 1);
  const pose = new THREE.Matrix4().compose(
    new THREE.Vector3().fromArray(pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG)),
    new THREE.Vector3(sc[0] * size, sc[1] * size, sc[2] * size),
  );
  const dims = v3(p, 'clothSize', [2, 2]);
  return {
    width: dims[0], height: dims[1], pin: Math.round(f1(p, 'pin', 0)),
    stiffness: f1(p, 'stiffness', 1), bend: f1(p, 'bend', 0.2), damping: f1(p, 'damping', 0.5),
    gravity: v3(p, 'gravity', [0, -9.8, 0]), wind: v3(p, 'wind', [0, 0, 0]), turbulence: f1(p, 'turbulence', 0),
    floorOn: f1(p, 'floor', 0) >= 0.5, floorY: f1(p, 'floorY', -1),
    sphere: v3(p, 'sphere', [0, 0, 0]), sphereRadius: f1(p, 'sphereRadius', 0),
    substeps: f1(p, 'substeps', 8), friction: f1(p, 'friction', 0.8), pose,
  };
}
