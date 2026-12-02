// Array node: copies of another 3D object laid out as a line, grid, circle, spiral, random scatter or sphere.
// Each copy is a group of lightweight meshes that share the source's geometries and materials, so the
// source's own animation (letters, deform shaders, render styles) shows in every copy. Copies are separate
// objects, so each one can be its own physics body.
import * as THREE from 'three';
import { ARRAY_MODE, MAX_ARRAY_COPIES } from '../graph/graph';
import type { ParamValues } from '../project';
import type { FrameCtx, ObjectRuntime } from './objects';

const DEG = Math.PI / 180;
const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

/** Deterministic random number in [0, 1) for copy i, channel k. */
export function hash01(i: number, k: number, seed = 0): number {
  let h = Math.imul(i + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(seed + 0x165667b1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export interface CopyPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: number;
}

const Z = new THREE.Vector3(0, 0, 1);

/** Where each copy sits (before random jitter, waves and per-copy steps): pure layout, exported for tests. */
export function arrayLayout(p: ParamValues): CopyPose[] {
  const mode = Math.round(f1(p, 'mode', 1));
  const centered = f1(p, 'center', 1) >= 0.5;
  const spacing = v3(p, 'spacing', [1.2, 1.2, 1.2]);
  const radius = f1(p, 'radius', 2);
  const faceOut = f1(p, 'faceOut', 1) >= 0.5;
  const out: CopyPose[] = [];
  const pose = (x: number, y: number, z: number, q = new THREE.Quaternion()) => out.push({ position: new THREE.Vector3(x, y, z), quaternion: q, scale: 1 });

  if (mode === ARRAY_MODE.grid) {
    const g = v3(p, 'grid', [4, 4, 1]).map((c) => Math.max(1, Math.round(c)));
    let [nx, ny, nz] = g;
    // keep within the copy budget, shrinking the biggest axis first
    while (nx * ny * nz > MAX_ARRAY_COPIES) {
      if (nx >= ny && nx >= nz) nx--;
      else if (ny >= nz) ny--;
      else nz--;
    }
    const c = (n: number) => (centered ? (n - 1) / 2 : 0);
    for (let iz = 0; iz < nz; iz++)
      for (let iy = 0; iy < ny; iy++)
        for (let ix = 0; ix < nx; ix++) pose((ix - c(nx)) * spacing[0], (iy - c(ny)) * spacing[1], (iz - c(nz)) * spacing[2]);
    return out;
  }

  const n = Math.max(1, Math.min(MAX_ARRAY_COPIES, Math.round(f1(p, 'count', 8))));
  if (mode === ARRAY_MODE.circle || mode === ARRAY_MODE.spiral) {
    const arc = f1(p, 'arc', 360) * DEG;
    const closed = mode === ARRAY_MODE.circle && Math.abs(Math.abs(arc) - Math.PI * 2) < 1e-3;
    const div = mode === ARRAY_MODE.spiral || closed ? n : Math.max(1, n - 1);
    const rise = mode === ARRAY_MODE.spiral ? f1(p, 'rise', 0.2) : 0;
    for (let i = 0; i < n; i++) {
      const a = (arc * i) / div;
      const x = Math.sin(a) * radius;
      const z = Math.cos(a) * radius;
      pose(x, rise * i, z, faceOut ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a) : undefined);
    }
  } else if (mode === ARRAY_MODE.scatter) {
    const seed = Math.round(f1(p, 'seed', 1));
    for (let i = 0; i < n; i++) pose((hash01(i, 11, seed) - 0.5) * spacing[0], (hash01(i, 12, seed) - 0.5) * spacing[1], (hash01(i, 13, seed) - 0.5) * spacing[2]);
  } else if (mode === ARRAY_MODE.sphere) {
    // Fibonacci sphere: evenly spread points
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = n === 1 ? 0 : 1 - (2 * i) / (n - 1);
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = golden * i;
      const dir = new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r);
      pose(dir.x * radius, dir.y * radius, dir.z * radius, faceOut ? new THREE.Quaternion().setFromUnitVectors(Z, dir) : undefined);
    }
  } else {
    // line
    const c = centered ? (n - 1) / 2 : 0;
    for (let i = 0; i < n; i++) pose((i - c) * spacing[0], (i - c) * spacing[1], (i - c) * spacing[2]);
  }
  return out;
}

interface Leaf {
  src: THREE.Mesh | THREE.LineSegments;
}

export class ArrayRuntime implements ObjectRuntime {
  object = new THREE.Group();
  deform?: undefined;
  /** MESH_SHAPES index of the source when it is a primitive mesh (lets physics use exact box / sphere colliders) */
  colliderShape: number | null = null;
  private source: THREE.Object3D | null = null;
  private leaves: Leaf[] = [];
  private copies: THREE.Group[] = [];
  private leafKey = '';
  private euler = new THREE.Euler();
  private q = new THREE.Quaternion();

  setSource(obj: THREE.Object3D | null, meshShape: number | null): void {
    this.source = obj;
    this.colliderShape = meshShape;
  }

  update(p: ParamValues, ctx: FrameCtx): void {
    // whole-array transform
    this.object.position.fromArray(v3(p, 'position', [0, 0, 0]));
    const r = v3(p, 'rotation', [0, 0, 0]);
    this.object.rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG);
    const s = v3(p, 'scale', [1, 1, 1]);
    const k = f1(p, 'size', 1);
    this.object.scale.set(s[0] * k, s[1] * k, s[2] * k);
    this.object.visible = f1(p, 'visible', 1) >= 0.5;

    const src = this.source;
    if (src) {
      // the source isn't in any scene: its matrixWorld is its pose relative to its own root, incl. its transform
      src.updateMatrixWorld(true);
      this.collectLeaves(src);
    } else if (this.leaves.length) {
      this.leaves = [];
      this.leafKey = '';
    }

    const layout = arrayLayout(p);
    this.ensureCopies(layout.length);

    const seed = Math.round(f1(p, 'seed', 1));
    const stepRot = v3(p, 'stepRotation', [0, 0, 0]);
    const stepScale = f1(p, 'stepScale', 1);
    const spin = v3(p, 'spin', [0, 0, 0]);
    const jPos = v3(p, 'jitterPos', [0, 0, 0]);
    const jRot = f1(p, 'jitterRot') * DEG;
    const jScale = f1(p, 'jitterScale');
    const reveal = f1(p, 'reveal', 1);
    const waveAmp = f1(p, 'waveAmp');
    const waveDir = v3(p, 'waveDir', [0, 1, 0]);
    const waveFreq = f1(p, 'waveFreq', 0.5);
    const waveSpeed = f1(p, 'waveSpeed', 3);
    const bounce = f1(p, 'beatBounce');
    const n = layout.length;

    for (let i = 0; i < n; i++) {
      const c = this.copies[i];
      const L = layout[i];
      // reveal: copies grow in one after another
      const kk = Math.min(1, Math.max(0, reveal * n - i));
      const grow = 1 - Math.pow(1 - kk, 3);
      c.visible = kk > 0;
      const wave = waveAmp * Math.sin(i * waveFreq * Math.PI * 2 - ctx.local * waveSpeed);
      const phase = (((ctx.beat - i / Math.max(1, n)) % 1) + 1) % 1;
      const hop = bounce * Math.pow(1 - phase, 3) * 0.5;
      c.position.set(
        L.position.x + (hash01(i, 1, seed) - 0.5) * 2 * jPos[0] + waveDir[0] * wave,
        L.position.y + (hash01(i, 2, seed) - 0.5) * 2 * jPos[1] + waveDir[1] * wave + hop,
        L.position.z + (hash01(i, 3, seed) - 0.5) * 2 * jPos[2] + waveDir[2] * wave,
      );
      this.euler.set(
        (stepRot[0] * i + spin[0] * ctx.local) * DEG + (hash01(i, 4, seed) - 0.5) * 2 * jRot,
        (stepRot[1] * i + spin[1] * ctx.local) * DEG + (hash01(i, 5, seed) - 0.5) * 2 * jRot,
        (stepRot[2] * i + spin[2] * ctx.local) * DEG + (hash01(i, 6, seed) - 0.5) * 2 * jRot,
      );
      c.quaternion.copy(L.quaternion).multiply(this.q.setFromEuler(this.euler));
      const sc = Math.pow(stepScale, i) * (1 + (hash01(i, 7, seed) - 0.5) * 2 * jScale) * grow;
      c.scale.setScalar(Math.max(1e-4, sc));
      this.syncCopy(c);
    }
  }

  /** Copies are physics bodies of their own. */
  physicsParts(): THREE.Object3D[] {
    return this.copies.filter((c) => c.visible);
  }

  private collectLeaves(src: THREE.Object3D): void {
    const leaves: Leaf[] = [];
    src.traverse((o) => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.LineSegments).isLineSegments) leaves.push({ src: o as THREE.Mesh });
    });
    const key = leaves.map((l) => l.src.id).join(',');
    if (key === this.leafKey) return;
    this.leafKey = key;
    this.leaves = leaves;
    for (const c of this.copies) this.rebuildCopy(c);
  }

  private ensureCopies(n: number): void {
    while (this.copies.length < n) {
      const c = new THREE.Group();
      this.rebuildCopy(c);
      this.copies.push(c);
      this.object.add(c);
    }
    while (this.copies.length > n) this.object.remove(this.copies.pop()!);
  }

  private rebuildCopy(c: THREE.Group): void {
    c.clear();
    for (const { src } of this.leaves) {
      const m = (src as THREE.LineSegments).isLineSegments ? new THREE.LineSegments(src.geometry, src.material) : new THREE.Mesh(src.geometry, src.material);
      m.matrixAutoUpdate = false;
      c.add(m);
    }
  }

  /** Mirror the source's current state (geometry, material, pose, visibility) into a copy. */
  private syncCopy(c: THREE.Group): void {
    const kids = c.children as (THREE.Mesh | THREE.LineSegments)[];
    for (let j = 0; j < this.leaves.length; j++) {
      const src = this.leaves[j].src;
      const m = kids[j];
      if (!m) continue;
      m.geometry = src.geometry;
      m.material = src.material;
      m.matrix.copy(src.matrixWorld);
      m.renderOrder = src.renderOrder;
      m.frustumCulled = src.frustumCulled;
      let vis = true;
      for (let o: THREE.Object3D | null = src; o; o = o.parent) if (!o.visible) (vis = false);
      m.visible = vis;
      m.matrixWorldNeedsUpdate = true;
    }
  }

  dispose(): void {
    // geometries and materials belong to the source
    this.object.clear();
    this.copies = [];
  }
}
