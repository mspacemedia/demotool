// Fields (effectors): a shape in space that gives every point a weight from 0 to 1, and effects that the weight
// scales: move, turn, scale and colour Array copies and particles, and push / attract particles and physics bodies.
// Everything here is a pure function of the field's params at a time, so seeking and export stay exact.
import * as THREE from 'three';
import type { ParamValues } from './project';
import type { ObjectSdf } from './fieldShape';

export const FIELD_SHAPES = ['Sphere', 'Box', 'Linear (ramp)', 'Noise', 'Radial wave', 'Everywhere', 'Object (wired in)'];
export const FIELD_SHAPE = { sphere: 0, box: 1, linear: 2, noise: 3, wave: 4, everywhere: 5, object: 6 } as const;
export const FIELD_FALLOFFS = ['Smooth', 'Linear', 'Ease in', 'Ease out', 'Hard'];

const DEG = Math.PI / 180;
const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

/** A field's params at one moment, ready to evaluate many points. */
export interface Field {
  shape: number;
  falloff: number;
  /** width of the soft edge, as a part of the size (0 = hard edge) */
  soft: number;
  invert: boolean;
  strength: number;
  /** world -> field space (unit shape: sphere radius 1, box / ramp size 1) */
  inv: THREE.Matrix4;
  center: THREE.Vector3;
  noiseScale: number;
  noiseOffset: number;
  waveLength: number;
  wavePhase: number;
  seed: number;
  // effects
  offset: number[];
  rotate: number[];
  scale: number;
  colour: number[];
  colourAmount: number;
  brightness: number;
  push: number[];
  attract: number;
  /** true when it moves things over time (push / attract): particles then simulate their flight */
  forces: boolean;
  /** Object shape: the wired object's distance grid, world -> its space, and its scale (object units -> world) */
  sdf?: ObjectSdf | null;
  sdfInv?: THREE.Matrix4;
  sdfScale?: number;
}

/** The field's size that means "the object's own size" in Object shape (the default size). */
export const OBJECT_FIELD_SIZE = 1.5;
const _fm = new THREE.Matrix4();
const _sm = new THREE.Matrix4();

/**
 * Shape a field like an object: its baked distance grid and the object's world matrix. The object is carried by
 * the field like a child: the field's position, rotation and size (1.5 = as is) move it on top of its own pose.
 * Returns the shape's world matrix.
 */
export function setFieldObject(f: Field, sdf: ObjectSdf | null, objectWorld: THREE.Matrix4): THREE.Matrix4 {
  const world = _fm.copy(f.inv).invert().multiply(_sm.makeScale(1 / OBJECT_FIELD_SIZE, 1 / OBJECT_FIELD_SIZE, 1 / OBJECT_FIELD_SIZE)).multiply(objectWorld).clone();
  f.sdf = sdf;
  f.sdfInv = world.clone().invert();
  const s = new THREE.Vector3().setFromMatrixScale(world);
  f.sdfScale = (Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.z)) / 3;
  // attract pulls towards the object's middle
  if (sdf) f.center.copy(sdf.center).applyMatrix4(world);
  return world;
}

/** Build a field from its params at scene time t. */
export function makeField(p: ParamValues, t: number): Field {
  const pos = v3(p, 'position', [0, 0, 0]);
  const rot = v3(p, 'rotation', [0, 0, 0]);
  const size = v3(p, 'scale', [1.5, 1.5, 1.5]).map((s) => (Math.abs(s) < 1e-4 ? 1e-4 : s));
  const k = f1(p, 'scaleAll', 1) || 1e-4;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG)),
    new THREE.Vector3(size[0] * k, size[1] * k, size[2] * k),
  );
  const push = v3(p, 'push', [0, 0, 0]);
  const attract = f1(p, 'attract');
  return {
    shape: Math.round(f1(p, 'shape', 0)),
    falloff: Math.round(f1(p, 'falloff', 0)),
    soft: Math.max(0, Math.min(1, f1(p, 'softness', 0.5))),
    invert: f1(p, 'invert') >= 0.5,
    strength: f1(p, 'strength', 1),
    inv: m.clone().invert(),
    center: new THREE.Vector3(pos[0], pos[1], pos[2]),
    noiseScale: f1(p, 'noiseScale', 1),
    noiseOffset: t * f1(p, 'noiseSpeed', 0.5),
    waveLength: Math.max(1e-3, f1(p, 'waveLength', 0.5)),
    wavePhase: t * f1(p, 'waveSpeed', 1),
    seed: Math.round(f1(p, 'seed', 1)),
    offset: v3(p, 'offset', [0, 0, 0]),
    rotate: v3(p, 'rotate', [0, 0, 0]),
    scale: f1(p, 'scaleBy'),
    colour: v3(p, 'colour', [1, 0.3, 0.2]),
    colourAmount: f1(p, 'colourAmount'),
    brightness: f1(p, 'brightness'),
    push,
    attract,
    forces: !!(push[0] || push[1] || push[2] || attract),
  };
}

function shaped(x: number, falloff: number): number {
  x = Math.min(1, Math.max(0, x));
  switch (falloff) {
    case 1:
      return x;
    case 2:
      return x * x;
    case 3:
      return 1 - (1 - x) * (1 - x);
    case 4:
      return x > 0 ? 1 : 0;
    default:
      return x * x * (3 - 2 * x);
  }
}

/** 0..1 inside, falling off over the soft edge: d = distance in shape units (1 = the surface). */
const edge = (d: number, soft: number, falloff: number) => (soft < 1e-4 || falloff === 4 ? (d <= 1 ? 1 : 0) : shaped((1 - d) / soft, falloff));

const _q = new THREE.Vector3();

/** The field's weight at a world point, with strength and invert applied (strength can make it negative or > 1). */
export function fieldWeight(f: Field, x: number, y: number, z: number): number {
  const q = _q.set(x, y, z).applyMatrix4(f.inv);
  let w: number;
  switch (f.shape) {
    case FIELD_SHAPE.box:
      w = edge(Math.max(Math.abs(q.x), Math.abs(q.y), Math.abs(q.z)) * 2, f.soft, f.falloff);
      break;
    case FIELD_SHAPE.linear:
      // a ramp along the field's y axis: 0 below, 1 above, across its size
      w = shaped(q.y + 0.5, f.falloff);
      break;
    case FIELD_SHAPE.noise:
      w = shaped((noise3(q.x * f.noiseScale + f.seed * 17.3, q.y * f.noiseScale + f.noiseOffset, q.z * f.noiseScale) - 0.5) / Math.max(f.soft, 0.02) + 0.5, f.falloff);
      break;
    case FIELD_SHAPE.wave: {
      // rings travelling out from the centre, fading out at the sphere's surface
      const d = q.length();
      const ring = 0.5 + 0.5 * Math.cos((2 * Math.PI * (d - f.wavePhase)) / f.waveLength);
      w = shaped(ring, f.falloff) * edge(d, Math.max(f.soft, 1e-3), 0);
      break;
    }
    case FIELD_SHAPE.everywhere:
      w = 1;
      break;
    case FIELD_SHAPE.object: {
      // inside the object = 1, falling off outside over softness × the object's radius (0 = only inside)
      const sdf = f.sdf;
      if (!sdf) {
        w = 0;
        break;
      }
      const p = _q.set(x, y, z).applyMatrix4(f.sdfInv!);
      const d = sdf.sample(p.x, p.y, p.z);
      const width = f.soft * sdf.radius;
      w = d <= 0 ? 1 : width < 1e-4 || f.falloff === 4 ? 0 : shaped(1 - d / width, f.falloff);
      break;
    }
    default:
      w = edge(q.length(), f.soft, f.falloff);
  }
  if (f.invert) w = 1 - w;
  return w * f.strength;
}

/** Combined effect of several fields on one point (the effects add up; colours mix in order). */
export interface FieldEffect {
  offset: THREE.Vector3;
  /** degrees */
  rotate: THREE.Vector3;
  /** size multiplier */
  scale: number;
  /** colour multiplier (1, 1, 1 = unchanged) */
  tint: THREE.Color;
  tinted: boolean;
}

export const newEffect = (): FieldEffect => ({ offset: new THREE.Vector3(), rotate: new THREE.Vector3(), scale: 1, tint: new THREE.Color(1, 1, 1), tinted: false });

/** Effects of the fields at a world point; `base` is the thing's own colour (for colour fields). */
export function fieldEffect(fields: Field[], x: number, y: number, z: number, out: FieldEffect, base?: THREE.Color): FieldEffect {
  out.offset.set(0, 0, 0);
  out.rotate.set(0, 0, 0);
  out.scale = 1;
  out.tint.setRGB(1, 1, 1);
  out.tinted = false;
  for (const f of fields) {
    const w = fieldWeight(f, x, y, z);
    if (!w) continue;
    out.offset.x += f.offset[0] * w;
    out.offset.y += f.offset[1] * w;
    out.offset.z += f.offset[2] * w;
    out.rotate.x += f.rotate[0] * w;
    out.rotate.y += f.rotate[1] * w;
    out.rotate.z += f.rotate[2] * w;
    out.scale *= Math.max(0, 1 + f.scale * w);
    if (f.colourAmount || f.brightness) {
      // the tint is a multiplier on the base colour: mixing towards the field colour, then brightening
      const a = Math.max(0, Math.min(1, f.colourAmount * w));
      const b = base ?? WHITE;
      const mix = (c: number, target: number, tint: number) => {
        const cur = c * tint;
        const next = cur + (target - cur) * a;
        return c > 1e-4 ? next / c : 1 + (target - 1) * a;
      };
      out.tint.setRGB(mix(b.r, f.colour[0], out.tint.r), mix(b.g, f.colour[1], out.tint.g), mix(b.b, f.colour[2], out.tint.b));
      out.tint.multiplyScalar(Math.max(0, 1 + f.brightness * w));
      out.tinted = true;
    }
  }
  return out;
}
const WHITE = new THREE.Color(1, 1, 1);

/** Acceleration the fields give a point (push along their direction, attract towards / repel from their centre). */
export function fieldForce(fields: Field[], x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0);
  for (const f of fields) {
    if (!f.forces) continue;
    const w = fieldWeight(f, x, y, z);
    if (!w) continue;
    out.x += f.push[0] * w;
    out.y += f.push[1] * w;
    out.z += f.push[2] * w;
    if (f.attract) {
      const dx = f.center.x - x, dy = f.center.y - y, dz = f.center.z - z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 1e-4) {
        const k = (f.attract * w) / d;
        out.x += dx * k;
        out.y += dy * k;
        out.z += dz * k;
      }
    }
  }
  return out;
}

// value noise (deterministic, smooth), 0..1
function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), ux), l(c(0, 1, 0), c(1, 1, 0), ux), uy),
    l(l(c(0, 0, 1), c(1, 0, 1), ux), l(c(0, 1, 1), c(1, 1, 1), ux), uy),
    uz,
  );
}
