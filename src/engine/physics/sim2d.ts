// Rigid-body simulation for one Physics 2D node, built on the 2D build of Rapier.
//
// Like the 3D simulation (sim.ts) it must give the same picture for a given time however we got there: fixed
// steps (PHYSICS2D_HZ) of scene time from the node's "start at", keyframes / modulators evaluated at each step's
// own time, and snapshots of the world to seek back to. Each step's body poses are also kept for a while, so
// looking back a little (a Follow chain or a Duplicator time offset over simulated shapes) costs nothing.
//
// Bodies are the shapes wired into the node's "shapes" input as they are at the start time: each becomes a body
// with a collider made from its outline (circle, box, convex hull). Shapes wired into "colliders" are fixed
// obstacles with their outlines as colliders, moving along with their own animation when they have one.
// Rapier works in metres: PX reference pixels are one metre.
import type * as R from '@dimforge/rapier2d-compat';
import * as THREE from 'three';
import { fieldForce, type Field } from '../fields';
import type { ParamValues } from '../project';
import { smoothThrough } from '../shape2d/chains';
import { apply, hash01, pathsKey, rotationOf } from '../shape2d/geom';
import { JOINT, type Affine, type Shape2 } from '../shape2d/types';
import type { Rapier2D } from './rapier2d';
import { Snapshots } from './snapshots';

export const PHYSICS2D_HZ = 120;
const DT = 1 / PHYSICS2D_HZ;
/** reference pixels per metre */
export const PX = 100;
const DEG = Math.PI / 180;
const WALL = 200; // wall thickness, px
/** body poses kept for looking back (bytes) */
const POSE_BUDGET = 48 * 1024 * 1024;

export const BODY2D = { dynamic: 1, static: 2 } as const;
export const BODY_KINDS_2D = ['Dynamic (falls, bounces)', 'Static (fixed in place)'];
export const COLLIDERS_2D = ['Auto', 'Circle', 'Box', 'Convex hull'];
export const BEAT_KICK_EVERY = ['Beat', '2 beats', 'Bar', 'Half beat'];

const num = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vec = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

export interface Sim2DHost {
  /** the Physics 2D node's params at scene time t */
  paramsAt(t: number): ParamValues;
  /** the shapes wired into "shapes" at scene time t */
  bodiesAt(t: number): Shape2[];
  /** the shapes wired into "colliders" at scene time t */
  obstaclesAt(t: number): Shape2[];
  /** fields wired into the node at scene time t (their push / attract move the bodies) */
  fieldsAt?(t: number): Field[];
  /** song beats at scene time t */
  beatAt(t: number): number;
  beatsPerBar: number;
}

export interface Sim2DFlags {
  /** the node's own params have keys or modulators (re-read at every step) */
  animated: boolean;
  /** the obstacles have animation of their own (they are re-evaluated at every step and move the bodies) */
  obstaclesMove: boolean;
}

interface Body {
  handle: number;
  /** position in the "shapes" list */
  index: number;
  /** the shape's scale / shear (its transform without position and rotation): kept as the body moves */
  S: [number, number, number, number];
  dynamic: boolean;
  id: string;
  /** multiplies the beat kick (a Body 2D node's setting) */
  kick: number;
}
interface Obstacle {
  handle: number;
  index: number;
}

/** Live outlines: colliders are remade from the shapes' current outlines every this many steps (30 a second). */
const OUTLINE_STEPS = 4;

/** A cheap fingerprint of a shape's outline and size (whether its collider needs remaking). */
function outlineKey(s: Shape2 | undefined): number {
  if (!s) return NaN;
  const { S } = decompose(s.xf);
  let h = S[0] * 3.1 + S[1] * 5.3 + S[2] * 7.7 + S[3] * 11.9 + s.paths.length * 13;
  for (const p of s.paths) {
    h = h * 1.0001 + p.pts.length + (p.closed ? 0.5 : 0);
    for (let i = 0; i < p.pts.length; i++) h += p.pts[i] * ((i % 13) + 1) * 0.618;
  }
  return h;
}

/** A shape transform split into position, rotation and the rest (scale / shear, in the rotated frame). */
export function decompose(xf: Affine): { x: number; y: number; angle: number; S: [number, number, number, number] } {
  const angle = rotationOf(xf);
  const c = Math.cos(angle), s = Math.sin(angle);
  const [a, b, cc, d] = xf;
  return { x: xf[4], y: xf[5], angle, S: [c * a + s * b, -s * a + c * b, c * cc + s * d, -s * cc + c * d] };
}

/** The transform of a body at (x, y) turned by angle, keeping its shape's scale / shear. */
export function poseXf(x: number, y: number, angle: number, S: [number, number, number, number]): Affine {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * S[0] - s * S[1], s * S[0] + c * S[1], c * S[2] - s * S[3], s * S[2] + c * S[3], x, y];
}

const scaled = (S: [number, number, number, number], x: number, y: number): [number, number] => [(S[0] * x + S[2] * y) / PX, (S[1] * x + S[3] * y) / PX];

/** Collider shapes for a body (metres, in the body's frame). Static ones follow the outline exactly. */
export function colliderDescs(RAP: Rapier2D, s: Shape2, S: [number, number, number, number], dynamic: boolean, mode: number): R.ColliderDesc[] {
  const paths = s.paths.map((p) => {
    const pts: number[] = [];
    for (let i = 0; i < p.pts.length; i += 2) {
      const q = scaled(S, p.pts[i], p.pts[i + 1]);
      // a broken point (NaN from a bad value upstream) would crash the physics engine: leave it out
      if (Number.isFinite(q[0]) && Number.isFinite(q[1])) pts.push(q[0], q[1]);
    }
    return { pts, closed: p.closed };
  });
  const all = paths.flatMap((p) => p.pts);
  if (all.length < 4) return [];
  const half = s.stroke ? Math.max(0, s.strokeStyle.width / 2) * Math.hypot(S[0], S[1]) / PX : 0;
  if (!dynamic) {
    // fixed: the outlines as polylines (concave shapes and open lines work)
    return paths
      .filter((p) => p.pts.length >= 4)
      .map((p) => {
        const n = p.pts.length / 2;
        const idx: number[] = [];
        for (let i = 0; i < (p.closed ? n : n - 1); i++) idx.push(i, (i + 1) % n);
        return RAP.ColliderDesc.polyline(new Float32Array(p.pts), new Uint32Array(idx));
      });
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < all.length; i += 2) {
    minX = Math.min(minX, all[i]);
    maxX = Math.max(maxX, all[i]);
    minY = Math.min(minY, all[i + 1]);
    maxY = Math.max(maxY, all[i + 1]);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, hw = (maxX - minX) / 2, hh = (maxY - minY) / 2;
  const allOpen = paths.every((p) => !p.closed);
  if (mode === 0) {
    // auto: a circle or an upright box when the outline is one, else the convex hull
    const single = paths.length === 1 && paths[0].closed ? paths[0].pts : null;
    if (single && single.length >= 16 && Math.abs(hw - hh) < 0.03 * Math.max(hw, hh)) {
      const r = (hw + hh) / 2;
      let round = true;
      for (let i = 0; i < single.length && round; i += 2) round = Math.abs(Math.hypot(single[i] - cx, single[i + 1] - cy) - r) < 0.03 * r;
      if (round) mode = 1;
    }
    if (mode === 0 && single && single.length === 8) {
      let upright = true;
      for (let i = 0; i < 8; i += 2) {
        const j = (i + 2) % 8;
        upright &&= Math.abs(single[i] - single[j]) < 1e-6 || Math.abs(single[i + 1] - single[j + 1]) < 1e-6;
      }
      if (upright) mode = 2;
    }
  }
  if (mode === 1) return [RAP.ColliderDesc.ball(Math.max(hw, hh, 0.005) + half).setTranslation(cx, cy)];
  // flat or shrunk to nothing (scaled to 0, say, mid-animation): Rapier can't make a hull of it, so a box
  if (mode === 2 || Math.min(hw, hh) < 1e-4) return [RAP.ColliderDesc.cuboid(Math.max(hw, 0.005) + half, Math.max(hh, 0.005) + half).setTranslation(cx, cy)];
  const pts = new Float32Array(all);
  const hull = half > 0 || allOpen ? RAP.ColliderDesc.roundConvexHull(pts, Math.max(half, 0.01)) : RAP.ColliderDesc.convexHull(pts);
  if (hull) return [hull];
  // flat (a straight line): a capsule along it
  if (allOpen && all.length >= 4) {
    const x0 = all[0], y0 = all[1], x1 = all[all.length - 2], y1 = all[all.length - 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    // capsules run along y
    return [RAP.ColliderDesc.capsule(len / 2, Math.max(half, 0.01)).setTranslation((x0 + x1) / 2, (y0 + y1) / 2).setRotation(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2)];
  }
  return [RAP.ColliderDesc.cuboid(Math.max(hw, 0.005) + half, Math.max(hh, 0.005) + half).setTranslation(cx, cy)];
}

/** Rope links (and anything else with a group) collide with everything but each other. */
const LINK_GROUPS = (0x0002 << 16) | (0xffff & ~0x0002);

export class PhysicsSim2D {
  private world: R.World | null = null;
  private bodies: Body[] = [];
  /** body by its position in the "shapes" list */
  private byIndex = new Map<number, Body>();
  private obstacles: Obstacle[] = [];
  private walls: number[] = [];
  private step = 0;
  private start = 0;
  private snaps = new Snapshots();
  private poses = new Map<number, Float32Array>();
  private poseBytes = 0;
  private signature = '';
  private flags: Sim2DFlags = { animated: false, obstaclesMove: false };
  /** colliders follow the shapes' animated outlines */
  private live = false;
  /** outline fingerprints per refresh step (pure functions of time, so they survive seeking) */
  private outlineKeys = new Map<number, { bodies: number[]; obstacles: number[] }>();
  private constParams: ParamValues = {};

  constructor(private RAP: Rapier2D) {}

  /** Body poses (x, y in px, angle per body) at scene time `local`; null before the simulation starts. */
  posesAt(local: number, signature: string, flags: Sim2DFlags, host: Sim2DHost): Float32Array | null {
    if (signature !== this.signature || flags.animated !== this.flags.animated || flags.obstaclesMove !== this.flags.obstaclesMove) {
      this.signature = signature;
      this.flags = flags;
      this.reset();
    }
    if (!this.world) this.build(host);
    const target = local < this.start ? -1 : Math.floor((local - this.start) * PHYSICS2D_HZ + 1e-6);
    if (target < 0) return null;
    const known = this.poses.get(target);
    if (known) return known;
    if (target < this.step) this.restore(target);
    while (this.step < target) {
      this.stepOnce(host);
      if (this.snaps.due(this.step)) this.snaps.add(this.step, this.world!.takeSnapshot());
      this.record();
    }
    return this.poses.get(target) ?? this.record();
  }

  /**
   * The bodies' shapes moved to their simulated poses (shapes: the "shapes" input as it is now, so colours and
   * other looks keep animating). Lines through bodies (ropes drawn as lines) follow them; hidden bodies go.
   */
  apply(shapes: Shape2[], poses: Float32Array | null): Shape2[] {
    const moved = shapes.map((s, i) => {
      const b = poses ? this.byIndex.get(i) : undefined;
      if (!b || !b.dynamic) return s;
      const k = this.bodies.indexOf(b) * 3;
      // live outlines: drawn at the shape's size now (its collider follows it)
      const now = this.live ? decompose(s.xf).S : null;
      const S = now && now.every(Number.isFinite) ? now : b.S;
      return { ...s, xf: poseXf(poses![k], poses![k + 1], poses![k + 2], S) };
    });
    return throughLines(moved);
  }

  dispose(): void {
    this.reset();
  }

  private reset(): void {
    this.world?.free();
    this.world = null;
    this.bodies = [];
    this.byIndex.clear();
    this.obstacles = [];
    this.walls = [];
    this.snaps.clear();
    this.poses.clear();
    this.poseBytes = 0;
    this.step = 0;
    this.outlineKeys.clear();
  }

  private paramsAt(host: Sim2DHost, t: number): ParamValues {
    return this.flags.animated ? host.paramsAt(t) : this.constParams;
  }

  private build(host: Sim2DHost): void {
    const RAP = this.RAP;
    this.start = Math.max(0, num(host.paramsAt(0), 'simStart'));
    const p = host.paramsAt(this.start);
    this.constParams = p;
    const g = vec(p, 'gravity', [0, -980]);
    const world = new RAP.World({ x: g[0] / PX, y: g[1] / PX });
    world.timestep = DT * Math.max(0, num(p, 'simSpeed', 1));
    world.numSolverIterations = Math.max(1, Math.round(num(p, 'iterations', 4)));
    this.world = world;

    // walls round the bounds box
    const [bw, bh] = vec(p, 'bounds', [1920, 1080]);
    const wallBounce = num(p, 'wallBounce', 0.2), wallFriction = num(p, 'wallFriction', 0.6);
    const wall = (x: number, y: number, hw: number, hh: number) => {
      const rb = world.createRigidBody(RAP.RigidBodyDesc.fixed().setTranslation(x / PX, y / PX));
      this.walls.push(world.createCollider(RAP.ColliderDesc.cuboid(hw / PX, hh / PX).setRestitution(wallBounce).setFriction(wallFriction), rb).handle);
    };
    if (num(p, 'floor', 1) > 0.5) wall(0, -bh / 2 - WALL / 2, bw / 2 + WALL, WALL / 2);
    if (num(p, 'ceiling') > 0.5) wall(0, bh / 2 + WALL / 2, bw / 2 + WALL, WALL / 2);
    if (num(p, 'sides', 1) > 0.5) {
      wall(-bw / 2 - WALL / 2, 0, WALL / 2, bh / 2 + WALL);
      wall(bw / 2 + WALL / 2, 0, WALL / 2, bh / 2 + WALL);
    }

    // bodies, from the shapes as they are at the start
    const list = host.bodiesAt(this.start);
    const defaultKind = Math.round(num(p, 'bodyKind')) === 1 ? BODY2D.static : BODY2D.dynamic;
    const mode = Math.round(num(p, 'collider'));
    const damping = num(p, 'damping', 0.05);
    const v = vec(p, 'velocity', [0, 0]), jv = vec(p, 'jitterVelocity', [0, 0]);
    const spin = num(p, 'spin'), jspin = num(p, 'jitterSpin');
    const lockRot = num(p, 'lockRotation') > 0.5;
    this.live = num(p, 'liveOutlines') > 0.5;
    const ids = new Map<string, R.RigidBody>();
    const seen = new Map<string, number>();
    const xfs = new Map<R.RigidBody, Affine>();
    list.forEach((s, i) => {
      // a line drawn through other bodies (a rope drawn as a line) only follows them: it is not a body itself
      if (s.through) return;
      const kind = s.body?.kind ?? defaultKind;
      const dynamic = kind === BODY2D.dynamic;
      // a Body 2D node's own settings, else the node's
      const m = s.body?.material;
      const { x, y, angle, S } = decompose(s.xf);
      if (![x, y, angle, ...S].every(Number.isFinite)) return; // a broken transform: no body
      const descs = colliderDescs(RAP, s, S, dynamic, m ? m.collider : mode);
      if (!descs.length) return;
      const desc = dynamic ? RAP.RigidBodyDesc.dynamic() : RAP.RigidBodyDesc.fixed();
      desc.setTranslation(x / PX, y / PX).setRotation(angle);
      if (dynamic) {
        const r = (k: number) => (hash01(i, k, 77) - 0.5) * 2;
        const [vx, vy] = m ? m.velocity : v, [jx, jy] = m ? m.jitterVelocity : jv;
        const damp = m ? m.damping : damping;
        desc.setLinvel((vx + jx * r(1)) / PX, (vy + jy * r(2)) / PX).setAngvel(((m ? m.spin : spin) + (m ? m.jitterSpin : jspin) * r(3)) * DEG);
        desc.setLinearDamping(damp).setAngularDamping(damp).setCcdEnabled(true);
        if (m ? m.lockRotation : lockRot) desc.lockRotations();
      }
      const rb = world.createRigidBody(desc);
      this.addColliders(rb, s, descs, p);
      // ids are unique: a shape wired in twice gets #2, #3…
      let id = s.body?.id ?? `#${i}`;
      const n = (seen.get(id) ?? 0) + 1;
      seen.set(id, n);
      if (n > 1) id = `${id}#${n}`;
      ids.set(id, rb);
      xfs.set(rb, s.xf);
      const body: Body = { handle: rb.handle, index: i, S, dynamic, id, kick: m ? m.kick : 1 };
      this.bodies.push(body);
      this.byIndex.set(i, body);
    });

    // joints between bodies, or to the world (a fixed body at the origin)
    let ground: R.RigidBody | null = null;
    list.forEach((s, i) => {
      const a = this.byIndex.get(i);
      if (!a || !s.body?.joints?.length) return;
      const rbA = world.getRigidBody(a.handle);
      for (const j of s.body.joints) {
        const rbB = j.to ? ids.get(j.to) : (ground ??= world.createRigidBody(RAP.RigidBodyDesc.fixed()));
        if (!rbB || rbB === rbA) continue;
        const a1 = scaled(a.S, j.anchor[0], j.anchor[1]);
        const wa = apply(s.xf, j.anchor[0], j.anchor[1]);
        let a2: [number, number], wb: [number, number];
        if (j.to) {
          const xb = xfs.get(rbB)!;
          a2 = scaled(decompose(xb).S, j.target[0], j.target[1]);
          wb = apply(xb, j.target[0], j.target[1]);
        } else {
          wb = j.inPlace ? wa : j.target;
          a2 = [wb[0] / PX, wb[1] / PX];
        }
        const len = (j.length < 0 ? Math.hypot(wb[0] - wa[0], wb[1] - wa[1]) : j.length) / PX;
        const A = { x: a1[0], y: a1[1] }, B = { x: a2[0], y: a2[1] };
        const data =
          j.kind === JOINT.spring ? RAP.JointData.spring(len, Math.max(0, j.stiffness), Math.max(0, j.damping), A, B)
          : j.kind === JOINT.rope ? RAP.JointData.rope(Math.max(0.001, len), A, B)
          : RAP.JointData.revolute(A, B);
        world.createImpulseJoint(data, rbA, rbB, true).setContactsEnabled(false);
      }
    });

    // obstacles: fixed, or moved along with their animation
    const obstacles = host.obstaclesAt(this.start);
    obstacles.forEach((s, i) => {
      const { x, y, angle, S } = decompose(s.xf);
      if (![x, y, angle, ...S].every(Number.isFinite)) return; // a broken transform: no body
      const descs = colliderDescs(RAP, s, S, false, 0);
      if (!descs.length) return;
      const desc = this.flags.obstaclesMove ? RAP.RigidBodyDesc.kinematicPositionBased() : RAP.RigidBodyDesc.fixed();
      const rb = world.createRigidBody(desc.setTranslation(x / PX, y / PX).setRotation(angle));
      this.addObstacleColliders(rb, s, descs, p);
      this.obstacles.push({ handle: rb.handle, index: i });
    });

    this.step = 0;
    this.snaps.add(0, world.takeSnapshot());
    this.record();
  }

  /** A body's colliders, with its Body 2D settings or the node's. */
  private addColliders(rb: R.RigidBody, s: Shape2, descs: R.ColliderDesc[], p: ParamValues): void {
    const m = s.body?.material;
    for (const d of descs) {
      d.setDensity(m ? m.density : Math.max(0.001, num(p, 'density', 1)))
        .setRestitution(m ? m.bounce : num(p, 'bounce', 0.3))
        .setFriction(m ? m.friction : num(p, 'friction', 0.5));
      if (s.body?.group) d.setCollisionGroups(LINK_GROUPS);
      this.world!.createCollider(d, rb);
    }
  }

  /** An obstacle's colliders: its Body 2D bounce and friction, or the walls'. */
  private addObstacleColliders(rb: R.RigidBody, s: Shape2, descs: R.ColliderDesc[], p: ParamValues): void {
    const m = s.body?.material;
    for (const d of descs) this.world!.createCollider(d.setRestitution(m ? m.bounce : num(p, 'wallBounce', 0.2)).setFriction(m ? m.friction : num(p, 'wallFriction', 0.6)), rb);
  }

  /** Outline fingerprints of the bodies and obstacles at a refresh step (cached: they depend only on time). */
  private keysAt(host: Sim2DHost, step: number): { bodies: number[]; obstacles: number[]; shapes?: { bodies: Shape2[]; obstacles: Shape2[] } } {
    const known = this.outlineKeys.get(step);
    if (known) return known;
    const t = this.start + step * DT;
    const bodies = host.bodiesAt(t), obstacles = this.obstacles.length ? host.obstaclesAt(t) : [];
    const keys = { bodies: bodies.map(outlineKey), obstacles: obstacles.map(outlineKey) };
    if (this.outlineKeys.size > 4000) this.outlineKeys.clear();
    this.outlineKeys.set(step, keys);
    return { ...keys, shapes: { bodies, obstacles } };
  }

  /**
   * Live outlines: remake the colliders of shapes whose outline or size changed since the last refresh step, from
   * the shapes as they are now (so they always match the outline at the latest refresh step, however it got there).
   */
  private refreshOutlines(host: Sim2DHost, p: ParamValues): void {
    const RAP = this.RAP, world = this.world!;
    const t = this.start + this.step * DT;
    const prev = this.keysAt(host, this.step - OUTLINE_STEPS);
    const cur = this.keysAt(host, this.step);
    const shapes = cur.shapes ?? { bodies: host.bodiesAt(t), obstacles: this.obstacles.length ? host.obstaclesAt(t) : [] };
    const mode = Math.round(num(p, 'collider'));
    const remake = (rb: R.RigidBody, descs: R.ColliderDesc[], add: () => void) => {
      if (!descs.length) return; // nothing to collide with (trimmed away): keep the last outline
      for (let n = rb.numColliders() - 1; n >= 0; n--) world.removeCollider(rb.collider(n), false);
      add();
    };
    for (const b of this.bodies) {
      if (cur.bodies[b.index] === prev.bodies[b.index]) continue;
      const s = shapes.bodies[b.index];
      const rb = world.getRigidBody(b.handle);
      if (!s || !rb) continue;
      const { S } = decompose(s.xf);
      if (!S.every(Number.isFinite)) continue;
      const descs = colliderDescs(RAP, s, S, b.dynamic, s.body?.material ? s.body.material.collider : mode);
      remake(rb, descs, () => this.addColliders(rb, s, descs, p));
    }
    for (const o of this.obstacles) {
      if (cur.obstacles[o.index] === prev.obstacles[o.index]) continue;
      const s = shapes.obstacles[o.index];
      const rb = world.getRigidBody(o.handle);
      if (!s || !rb) continue;
      const { S } = decompose(s.xf);
      if (!S.every(Number.isFinite)) continue;
      const descs = colliderDescs(RAP, s, S, false, 0);
      remake(rb, descs, () => this.addObstacleColliders(rb, s, descs, p));
    }
  }

  private stepOnce(host: Sim2DHost): void {
    const world = this.world!;
    const t = this.start + this.step * DT;
    const p = this.paramsAt(host, t);
    if (this.live && this.step > 0 && this.step % OUTLINE_STEPS === 0) this.refreshOutlines(host, p);
    if (this.flags.animated) {
      const g = vec(p, 'gravity', [0, -980]);
      world.gravity = { x: g[0] / PX, y: g[1] / PX };
      world.timestep = DT * Math.max(0, num(p, 'simSpeed', 1));
    }
    if (this.flags.obstaclesMove && this.obstacles.length) {
      // where they will be at the end of this step
      const now = host.obstaclesAt(t + DT);
      for (const o of this.obstacles) {
        const s = now[o.index];
        const rb = world.getRigidBody(o.handle);
        if (!s || !rb) continue;
        rb.setNextKinematicTranslation({ x: s.xf[4] / PX, y: s.xf[5] / PX });
        rb.setNextKinematicRotation(rotationOf(s.xf));
      }
    }
    // fields: their push / attract accelerate the bodies (field units of `fieldScale` px)
    const fields = host.fieldsAt?.(t).filter((f) => f.forces) ?? [];
    const unit = Math.max(1, num(p, 'fieldScale', 100));
    const kick = vec(p, 'beatKick', [0, 0]);
    let kicked = -1;
    if (kick[0] || kick[1]) {
      const every = [1, 2, host.beatsPerBar || 4, 0.5][Math.round(num(p, 'beatEvery'))] ?? 1;
      const k0 = Math.floor(host.beatAt(t) / every), k1 = Math.floor(host.beatAt(t + DT) / every);
      if (k1 > k0) kicked = k1;
    }
    if (fields.length || kicked >= 0) {
      const force = new THREE.Vector3();
      const spread = num(p, 'kickRandom', 0.5);
      this.bodies.forEach((b, i) => {
        if (!b.dynamic) return;
        const rb = world.getRigidBody(b.handle);
        if (!rb) return;
        const m = rb.mass();
        if (fields.length) {
          rb.resetForces(false);
          const at = rb.translation();
          fieldForce(fields, (at.x * PX) / unit, (at.y * PX) / unit, 0, force);
          if (force.x || force.y) rb.addForce({ x: (force.x * unit * m) / PX, y: (force.y * unit * m) / PX }, true);
        }
        if (kicked >= 0 && b.kick !== 0) {
          const r = (k: number) => 1 + (hash01(i, kicked * 4 + k, 91) - 0.5) * 2 * spread;
          rb.applyImpulse({ x: (kick[0] * b.kick * r(0) * m) / PX, y: (kick[1] * b.kick * r(1) * m) / PX }, true);
        }
      });
    }
    if (world.timestep > 0) world.step();
    this.step++;
  }

  /** Keep this step's body poses (px, radians). */
  private record(): Float32Array {
    const have = this.poses.get(this.step);
    if (have) return have;
    const world = this.world!;
    const out = new Float32Array(this.bodies.length * 3);
    this.bodies.forEach((b, i) => {
      const rb = world.getRigidBody(b.handle);
      if (!rb) return;
      const t = rb.translation();
      out[i * 3] = t.x * PX;
      out[i * 3 + 1] = t.y * PX;
      out[i * 3 + 2] = rb.rotation();
    });
    this.poses.set(this.step, out);
    this.poseBytes += out.byteLength;
    // the oldest kept poses go first
    for (const [k, v] of this.poses) {
      if (this.poseBytes <= POSE_BUDGET) break;
      this.poses.delete(k);
      this.poseBytes -= v.byteLength;
    }
    return out;
  }

  private restore(target: number): void {
    const snap = this.snaps.nearest(target);
    if (!snap) return;
    this.world!.free();
    this.world = this.RAP.World.restoreSnapshot(snap.data);
    this.step = snap.step;
  }
}

/** Shapes with lines through bodies get their paths from where those bodies are now; hidden bodies are dropped. */
export function throughLines(shapes: Shape2[]): Shape2[] {
  if (!shapes.some((s) => s.through || s.body?.hidden)) return shapes;
  const byId = new Map<string, Affine>();
  for (const s of shapes) if (s.body) byId.set(s.body.id, s.xf);
  const out: Shape2[] = [];
  for (const s of shapes) {
    if (s.body?.hidden) continue;
    if (!s.through) {
      out.push(s);
      continue;
    }
    const pts: [number, number][] = [];
    for (const q of s.through.points) {
      const xf = byId.get(q.id);
      if (xf) pts.push(apply(xf, q.at[0], q.at[1]));
    }
    if (pts.length < 2) continue;
    const flat = s.through.smooth ? smoothThrough(pts, false, 0.5, 4) : pts.flat();
    const paths = [{ pts: flat, closed: false }];
    out.push({ ...s, paths, key: pathsKey(paths), xf: [1, 0, 0, 1, 0, 0] });
  }
  return out;
}
