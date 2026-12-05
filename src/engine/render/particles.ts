// Particles node: a deterministic particle emitter.
//
// Scrubbing, seeking and frame-by-frame export must show the same particles for a given time, so nothing is
// integrated frame to frame. Emission runs in fixed steps (SPAWN_HZ) of scene time from 0 and records every
// particle's birth: time, position and starting velocity, evaluated from the keyframed params at that moment.
// The records only depend on the params, so seeking back just drops the records after the new time.
// Each frame, every living particle's position is computed in closed form from its record and its age
// (ballistic flight with gravity and drag, plus smooth turbulence).
// Fields that push or attract make the flight depend on where a particle has been, so then each particle is
// stepped on a fixed grid of scene time (SPAWN_HZ) from its birth. The state is cached per particle and carried
// forward from frame to frame; after a jump back it is recomputed from the birth, so the result is the same.
// Bouncing on the floor and hitting objects (render/particleColliders.ts) use the same stepped flight. Colliders
// are taken as they are posed in the frame being drawn, so particles hitting moving objects can differ slightly
// after a jump back (playback and export always step forward and agree).
import * as THREE from 'three';
import { EMIT_SHAPE } from '../graph/graph';
import { paramPath, type GraphNode, type ParamValues, type Project } from '../project';
import { hash01 } from './array';
import type { FrameCtx, ObjectRuntime } from './objects';
import { fieldEffect, fieldForce, newEffect, type Field } from '../fields';
import { Flock, type FlockSettings } from './flock';
import { collideStep, newHit, type ParticleColliders } from './particleColliders';
import { isSurfaceMesh } from './outline';

export const SPAWN_HZ = 60;
const DT = 1 / SPAWN_HZ;
const DEG = Math.PI / 180;
/** floats per birth record: t0, position xyz, velocity xyz, id */
const REC = 8;
/** keep at most this many records; older (dead) ones are dropped */
const MAX_RECORDS = 400_000;

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

/** What emission needs to know about any moment of scene time. */
export interface EmitHost {
  /** the node's params at scene time t (keyframes + modulators) */
  paramsAt(t: number): ParamValues;
  /** beat number at scene time t (fractional) */
  beatAt(t: number): number;
  /** seconds since the last detected hit at scene time t (Infinity = none) */
  hitAgeAt(t: number): number;
}

/** Params that decide where and when particles are born (the rest only change how they look and move). */
const EMIT_PARAMS = ['position', 'rotation', 'emitShape', 'emitSize', 'rate', 'burstBeat', 'burstHit', 'speed', 'speedRandom', 'spread', 'seed', 'life', 'lifeRandom'];

/** Everything that changes the births; when it changes, emission restarts. */
export function emitSignature(project: Project, sceneId: string, node: GraphNode, extra: unknown): string {
  const parts: unknown[] = [];
  for (const name of EMIT_PARAMS) {
    const v = node.params[name];
    if (!v) continue;
    parts.push(name, v, v.map((_, c) => {
      const path = paramPath(sceneId, node.id, name, c);
      return [project.automation[path] ?? null, project.modulators?.[path] ?? null];
    }));
  }
  return JSON.stringify([parts, project.bpm, project.beatOffset, extra]);
}

/** Birth records of one emitter, grown step by step and cut back when time goes backwards. */
export class Emission {
  /** birth records, sorted by time */
  data = new Float32Array(REC * 1024);
  count = 0;
  /** first step not yet emitted */
  private step = 0;
  /** births before this time were dropped to save memory (seeking before it restarts from 0) */
  private droppedBefore = -Infinity;
  private acc = 0;
  private nextId = 0;
  /** emission state at the end of each step, to resume exactly after cutting back */
  private stepState: { step: number; acc: number; nextId: number; count: number }[] = [];
  signature = '';

  reset(): void {
    this.count = 0;
    this.step = 0;
    this.acc = 0;
    this.nextId = 0;
    this.droppedBefore = -Infinity;
    this.stepState = [];
  }

  /** Bring the records up to scene time t. */
  advance(t: number, host: EmitHost, maxLife: number): void {
    const target = Math.max(0, Math.floor(t * SPAWN_HZ + 1e-6) + 1); // steps whose start time is <= t
    if (target < this.step) this.rewind(target, t, maxLife);
    while (this.step < target) {
      this.emitStep(host);
      // remember the state every second so a rewind can resume from there
      if (this.step % SPAWN_HZ === 0) this.stepState.push({ step: this.step, acc: this.acc, nextId: this.nextId, count: this.count });
    }
    // drop long-dead births when the store gets big
    if (this.count > MAX_RECORDS) this.dropBefore(t - maxLife - 1);
  }

  private rewind(target: number, t: number, maxLife: number): void {
    // births are only a function of time, so cutting back to an earlier step is exact
    let st = this.stepState.length ? this.stepState[this.stepState.length - 1] : null;
    while (st && st.step > target) {
      this.stepState.pop();
      st = this.stepState.length ? this.stepState[this.stepState.length - 1] : null;
    }
    const needFrom = t - maxLife;
    if (!st || needFrom < this.droppedBefore) {
      this.reset();
      return;
    }
    this.step = st.step;
    this.acc = st.acc;
    this.nextId = st.nextId;
    this.count = Math.min(this.count, st.count);
  }

  private dropBefore(t: number): void {
    let k = 0;
    while (k < this.count && this.data[k * REC] < t) k++;
    if (!k) return;
    this.data.copyWithin(0, k * REC, this.count * REC);
    this.count -= k;
    // resume points from before the cut no longer match the stored records
    this.stepState = this.stepState.filter((s) => s.step * DT >= t);
    for (const s of this.stepState) s.count -= k;
    this.droppedBefore = t;
  }

  private push(t0: number, p: THREE.Vector3, v: THREE.Vector3): void {
    if ((this.count + 1) * REC > this.data.length) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    const o = this.count * REC;
    const d = this.data;
    d[o] = t0;
    d[o + 1] = p.x;
    d[o + 2] = p.y;
    d[o + 3] = p.z;
    d[o + 4] = v.x;
    d[o + 5] = v.y;
    d[o + 6] = v.z;
    d[o + 7] = this.nextId++;
    this.count++;
  }

  private emitStep(host: EmitHost): void {
    const t = this.step * DT;
    const p = host.paramsAt(t);
    this.step++;
    let n = 0;
    this.acc += Math.max(0, f1(p, 'rate', 60)) * DT;
    const continuous = Math.floor(this.acc);
    this.acc -= continuous;
    n += continuous;
    // bursts: a beat or a hit that falls inside this step
    const bb = f1(p, 'burstBeat');
    let burst = 0;
    if (bb > 0 && Math.floor(host.beatAt(t + DT)) > Math.floor(host.beatAt(t))) burst += Math.round(bb);
    const bh = f1(p, 'burstHit');
    if (bh > 0) {
      const age = host.hitAgeAt(t + DT);
      if (age >= 0 && age < DT) burst += Math.round(bh);
    }
    if (!n && !burst) return;

    const seed = Math.round(f1(p, 'seed', 1));
    const pos = v3(p, 'position', [0, 0, 0]);
    const rot = v3(p, 'rotation', [0, 0, 0]);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG));
    const shape = Math.round(f1(p, 'emitShape', 0));
    const size = v3(p, 'emitSize', [0.5, 0.5, 0.5]);
    const speed = f1(p, 'speed', 3);
    const speedRnd = f1(p, 'speedRandom', 0.3);
    const spread = Math.min(180, Math.max(0, f1(p, 'spread', 25))) * DEG;
    const at = new THREE.Vector3();
    const vel = new THREE.Vector3();
    const total = n + burst;
    for (let j = 0; j < total; j++) {
      const id = this.nextId;
      const r = (k: number) => hash01(id, k, seed);
      // continuous births are spread across the step; bursts all happen at its end (the beat / hit)
      const t0 = j < n ? t + (DT * (j + 0.5)) / n : t + DT;
      shapePoint(shape, size, r, at);
      at.applyQuaternion(q).add(new THREE.Vector3(pos[0], pos[1], pos[2]));
      // direction: inside a cone of half-angle `spread` around +Y (uniform over the cap)
      const cosA = 1 - r(20) * (1 - Math.cos(spread));
      const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
      const phi = r(21) * Math.PI * 2;
      vel.set(sinA * Math.cos(phi), cosA, sinA * Math.sin(phi)).applyQuaternion(q);
      vel.multiplyScalar(speed * (1 + (r(22) - 0.5) * 2 * speedRnd));
      this.push(t0, at, vel);
    }
  }
}

/** A random point of an emitter shape (in the emitter's own frame). */
function shapePoint(shape: number, size: number[], r: (k: number) => number, out: THREE.Vector3): void {
  if (shape === EMIT_SHAPE.sphere) {
    const u = r(30) * 2 - 1;
    const phi = r(31) * Math.PI * 2;
    const rad = size[0] * Math.cbrt(r(32));
    const s = Math.sqrt(1 - u * u);
    out.set(s * Math.cos(phi) * rad, u * rad, s * Math.sin(phi) * rad);
  } else if (shape === EMIT_SHAPE.box) {
    out.set((r(30) - 0.5) * size[0], (r(31) - 0.5) * size[1], (r(32) - 0.5) * size[2]);
  } else if (shape === EMIT_SHAPE.disc || shape === EMIT_SHAPE.ring) {
    const a = r(30) * Math.PI * 2;
    const rad = shape === EMIT_SHAPE.ring ? size[0] : size[0] * Math.sqrt(r(31));
    out.set(Math.cos(a) * rad, 0, Math.sin(a) * rad);
  } else if (shape === EMIT_SHAPE.line) {
    out.set((r(30) - 0.5) * size[0], 0, 0);
  } else out.set(0, 0, 0);
}

/** Smooth wander: a sum of sines with per-particle phases, 0 at age 0. */
function wander(id: number, seed: number, x: number, axis: number): number {
  const p1 = hash01(id, 40 + axis, seed) * 6.283;
  const p2 = hash01(id, 43 + axis, seed) * 6.283;
  return Math.sin(x * 1.7 + p1) * 0.6 + Math.sin(x * 3.13 + p2) * 0.4 - (Math.sin(p1) * 0.6 + Math.sin(p2) * 0.4);
}

const BUILTIN: (() => THREE.BufferGeometry)[] = [
  () => new THREE.IcosahedronGeometry(0.5, 1),
  () => new THREE.BoxGeometry(1, 1, 1),
  () => new THREE.TetrahedronGeometry(0.6),
  () => new THREE.OctahedronGeometry(0.5),
];

export class ParticleRuntime implements ObjectRuntime {
  object = new THREE.Group();
  deform?: undefined;
  readonly emission = new Emission();
  private mesh: THREE.InstancedMesh | null = null;
  private capacity = 0;
  private builtin: THREE.BufferGeometry[] = [];
  private glowMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  private litMat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.1 });
  private source: THREE.Object3D | null = null;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private axis = new THREE.Vector3();
  /** fields wired into the emitter at this frame, and at any scene time (for stepped flight) */
  fields: Field[] = [];
  fieldsAt: ((t: number) => Field[]) | null = null;
  private eff = newEffect();
  private force = new THREE.Vector3();
  private euler = new THREE.Euler();
  private qf = new THREE.Quaternion();
  /** stepped flight: per particle id [grid step, px, py, pz, vx, vy, vz] */
  private flights = new Map<number, Float64Array>();
  private flightSig = '';
  private stepFields = new Map<number, Field[]>();
  /** Flock mode: the boids, stepped together */
  private flock = new Flock();
  private host: EmitHost | null = null;
  /** objects particles bounce off (null = none), set by the engine each frame */
  colliders: ParticleColliders | null = null;
  private collHash = -1;
  private collT = Number.NaN;
  private hit = newHit();
  private bounce = 0;
  private friction = 0;
  /** what a particle's collision radius depends on (set in update): shape radius at size 1, sizes, life, seed */
  private rad = { geo: 0.5, s0: 0.08, s1: 0, sRnd: 0.3, life: 2, lifeRnd: 0.3, seed: 1 };

  /** Collision radius of particle `id` (born at t0) at scene time `time`: its drawn size times its shape's radius. */
  private radiusAt(id: number, t0: number, time: number): number {
    const R = this.rad;
    const L = R.life * (1 + (hash01(id, 50, R.seed) - 0.5) * 2 * R.lifeRnd);
    const u = Math.min(1, Math.max(0, (time - t0) / Math.max(1e-3, L)));
    return Math.max(0, (R.s0 + (R.s1 - R.s0) * u) * (1 + (hash01(id, 51, R.seed) - 0.5) * 2 * R.sRnd)) * R.geo;
  }

  /** The colliders for this frame. A change while scene time stands still (an edit, not motion) recomputes the flights. */
  setColliders(set: ParticleColliders | null, t: number): void {
    this.colliders = set && set.size ? set : null;
    const h = this.colliders ? this.colliders.hash : 0;
    if (h !== this.collHash && t === this.collT) this.flights.clear();
    this.collHash = h;
    this.collT = t;
  }

  /** Anything that changes the stepped flight (field / motion params): when it changes, flights are recomputed. */
  setFlightSignature(sig: string): void {
    if (sig === this.flightSig) return;
    this.flightSig = sig;
    this.flights.clear();
    this.stepFields.clear();
    this.flock.setSignature(sig);
  }

  /** The flock's settings at scene time t. */
  private flockSettings(t: number, now: ParamValues): FlockSettings {
    const p = this.host ? this.host.paramsAt(t) : now;
    const fields = this.fieldsAtStep(Math.floor(t * SPAWN_HZ + 1e-6)).filter((f) => f.forces);
    const seed = Math.round(f1(p, 'seed', 1));
    const life = f1(p, 'life', 2), lifeRnd = f1(p, 'lifeRandom', 0.3);
    const top = f1(p, 'flockSpeed', 3);
    return {
      separation: f1(p, 'separation', 1),
      alignment: f1(p, 'alignment', 1),
      cohesion: f1(p, 'cohesion', 0.5),
      radius: f1(p, 'flockRadius', 0.8),
      minSpeed: top * 0.3,
      maxSpeed: top,
      home: f1(p, 'home', 1),
      homePos: v3(p, 'position', [0, 0.5, 0]),
      range: f1(p, 'range', 4),
      drag: Math.max(0, f1(p, 'drag', 0.3)) * 0.2,
      floorOn: f1(p, 'floor') >= 0.5,
      floorY: f1(p, 'floorHeight'),
      lifeOf: (id) => life * (1 + (hash01(id, 50, seed) - 0.5) * 2 * lifeRnd),
      force: fields.length ? (x, y, z, out) => void fieldForce(fields, x, y, z, out) : null,
    };
  }

  private fieldsAtStep(k: number): Field[] {
    let f = this.stepFields.get(k);
    if (!f) {
      if (this.stepFields.size > 4000) this.stepFields.clear();
      f = this.fieldsAt ? this.fieldsAt(k * DT) : this.fields;
      this.stepFields.set(k, f);
    }
    return f;
  }

  /** One semi-implicit Euler step of h seconds starting at scene time `time`. */
  private stepFlight(st: Float64Array, h: number, time: number, g: number[], drag: number, floorOn: boolean, floorY: number, pr: number): void {
    const F = fieldForce(this.fieldsAtStep(Math.floor(time * SPAWN_HZ + 1e-6)), st[1], st[2], st[3], this.force);
    const ax = st[1], ay = st[2], az = st[3];
    st[4] += (g[0] - drag * st[4] + F.x) * h;
    st[5] += (g[1] - drag * st[5] + F.y) * h;
    st[6] += (g[2] - drag * st[6] + F.z) * h;
    st[1] += st[4] * h;
    st[2] += st[5] * h;
    st[3] += st[6] * h;
    if (this.colliders) collideStep(this.colliders, st, ax, ay, az, this.bounce, this.friction, this.hit, pr);
    if (floorOn && st[2] < floorY + pr) {
      st[2] = floorY + pr;
      st[5] = st[5] < 0 ? -st[5] * this.bounce : st[5];
      // bouncing: friction only on the hit; resting (bounce 0): slides to a stop as before
      const k = this.bounce > 0 && st[5] > 0.05 ? 1 - Math.min(1, this.friction) : Math.max(0, 1 - 8 * h);
      st[4] *= k;
      st[6] *= k;
    }
  }

  /** Position and velocity of a particle at scene time t, stepped through the force fields. */
  private fly(id: number, o: number, t: number, g: number[], drag: number, floorOn: boolean, floorY: number, pos: THREE.Vector3, vel: THREE.Vector3): void {
    const d = this.emission.data;
    const t0 = d[o];
    const K = Math.floor(t * SPAWN_HZ + 1e-6);
    const k0 = Math.ceil(t0 * SPAWN_HZ - 1e-6);
    if (k0 > K) {
      // born after the last grid point: straight out of the emitter until the next one
      const a = t - t0;
      pos.set(d[o + 1] + d[o + 4] * a, d[o + 2] + d[o + 5] * a, d[o + 3] + d[o + 6] * a);
      vel.set(d[o + 4], d[o + 5], d[o + 6]);
      return;
    }
    let st = this.flights.get(id);
    if (!st || st[0] > K) {
      st ??= new Float64Array(7);
      st.set([k0, d[o + 1], d[o + 2], d[o + 3], d[o + 4], d[o + 5], d[o + 6]]);
      this.stepFlight(st, k0 * DT - t0, t0, g, drag, floorOn, floorY, this.radiusAt(id, t0, t0));
      this.flights.set(id, st);
    }
    while (st[0] < K) {
      this.stepFlight(st, DT, st[0] * DT, g, drag, floorOn, floorY, this.radiusAt(id, t0, st[0] * DT));
      st[0]++;
    }
    const rem = t - st[0] * DT;
    pos.set(st[1] + st[4] * rem, st[2] + st[5] * rem, st[3] + st[6] * rem);
    vel.set(st[4], st[5], st[6]);
  }

  setSource(obj: THREE.Object3D | null): void {
    this.source = obj;
  }

  /** Bring the births up to scene time `local` (call before update). */
  simulate(local: number, host: EmitHost, signature: string, p: ParamValues): void {
    this.host = host;
    if (signature !== this.emission.signature) {
      this.emission.signature = signature;
      this.emission.reset();
    }
    this.emission.advance(local, host, maxLifeOf(p));
  }

  update(p: ParamValues, ctx: FrameCtx): void {
    const cap = Math.max(1, Math.round(f1(p, 'maxCount', 3000)));
    // the particle's shape: the first mesh of a wired object, or a built-in one
    let geo: THREE.BufferGeometry | null = null;
    let mat: THREE.Material | THREE.Material[] | null = null;
    this.source?.traverse((o) => {
      if (!geo && isSurfaceMesh(o)) {
        geo = (o as THREE.Mesh).geometry;
        mat = (o as THREE.Mesh).material;
      }
    });
    const lit = f1(p, 'lit') >= 0.5;
    if (!geo) {
      const k = Math.max(0, Math.min(BUILTIN.length - 1, Math.round(f1(p, 'particle', 0))));
      geo = this.builtin[k] ??= BUILTIN[k]();
      mat = lit ? this.litMat : this.glowMat;
      const g = f1(p, 'glow', 2);
      if (lit) this.litMat.color.setRGB(1, 1, 1), this.litMat.emissive.setRGB(0, 0, 0);
      else this.glowMat.color.setRGB(g, g, g);
    }
    if (!this.mesh || this.capacity !== cap) {
      if (this.mesh) (this.object.remove(this.mesh), this.mesh.dispose());
      this.mesh = new THREE.InstancedMesh(geo, mat!, cap);
      this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      this.mesh.frustumCulled = false;
      this.capacity = cap;
      this.object.add(this.mesh);
    }
    const mesh = this.mesh;
    mesh.geometry = geo;
    {
      // collision radius at size 1: half the shape's smallest extent (a ball's radius, a cube's half side)
      const gb = geo as THREE.BufferGeometry;
      if (!gb.boundingBox) gb.computeBoundingBox();
      const e = gb.boundingBox!.getSize(this.s);
      const R = this.rad;
      R.geo = Math.min(e.x, e.y, e.z) / 2;
      R.s0 = f1(p, 'sizeStart', 0.08);
      R.s1 = f1(p, 'sizeEnd', 0);
      R.sRnd = f1(p, 'sizeRandom', 0.3);
      R.life = f1(p, 'life', 2);
      R.lifeRnd = f1(p, 'lifeRandom', 0.3);
      R.seed = Math.round(f1(p, 'seed', 1));
    }
    mesh.material = mat!;
    this.object.visible = f1(p, 'visible', 1) >= 0.5;

    const t = ctx.local;
    const e = this.emission;
    const d = e.data;
    const maxLife = maxLifeOf(p);
    const seed = Math.round(f1(p, 'seed', 1));
    const life = f1(p, 'life', 2);
    const lifeRnd = f1(p, 'lifeRandom', 0.3);
    const g = v3(p, 'gravity', [0, -2, 0]);
    const drag = Math.max(0, f1(p, 'drag', 0.3));
    const turb = f1(p, 'turbulence');
    const turbF = f1(p, 'turbFreq', 1);
    const floorOn = f1(p, 'floor') >= 0.5;
    const floorY = f1(p, 'floorHeight');
    const s0 = f1(p, 'sizeStart', 0.08);
    const s1 = f1(p, 'sizeEnd', 0);
    const sRnd = f1(p, 'sizeRandom', 0.3);
    const stretch = f1(p, 'stretch');
    const spin = f1(p, 'spinRate', 180) * DEG;
    const c0 = v3(p, 'colorStart', [1, 1, 1]);
    const c1 = v3(p, 'colorEnd', [1, 1, 1]);
    const cRnd = f1(p, 'colorRandom', 0.2);
    const Y = new THREE.Vector3(0, 1, 0);

    const flocking = f1(p, 'flock') >= 0.5;
    const K = Math.max(0, Math.floor(t * SPAWN_HZ + 1e-6));
    if (flocking) this.flock.advance(K, e, (time) => this.flockSettings(time, p));
    else if (this.flock.n || this.flock.step) this.flock.reset();
    this.bounce = Math.max(0, f1(p, 'bounce', 0));
    this.friction = Math.max(0, f1(p, 'friction', 0.2));
    const stepped = !flocking && (this.fields.some((f) => f.forces) || !!this.colliders || (floorOn && this.bounce > 0));
    if (!stepped && this.flights.size) this.flights.clear();
    const seen = stepped ? new Set<number>() : null;
    const withFields = this.fields.length > 0;
    // newest first, until they are all older than the longest life (or the cap is reached)
    let drawn = 0;
    for (let i = e.count - 1; i >= 0 && drawn < cap; i--) {
      const o = i * REC;
      const t0 = d[o];
      const age = t - t0;
      if (age < 0) continue;
      if (age > maxLife) break;
      const id = d[o + 7];
      const r = (k: number) => hash01(id, k, seed);
      const L = life * (1 + (r(50) - 0.5) * 2 * lifeRnd);
      if (age > L) continue;
      const u = age / Math.max(1e-3, L);
      // ballistic flight with linear drag: v' = g - k v
      let px: number, py: number, pz: number;
      if (flocking) {
        const fi = this.flock.indexOf(id);
        if (fi >= 0) {
          const rem = t - K / SPAWN_HZ;
          const fp = this.flock.pos, fv = this.flock.vel;
          px = fp[fi * 3] + fv[fi * 3] * rem;
          py = fp[fi * 3 + 1] + fv[fi * 3 + 1] * rem;
          pz = fp[fi * 3 + 2] + fv[fi * 3 + 2] * rem;
          this.vel.set(fv[fi * 3], fv[fi * 3 + 1], fv[fi * 3 + 2]);
        } else if (t0 >= K / SPAWN_HZ - 1e-9) {
          // born since the last step: straight out of the emitter
          px = d[o + 1] + d[o + 4] * age;
          py = d[o + 2] + d[o + 5] * age;
          pz = d[o + 3] + d[o + 6] * age;
          this.vel.set(d[o + 4], d[o + 5], d[o + 6]);
        } else continue;
      } else if (stepped) {
        seen!.add(id);
        this.fly(id, o, t, g, drag, floorOn, floorY, this.v, this.vel);
        px = this.v.x;
        py = this.v.y;
        pz = this.v.z;
      } else if (drag > 1e-4) {
        const ex = Math.exp(-drag * age);
        const a1 = (1 - ex) / drag;
        const a2 = (age - a1) / drag;
        px = d[o + 1] + d[o + 4] * a1 + g[0] * a2;
        py = d[o + 2] + d[o + 5] * a1 + g[1] * a2;
        pz = d[o + 3] + d[o + 6] * a1 + g[2] * a2;
        this.vel.set(d[o + 4] * ex + g[0] * a1, d[o + 5] * ex + g[1] * a1, d[o + 6] * ex + g[2] * a1);
      } else {
        px = d[o + 1] + d[o + 4] * age + 0.5 * g[0] * age * age;
        py = d[o + 2] + d[o + 5] * age + 0.5 * g[1] * age * age;
        pz = d[o + 3] + d[o + 6] * age + 0.5 * g[2] * age * age;
        this.vel.set(d[o + 4] + g[0] * age, d[o + 5] + g[1] * age, d[o + 6] + g[2] * age);
      }
      if (turb > 0) {
        const x = age * turbF;
        px += turb * wander(id, seed, x, 0);
        py += turb * wander(id, seed, x, 1);
        pz += turb * wander(id, seed, x, 2);
      }
      let size = Math.max(0, (s0 + (s1 - s0) * u) * (1 + (r(51) - 0.5) * 2 * sRnd));
      let landed = false;
      const skin = size * this.rad.geo;
      if (floorOn && py < floorY + skin) {
        py = floorY + skin;
        landed = true;
      }
      const k = 1 + (r(57) - 0.5) * 2 * cRnd;
      this.c.setRGB((c0[0] + (c1[0] - c0[0]) * u) * k, (c0[1] + (c1[1] - c0[1]) * u) * k, (c0[2] + (c1[2] - c0[2]) * u) * k);
      let fx: typeof this.eff | null = null;
      if (withFields) {
        fx = fieldEffect(this.fields, px, py, pz, this.eff, this.c);
        px += fx.offset.x;
        py += fx.offset.y;
        pz += fx.offset.z;
        size *= fx.scale;
        if (fx.tinted) this.c.multiply(fx.tint);
      }
      this.v.set(px, py, pz);
      const speedNow = landed ? 0 : this.vel.length();
      if (stretch > 0 && speedNow > 1e-4) {
        // streak: the particle's +Y points along its travel and is stretched by its speed
        this.q.setFromUnitVectors(Y, this.vel.multiplyScalar(1 / speedNow));
        this.s.set(size, size * (1 + stretch * speedNow), size);
      } else {
        this.axis.set(r(52) - 0.5, r(53) - 0.5, r(54) - 0.5).normalize();
        this.q.setFromAxisAngle(this.axis, r(55) * 6.283 + (r(56) - 0.5) * 2 * spin * (landed ? 0 : age));
        this.s.setScalar(size);
      }
      if (fx && (fx.rotate.x || fx.rotate.y || fx.rotate.z)) this.q.multiply(this.qf.setFromEuler(this.euler.set(fx.rotate.x * DEG, fx.rotate.y * DEG, fx.rotate.z * DEG)));
      this.m.compose(this.v, this.q, this.s);
      mesh.setMatrixAt(drawn, this.m);
      mesh.setColorAt(drawn, this.c);
      drawn++;
    }
    if (seen && this.flights.size > seen.size * 1.5 + 256) for (const id of this.flights.keys()) if (!seen.has(id)) this.flights.delete(id);
    mesh.count = drawn;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh?.dispose();
    for (const g of this.builtin) g?.dispose();
    this.glowMat.dispose();
    this.litMat.dispose();
  }
}

export function maxLifeOf(p: ParamValues): number {
  return f1(p, 'life', 2) * (1 + f1(p, 'lifeRandom', 0.3));
}
