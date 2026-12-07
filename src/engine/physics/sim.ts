// Rigid-body simulation for one Render 3D node, built on Rapier.
//
// The timeline can be scrubbed, seeked and exported frame by frame, so the simulation must give the same
// picture for a given time no matter how we got there. It runs in fixed steps (PHYSICS_HZ) of scene time from
// the Render 3D's "start at" time, evaluates keyframes / modulators at each step's own time, and keeps
// snapshots of the world every half second: seeking back restores the nearest snapshot and steps forward.
// Any edit that can change the motion (see physicsSignature) throws the simulation away.
import type * as R from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BODY, COLLIDER } from '../graph/graph';
import { paramPath, type GraphNode, type Project, type Scene, type ParamValues } from '../project';
import type { ObjectRuntime } from '../render/objects';
import { isSurfaceMesh } from '../render/outline';
import { fieldForce, type Field } from '../fields';
import type { Rapier } from './rapier';
import { Snapshots } from './snapshots';

export const PHYSICS_HZ = 120;
const DT = 1 / PHYSICS_HZ;
const MAX_HULL_POINTS = 3000;
const DEG = Math.PI / 180;

/** Mesh shapes (MESH_SHAPES order) that have an exact primitive collider. */
const MESH_BOX = 0;
const MESH_SPHERE = 1;
const MESH_PLANE = 5;
const MESH_CYLINDER = 6;

export interface PhysicsObject {
  node: GraphNode;
  rt: ObjectRuntime;
  /** nodes the object is built from (an Array's source): their edits restart the simulation too */
  deps?: GraphNode[];
}

export interface PhysicsHost {
  /** a node's params at scene time t (keyframes + modulators, no editor overrides) */
  paramsAt(node: GraphNode, t: number): ParamValues;
  /** pose the objects as they are at scene time t (updates their three.js objects) */
  poseAt(objects: PhysicsObject[], t: number): void;
  /** fields wired into the Render 3D, as they are at scene time t (their push / attract move the bodies) */
  fieldsAt?(t: number): Field[];
  /** fields wired into a body's own node (an Array's "fields" input) at scene time t: their push / attract move its bodies */
  nodeFieldsAt?(node: GraphNode, t: number): Field[];
}

interface Body {
  node: GraphNode;
  part: THREE.Object3D;
  handle: number;
  colliders: number[];
  kind: number;
  /** world scale of the part when the colliders were built */
  scale: THREE.Vector3;
}

const num = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vec = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

/** Params that change how things move (anything else, like colours, never resets the simulation). */
const MOTION_PARAMS = new Set([
  'position', 'rotation', 'scale', 'size', 'visible',
  'body', 'collider', 'perLetter', 'mass', 'bounce', 'friction', 'velocity', 'spinVelocity', 'push', 'damping',
  'shape', 'detail', 'smooth', 'fit', 'depth', 'bevel', 'tracking', 'lineHeight', 'align',
  'reveal', 'revealReverse', 'waveAmp', 'waveFreq', 'waveSpeed', 'beatBounce', 'scatter', 'letterSpin',
  // Array layout
  'mode', 'count', 'grid', 'spacing', 'center', 'radius', 'arc', 'rise', 'faceOut', 'stepRotation', 'stepScale', 'spin',
  'jitterPos', 'jitterRot', 'jitterScale', 'seed', 'waveDir',
  'gravity', 'simStart', 'simSpeed', 'floor', 'floorHeight', 'floorBounce', 'floorFriction',
]);

export function usesPhysics(node: GraphNode): boolean {
  return (node.params.body?.[0] ?? 0) > 0;
}

/** Everything about a scene that can change the simulation; when this string changes the simulation restarts. */
export function physicsSignature(project: Project, scene: Scene, r3d: GraphNode, objects: GraphNode[], deps: GraphNode[] = []): string {
  const part = (n: GraphNode) => {
    const params: unknown[] = [];
    for (const name of Object.keys(n.params).sort()) {
      if (!MOTION_PARAMS.has(name)) continue;
      const v = n.params[name];
      const curves = v.map((_, c) => {
        const path = paramPath(scene.id, n.id, name, c);
        return [project.automation[path] ?? null, project.modulators?.[path] ?? null];
      });
      params.push(name, v, curves);
    }
    return [n.id, n.type, n.data.text ?? null, n.data.fontAssetId ?? null, n.data.assetId ?? null, params];
  };
  return JSON.stringify([part(r3d), objects.map(part), deps.map(part), project.bpm, project.beatOffset]);
}

/**
 * Vertices of everything under `part` in the body's frame (part's world pose without scale), their bounds, and the
 * triangles when `withIndices` (only triangle-mesh colliders need them). Detailed letters and models have many
 * vertices: this runs when a world is built, so it fills typed arrays directly.
 */
function partGeometry(part: THREE.Object3D, bodyInv: THREE.Matrix4, withIndices: boolean): { points: Float32Array; indices: Uint32Array; center: THREE.Vector3; half: THREE.Vector3 } {
  const meshes: { pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute; index: THREE.BufferAttribute | null; m: THREE.Matrix4 }[] = [];
  let nPts = 0;
  let nIdx = 0;
  part.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!isSurfaceMesh(mesh) || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos) return;
    const index = mesh.geometry.getIndex();
    meshes.push({ pos, index, m: new THREE.Matrix4().multiplyMatrices(bodyInv, mesh.matrixWorld) });
    nPts += pos.count;
    nIdx += index ? index.count : pos.count;
  });
  const points = new Float32Array(nPts * 3);
  const indices = new Uint32Array(withIndices ? nIdx : 0);
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  let p = 0;
  let k = 0;
  for (const { pos, index, m } of meshes) {
    const e = m.elements;
    const base = p / 3;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15] || 1);
      const px = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
      const py = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
      const pz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
      points[p++] = px;
      points[p++] = py;
      points[p++] = pz;
      if (px < lo[0]) lo[0] = px;
      if (py < lo[1]) lo[1] = py;
      if (pz < lo[2]) lo[2] = pz;
      if (px > hi[0]) hi[0] = px;
      if (py > hi[1]) hi[1] = py;
      if (pz > hi[2]) hi[2] = pz;
    }
    if (!withIndices) continue;
    if (index) for (let i = 0; i < index.count; i++) indices[k++] = base + index.getX(i);
    else for (let i = 0; i < pos.count; i++) indices[k++] = base + i;
  }
  if (!nPts) lo = hi = [0, 0, 0];
  const center = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
  const half = new THREE.Vector3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]).multiplyScalar(0.5).max(new THREE.Vector3(0.005, 0.005, 0.005));
  return { points, indices, center, half };
}

function hullPoints(points: Float32Array): Float32Array {
  const n = points.length / 3;
  if (n <= MAX_HULL_POINTS) return points;
  const stride = Math.ceil(n / MAX_HULL_POINTS);
  const out = new Float32Array(Math.ceil(n / stride) * 3);
  let j = 0;
  for (let i = 0; i < n; i += stride) out.set(points.subarray(i * 3, i * 3 + 3), (j++) * 3);
  return out.subarray(0, j * 3);
}

function colliderDescs(RAP: Rapier, part: THREE.Object3D, bodyInv: THREE.Matrix4, mode: number, kind: number, meshShape: number | null): R.ColliderDesc[] {
  if (mode === COLLIDER.auto) {
    if (meshShape === MESH_BOX || meshShape === MESH_PLANE) mode = COLLIDER.box;
    else if (meshShape === MESH_SPHERE) mode = COLLIDER.sphere;
    else if (meshShape === MESH_CYLINDER) mode = -1;
    else mode = kind === BODY.dynamic ? COLLIDER.hull : COLLIDER.mesh;
  }
  const { points, indices, center, half } = partGeometry(part, bodyInv, mode === COLLIDER.mesh);
  if (points.length < 9) return [];
  let desc: R.ColliderDesc | null = null;
  if (mode === COLLIDER.box) desc = RAP.ColliderDesc.cuboid(half.x, half.y, half.z);
  else if (mode === COLLIDER.sphere) desc = RAP.ColliderDesc.ball(Math.max(half.x, half.y, half.z));
  else if (mode === -1) desc = RAP.ColliderDesc.cylinder(half.y, Math.max(half.x, half.z));
  else if (mode === COLLIDER.mesh) return [RAP.ColliderDesc.trimesh(points, indices)];
  else desc = RAP.ColliderDesc.convexHull(hullPoints(points));
  if (!desc) desc = RAP.ColliderDesc.cuboid(half.x, half.y, half.z); // degenerate hull (flat shape)
  if (mode !== COLLIDER.hull) desc.setTranslation(center.x, center.y, center.z);
  return [desc];
}

export class PhysicsSim {
  private world: R.World | null = null;
  private bodies: Body[] = [];
  private floor: number | null = null;
  private step = 0;
  private start = 0;
  private snaps = new Snapshots();
  private signature = '';
  private structure = '';
  private projectRef: Project | null = null;
  private active = false;
  private animated = new Set<string>();
  private constParams = new Map<string, ParamValues>();
  private r3d: GraphNode | null = null;

  constructor(private RAP: Rapier) {}

  /**
   * Bring the simulation to scene time `local` and place the bodies' objects.
   * Returns true when the world was rebuilt (the caller then restores the objects' frame poses before apply()).
   */
  update(project: Project, scene: Scene, r3d: GraphNode, objects: PhysicsObject[], local: number, host: PhysicsHost, partsKey: string): boolean {
    if (project !== this.projectRef) {
      this.projectRef = project;
      const sig = physicsSignature(project, scene, r3d, objects.map((o) => o.node), objects.flatMap((o) => o.deps ?? []));
      if (sig !== this.signature) {
        this.signature = sig;
        this.reset();
      }
    }
    if (partsKey !== this.structure) {
      this.structure = partsKey;
      this.reset();
    }
    this.r3d = r3d;
    let rebuilt = false;
    if (!this.world) {
      this.build(project, scene, r3d, objects, host);
      rebuilt = true;
    }
    const target = local < this.start ? -1 : Math.floor((local - this.start) * PHYSICS_HZ + 1e-6);
    this.active = target >= 0;
    if (!this.active) {
      if (this.step !== 0) this.restore(0);
      return rebuilt;
    }
    if (target < this.step) this.restore(target);
    while (this.step < target) {
      this.stepOnce(host);
      if (this.snaps.due(this.step)) this.snapshot();
    }
    return rebuilt;
  }

  /** Move the dynamic bodies' objects to their simulated poses (call after the objects got their frame params). */
  apply(): void {
    const world = this.world;
    if (!world || !this.active) return;
    const m = new THREE.Matrix4();
    const parent = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    for (const b of this.bodies) {
      if (b.kind !== BODY.dynamic) continue;
      const rb = world.getRigidBody(b.handle);
      if (!rb) continue;
      const t = rb.translation();
      const r = rb.rotation();
      m.compose(pos.set(t.x, t.y, t.z), quat.set(r.x, r.y, r.z, r.w), b.scale);
      if (b.part.parent) {
        b.part.parent.updateWorldMatrix(true, false);
        m.premultiply(parent.copy(b.part.parent.matrixWorld).invert());
      }
      m.decompose(b.part.position, b.part.quaternion, b.part.scale);
    }
  }

  dispose(): void {
    this.reset();
  }

  private reset(): void {
    this.world?.free();
    this.world = null;
    this.bodies = [];
    this.floor = null;
    this.snaps.clear();
    this.step = 0;
  }

  private paramsAt(host: PhysicsHost, node: GraphNode, t: number): ParamValues {
    if (!this.animated.has(node.id)) {
      let p = this.constParams.get(node.id);
      if (!p) this.constParams.set(node.id, (p = host.paramsAt(node, t)));
      return p;
    }
    return host.paramsAt(node, t);
  }

  private build(project: Project, scene: Scene, r3d: GraphNode, objects: PhysicsObject[], host: PhysicsHost): void {
    const RAP = this.RAP;
    // which nodes have keyframes / modulators (the others are evaluated once)
    this.animated.clear();
    this.constParams.clear();
    for (const n of [r3d, ...objects.map((o) => o.node)]) {
      const prefix = `${scene.id}/${n.id}/`;
      const has = (rec: Record<string, unknown> | undefined) => !!rec && Object.keys(rec).some((k) => k.startsWith(prefix));
      if (has(project.automation as Record<string, unknown>) || has(project.modulators as Record<string, unknown> | undefined)) this.animated.add(n.id);
    }
    const wp = host.paramsAt(r3d, 0);
    this.start = Math.max(0, num(wp, 'simStart', 0));
    const startWp = this.paramsAt(host, r3d, this.start);
    const g = vec(startWp, 'gravity', [0, -9.81, 0]);
    const world = new RAP.World({ x: g[0], y: g[1], z: g[2] });
    world.timestep = DT;
    this.world = world;

    // floor: a thick fixed slab whose top is at floor height
    if (num(startWp, 'floor', 1) > 0.5) {
      const fb = world.createRigidBody(RAP.RigidBodyDesc.fixed().setTranslation(0, num(startWp, 'floorHeight', 0) - 1, 0));
      const fc = world.createCollider(
        RAP.ColliderDesc.cuboid(1000, 1, 1000).setRestitution(num(startWp, 'floorBounce', 0.3)).setFriction(num(startWp, 'floorFriction', 0.6)),
        fb,
      );
      this.floor = fc.handle;
    }

    // bodies, built from the objects as they are posed at the start time
    host.poseAt(objects, this.start);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const bodyInv = new THREE.Matrix4();
    for (const { node, rt } of objects) {
      const p = this.paramsAt(host, node, this.start);
      const kind = Math.round(num(p, 'body', 0));
      if (kind <= BODY.none || kind > BODY.kinematic) continue;
      const parts = kind === BODY.dynamic && rt.physicsParts ? rt.physicsParts(num(p, 'perLetter', 1) > 0.5) : [rt.object];
      const mode = Math.round(num(p, 'collider', 0));
      const meshShape = rt.colliderShape !== undefined ? rt.colliderShape : node.type === 'mesh' ? Math.round(num(p, 'shape', 2)) : null;
      for (const part of parts) {
        part.updateWorldMatrix(true, true);
        part.matrixWorld.decompose(pos, quat, scl);
        bodyInv.compose(pos, quat, new THREE.Vector3(1, 1, 1)).invert();
        const shapes = colliderDescs(RAP, part, bodyInv, mode, kind, meshShape);
        if (!shapes.length) continue;
        const desc = kind === BODY.dynamic ? RAP.RigidBodyDesc.dynamic() : kind === BODY.static ? RAP.RigidBodyDesc.fixed() : RAP.RigidBodyDesc.kinematicPositionBased();
        desc.setTranslation(pos.x, pos.y, pos.z).setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
        if (kind === BODY.dynamic) {
          const v = vec(p, 'velocity', [0, 0, 0]);
          const w = vec(p, 'spinVelocity', [0, 0, 0]);
          const damping = num(p, 'damping', 0.05);
          desc.setLinvel(v[0], v[1], v[2]).setAngvel({ x: w[0] * DEG, y: w[1] * DEG, z: w[2] * DEG });
          desc.setLinearDamping(damping).setAngularDamping(damping).setCcdEnabled(true);
        }
        const rb = world.createRigidBody(desc);
        const mass = Math.max(0.001, num(p, 'mass', 1)) / shapes.length;
        const colliders = shapes.map((s) => {
          if (kind === BODY.dynamic) s.setMass(mass);
          s.setRestitution(num(p, 'bounce', 0.3)).setFriction(num(p, 'friction', 0.5));
          return world.createCollider(s, rb).handle;
        });
        this.bodies.push({ node, part, handle: rb.handle, colliders, kind, scale: scl.clone() });
      }
    }
    this.step = 0;
    this.snapshot();
  }

  private stepOnce(host: PhysicsHost): void {
    const world = this.world!;
    const t = this.start + this.step * DT;
    if (this.r3d && this.animated.has(this.r3d.id)) {
      const wp = this.paramsAt(host, this.r3d, t);
      const g = vec(wp, 'gravity', [0, -9.81, 0]);
      world.gravity = { x: g[0], y: g[1], z: g[2] };
      world.timestep = DT * Math.max(0, num(wp, 'simSpeed', 1));
      if (this.floor !== null) {
        const fc = world.getCollider(this.floor);
        fc.setRestitution(num(wp, 'floorBounce', 0.3));
        fc.setFriction(num(wp, 'floorFriction', 0.6));
      }
    } else if (this.r3d) {
      world.timestep = DT * Math.max(0, num(this.paramsAt(host, this.r3d, t), 'simSpeed', 1));
    }
    const euler = new THREE.Euler();
    const q = new THREE.Quaternion();
    const sceneFields = host.fieldsAt?.(t).filter((f) => f.forces) ?? [];
    const ownFields = new Map<string, Field[]>();
    const fieldsOf = (n: GraphNode): Field[] => {
      if (!host.nodeFieldsAt) return sceneFields;
      let f = ownFields.get(n.id);
      if (!f) {
        const own = host.nodeFieldsAt(n, t).filter((x) => x.forces);
        f = own.length ? [...sceneFields, ...own] : sceneFields;
        ownFields.set(n.id, f);
      }
      return f;
    };
    const force = new THREE.Vector3();
    for (const b of this.bodies) {
      if (b.kind === BODY.static) continue;
      const rb = world.getRigidBody(b.handle);
      if (!rb) continue;
      const p = this.paramsAt(host, b.node, t);
      if (b.kind === BODY.kinematic) {
        // follow the keyframed transform (where it will be at the end of this step)
        const pn = this.animated.has(b.node.id) ? host.paramsAt(b.node, t + DT) : p;
        const at = vec(pn, 'position', [0, 0, 0]);
        const r = vec(pn, 'rotation', [0, 0, 0]);
        q.setFromEuler(euler.set(r[0] * DEG, r[1] * DEG, r[2] * DEG));
        rb.setNextKinematicTranslation({ x: at[0], y: at[1], z: at[2] });
        rb.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
        continue;
      }
      const push = vec(p, 'push', [0, 0, 0]);
      rb.resetForces(false);
      if (push[0] || push[1] || push[2]) {
        const m = rb.mass();
        rb.addForce({ x: push[0] * m, y: push[1] * m, z: push[2] * m }, true);
      }
      const fields = fieldsOf(b.node);
      if (fields.length) {
        const at = rb.translation();
        fieldForce(fields, at.x, at.y, at.z, force);
        if (force.x || force.y || force.z) {
          const m = rb.mass();
          rb.addForce({ x: force.x * m, y: force.y * m, z: force.z * m }, true);
        }
      }
      if (this.animated.has(b.node.id)) {
        const damping = num(p, 'damping', 0.05);
        rb.setLinearDamping(damping);
        rb.setAngularDamping(damping);
        for (const h of b.colliders) {
          const c = world.getCollider(h);
          c.setRestitution(num(p, 'bounce', 0.3));
          c.setFriction(num(p, 'friction', 0.5));
        }
      }
    }
    if (world.timestep > 0) world.step();
    this.step++;
  }

  private snapshot(): void {
    this.snaps.add(this.step, this.world!.takeSnapshot());
  }

  private restore(target: number): void {
    const snap = this.snaps.nearest(target);
    if (!snap) return;
    this.world!.free();
    this.world = this.RAP.World.restoreSnapshot(snap.data);
    this.step = snap.step;
  }
}
