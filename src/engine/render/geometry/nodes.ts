// Runtimes of the geometry nodes: Spline (a path, drawn as a line if wired into a Render 3D), Sweep, Lathe and
// Terrain. The meshes rebuild only when something that shapes them changes (a param, or a wired spline moving).
import * as THREE from 'three';
import { pointCount } from '../../graph/points';
import type { Shape2 } from '../../shape2d/types';
import { extrudeShapes } from './extrude2d';
import type { ParamValues } from '../../project';
import { applyStandardMaterial, applyTransform, StyleKit, type FrameCtx, type ObjectRuntime } from '../objects';
import { DeformProgram } from '../shaderProgram';
import { fbm2, latheProfile, makeCurve, profileShape, smoothOutline, sweepGeometry, terrainGeometry, ringLines } from './spline';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];
const DEG = Math.PI / 180;

/** A spline as other nodes see it: the curve in world space, and a key that changes when the curve does. */
export interface SplineRef {
  curve: THREE.Curve<THREE.Vector3>;
  closed: boolean;
  key: string;
}

/** Control point names of a spline node. */
export const splinePointName = (i: number) => `p${i + 1}`;
export const splinePointCount = (data: Record<string, unknown>) => pointCount({ type: 'spline', data });

export class SplineRuntime implements ObjectRuntime {
  object: THREE.Line;
  ref: SplineRef | null = null;
  private material = new THREE.LineBasicMaterial({ toneMapped: false });
  private matrix = new THREE.Matrix4();
  private lineKey = '';

  constructor() {
    this.object = new THREE.Line(new THREE.BufferGeometry(), this.material);
    this.object.frustumCulled = false;
  }

  update(p: ParamValues, _ctx: FrameCtx, data: Record<string, unknown>): void {
    const n = splinePointCount(data);
    const pos = v3(p, 'position', [0, 0, 0]);
    const r = v3(p, 'rotation', [0, 0, 0]);
    const s = v3(p, 'scale', [1, 1, 1]);
    const k = f1(p, 'size', 1);
    this.matrix.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG)), new THREE.Vector3(s[0] * k, s[1] * k, s[2] * k));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) pts.push(new THREE.Vector3().fromArray(v3(p, splinePointName(i), [0, 0, 0])).applyMatrix4(this.matrix));
    const closed = f1(p, 'closed') >= 0.5;
    const smooth = Math.round(f1(p, 'kind', 0)) === 0;
    const tension = f1(p, 'tension', 0.5);
    const key = JSON.stringify([pts.map((v) => [v.x, v.y, v.z]), closed, smooth, tension]);
    if (this.ref?.key !== key) this.ref = { curve: makeCurve(pts, closed, smooth, tension), closed, key };

    // drawn as a line (when wired into a Render 3D), from "draw start" to "draw end"
    const a = THREE.MathUtils.clamp(f1(p, 'drawStart', 0), 0, 1);
    const b = THREE.MathUtils.clamp(f1(p, 'drawEnd', 1), 0, 1);
    const lk = `${key}|${a}|${b}`;
    if (lk !== this.lineKey) {
      this.lineKey = lk;
      const steps = Math.max(2, Math.ceil(Math.abs(b - a) * n * 24));
      const out: THREE.Vector3[] = [];
      for (let i = 0; i <= steps; i++) out.push(this.ref.curve.getPointAt(a + ((b - a) * i) / steps));
      this.object.geometry.dispose();
      this.object.geometry = new THREE.BufferGeometry().setFromPoints(out);
    }
    const c = v3(p, 'lineColor', [0.3, 0.9, 1]);
    const br = f1(p, 'lineIntensity', 1);
    this.material.color.setRGB(c[0] * br, c[1] * br, c[2] * br);
    this.object.visible = f1(p, 'visible', 1) >= 0.5;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

/** A mesh whose geometry comes from params (and wired splines / images); shares Mesh's material, style and deform. */
abstract class GeneratedRuntime implements ObjectRuntime {
  object: THREE.Mesh;
  deform = new DeformProgram();
  /** wired spline inputs, by port (set by the engine before update) */
  splines: Record<string, SplineRef | null> = {};
  protected material = new THREE.MeshStandardMaterial();
  private kit = new StyleKit(this.deform);
  private key = '';

  constructor() {
    this.object = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.deform.patch(this.material);
  }

  /** what the geometry depends on, and how to build it */
  protected abstract shape(p: ParamValues, ctx: FrameCtx): { key: string; build: () => THREE.BufferGeometry };

  update(p: ParamValues, ctx: FrameCtx): void {
    const s = this.shape(p, ctx);
    if (s.key !== this.key) {
      this.key = s.key;
      this.object.geometry.dispose();
      this.object.geometry = s.build();
    }
    applyTransform(this.object, p);
    applyStandardMaterial(this.material, p);
    const colours = !!this.object.geometry.getAttribute('color');
    if (this.material.vertexColors !== colours) (this.material.vertexColors = colours), (this.material.needsUpdate = true);
    this.kit.update(p);
    this.kit.apply(this.object, this.material);
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
    this.kit.dispose();
  }
}

/** Profile params shared by Sweep (cross-section). */
function profileOf(p: ParamValues, custom: SplineRef | null) {
  const shape = Math.round(f1(p, 'profile', 0));
  let pts: THREE.Vector2[] | undefined;
  if (shape === 3 && custom) {
    const n = 64;
    pts = [];
    for (let i = 0; i <= n; i++) {
      const v = custom.curve.getPointAt(i / n);
      pts.push(new THREE.Vector2(v.x, v.y));
    }
  }
  return profileShape(shape === 3 && !pts ? 0 : shape, { radius: f1(p, 'radius', 0.15), width: f1(p, 'width', 0.4), height: f1(p, 'height', 0.1), points: f1(p, 'starPoints', 5), inner: f1(p, 'innerRadius', 0.5), sides: f1(p, 'sides', 16) }, pts);
}

export class SweepRuntime extends GeneratedRuntime {
  protected shape(p: ParamValues): { key: string; build: () => THREE.BufferGeometry } {
    const path = this.splines.path ?? null;
    const prof = this.splines.profile ?? null;
    const keys = ['profile', 'radius', 'width', 'height', 'starPoints', 'innerRadius', 'sides', 'segments', 'start', 'end', 'profileTwist', 'taper', 'caps', 'lines', 'ringEvery'].map((k) => p[k]?.[0]);
    const key = JSON.stringify([keys, path?.key ?? null, Math.round(f1(p, 'profile')) === 3 ? (prof?.key ?? null) : null]);
    return {
      key,
      build: () => {
        // no path wired: a straight bar along x, so something shows
        const curve = path?.curve ?? new THREE.LineCurve3(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0));
        const g = sweepGeometry(curve, profileOf(p, prof), {
          segments: f1(p, 'segments', 128),
          start: f1(p, 'start', 0),
          end: f1(p, 'end', 1),
          twist: f1(p, 'profileTwist', 0),
          taper: f1(p, 'taper', 1),
          caps: f1(p, 'caps', 1) >= 0.5,
          closedPath: !!path?.closed,
        });
        g.userData.lines = ringLines(g, Math.round(f1(p, 'lines', 0)), f1(p, 'ringEvery', 1)) ?? undefined;
        return g;
      },
    };
  }
}

/** Extrude 2D: the wired 2D shapes as a 3D mesh. */
export class Extrude2DRuntime extends GeneratedRuntime {
  shapes: Shape2[] = [];
  protected shape(p: ParamValues): { key: string; build: () => THREE.BufferGeometry } {
    const opts = { unitScale: f1(p, 'unitScale', 100), depth: f1(p, 'depth', 0.3), bevel: f1(p, 'bevel', 0), bevelSegments: f1(p, 'bevelSegments', 2), shapeColours: f1(p, 'shapeColours', 1) >= 0.5 };
    const shapes = this.shapes;
    const parts = shapes.map((s) => `${s.key}|${s.xf.map((v) => v.toFixed(3)).join(',')}|${s.fill ? s.fill.a.map((v) => v.toFixed(3)).join(',') : '-'}|${s.stroke ? `${s.stroke.a.slice(0, 3).map((v) => v.toFixed(3))}:${s.strokeStyle.width}` : '-'}|${s.opacity > 0 ? 1 : 0}`);
    return { key: JSON.stringify([opts, parts]), build: () => extrudeShapes(shapes, opts) };
  }
}

export class LatheRuntime extends GeneratedRuntime {
  protected shape(p: ParamValues): { key: string; build: () => THREE.BufferGeometry } {
    const prof = this.splines.profile ?? null;
    const kind = Math.round(f1(p, 'profile', 0));
    const keys = ['profile', 'segments', 'angle', 'startAngle', 'radiusScale'].map((k) => p[k]?.[0]);
    const key = JSON.stringify([keys, kind === 3 ? (prof?.key ?? null) : null]);
    return {
      key,
      build: () => {
        let outline: THREE.Vector2[];
        if (kind === 3 && prof) {
          outline = [];
          for (let i = 0; i <= 96; i++) {
            const v = prof.curve.getPointAt(i / 96);
            outline.push(new THREE.Vector2(Math.abs(v.x), v.y));
          }
        } else outline = smoothOutline(latheProfile(kind === 3 ? 0 : kind), 64);
        const rs = f1(p, 'radiusScale', 1);
        if (rs !== 1) outline = outline.map((v) => new THREE.Vector2(v.x * rs, v.y));
        const angle = THREE.MathUtils.clamp(f1(p, 'angle', 360), 1, 360) * DEG;
        const g = new THREE.LatheGeometry(outline, Math.max(3, Math.round(f1(p, 'segments', 64))), f1(p, 'startAngle', 0) * DEG, angle);
        g.computeBoundingSphere();
        return g;
      },
    };
  }
}

/** Heights from an image (set by the engine: luminance 0..1, rows top to bottom). */
export interface HeightImage {
  data: Float32Array;
  w: number;
  h: number;
  key: string;
}

/** Audio for the waterfall: spectrum level 0..1 at song time t of the band lo..hi (0..1 along the terrain's width). */
export type SpectrumFn = (t: number, x: number) => number;

export class TerrainRuntime extends GeneratedRuntime {
  heightImage: HeightImage | null = null;
  spectrum: SpectrumFn | null = null;

  protected shape(p: ParamValues, ctx: FrameCtx): { key: string; build: () => THREE.BufferGeometry } {
    const mode = Math.round(f1(p, 'mode', 0));
    const res = Math.max(4, Math.min(256, Math.round(f1(p, 'resolution', 96))));
    const sx = f1(p, 'width', 20), sz = f1(p, 'length', 20);
    const amp = f1(p, 'heightScale', 2);
    const scale = f1(p, 'hillScale', 0.15);
    const oct = Math.max(1, Math.min(8, Math.round(f1(p, 'octaves', 5))));
    const gain = f1(p, 'hillRoughness', 0.5);
    const seed = Math.round(f1(p, 'seed', 1));
    const off = v3(p, 'offset', [0, 0, 0]);
    const scroll = v3(p, 'scroll', [0, 0, 0]);
    // scrolling = moving through the landscape (endless flights): an offset that grows with time
    const ox = off[0] + scroll[0] * ctx.local, oz = off[2] + scroll[2] * ctx.local;
    const history = f1(p, 'history', 4);
    const lowC = v3(p, 'lowColor', [0.15, 0.2, 0.35]);
    const highC = v3(p, 'highColor', [1, 1, 1]);
    const useCol = f1(p, 'heightColors', 0) >= 0.5;
    const img = this.heightImage;
    const key = JSON.stringify([
      mode, res, sx, sz, amp, scale, oct, gain, seed, ox, oz, useCol, lowC, highC,
      mode === 2 ? (img?.key ?? null) : null,
      mode === 3 ? [Math.round(ctx.t * 120), history] : null,
    ]);
    return {
      key,
      build: () => {
        const n = res;
        const height = (ix: number, iz: number): number => {
          const u = ix / (n - 1), v = iz / (n - 1);
          if (mode === 2) {
            if (!img) return 0;
            // image covers the terrain once; scroll / offset slide it (wrapping)
            const fu = (((u + ox / sx) % 1) + 1) % 1, fv = (((v + oz / sz) % 1) + 1) % 1;
            const x = Math.min(img.w - 1, Math.floor(fu * img.w)), y = Math.min(img.h - 1, Math.floor(fv * img.h));
            return img.data[y * img.w + x] * amp;
          }
          if (mode === 3) {
            // rows are moments: the front row is now, the far row `history` seconds ago
            return this.spectrum ? this.spectrum(ctx.t - (1 - v) * history, u) * amp : 0;
          }
          const x = (u - 0.5) * sx + ox, z = (v - 0.5) * sz + oz;
          return fbm2(x * scale, z * scale, oct, gain, seed, mode === 1) * amp;
        };
        const colour = useCol ? (h: number): [number, number, number] => {
          const k = THREE.MathUtils.clamp(h / (amp || 1), 0, 1);
          return [lowC[0] + (highC[0] - lowC[0]) * k, lowC[1] + (highC[1] - lowC[1]) * k, lowC[2] + (highC[2] - lowC[2]) * k];
        } : undefined;
        return terrainGeometry(n, [sx, sz], height, colour);
      },
    };
  }
}

export const PATH_ALIGN = ['Keep its own rotation', 'Face along the path', 'Face along, stay level'];
export const PATH_FRONT = ['+Z', '−Z', '+X', '−X'];
const FRONT_TURN = [0, Math.PI, -Math.PI / 2, Math.PI / 2];

/**
 * Follow path: carries the wired object along a wired spline. Progress 0 is the path's start and 1 its end
 * (keyframe it, or give it a speed); the object can face along the path. Its own transform stays on top, as
 * an offset in the moving frame.
 */
export class FollowPathRuntime implements ObjectRuntime {
  object = new THREE.Group();
  source: THREE.Object3D | null = null;
  path: SplineRef | null = null;
  deform?: DeformProgram;
  private holder = new THREE.Group();

  constructor() {
    this.object.add(this.holder);
  }

  update(p: ParamValues, ctx: FrameCtx): void {
    if (this.holder.children[0] !== this.source) {
      this.holder.clear();
      if (this.source) this.holder.add(this.source);
    }
    this.object.visible = f1(p, 'visible', 1) >= 0.5;
    const o = this.object;
    const curve = this.path?.curve;
    if (!curve) {
      o.position.set(0, 0, 0);
      o.quaternion.identity();
      return;
    }
    const loop = f1(p, 'loop', 1) >= 0.5 || !!this.path?.closed;
    let u = f1(p, 'progress') + f1(p, 'speed') * (ctx.keyT ?? ctx.local);
    u = loop ? u - Math.floor(u) : THREE.MathUtils.clamp(u, 0, 1);
    const at = curve.getPointAt(u);
    const fwd = curve.getTangentAt(u).normalize();
    const align = Math.round(f1(p, 'align', 1));
    if (align === 2 && Math.hypot(fwd.x, fwd.z) > 1e-6) fwd.setY(0).normalize();
    const up0 = Math.abs(fwd.y) > 0.999 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up0, fwd).normalize();
    const up = new THREE.Vector3().crossVectors(fwd, right);
    const off = v3(p, 'pathOffset', [0, 0, 0]);
    // offset: right, up, forward relative to the direction of travel (like the Camera's path offset)
    o.position.copy(at).addScaledVector(right, -off[0]).addScaledVector(up, off[1]).addScaledVector(fwd, off[2]);
    if (align === 0) o.quaternion.identity();
    else {
      // +Z along the path (three's convention for lookAt on objects), then turn the chosen front onto it
      o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, fwd));
      const front = Math.round(f1(p, 'front'));
      o.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), FRONT_TURN[front] ?? 0));
      const roll = f1(p, 'roll') * DEG;
      if (roll) o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(fwd, roll));
    }
  }

  dispose(): void {
    this.holder.clear();
  }
}
