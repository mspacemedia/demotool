// Per-node runtimes for 3D nodes. Each owns its three.js objects and applies resolved params every frame,
// so every value can be keyframed.
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { ParamValues } from '../project';
import { modelClipNames, modelMotions } from '../modelMotion';
import type { SyncFilter } from '../tracker';
import { DeformProgram } from './shaderProgram';
import { hitPulse } from '../hits';
import { detailEdge, subdivide } from './subdivide';
import { layoutText, type TextLayout } from './text';
import { OutlineSegments, wideOutlineGeometry } from './outline';

export interface FrameCtx {
  t: number;
  local: number;
  beat: number;
  fft: [number, number, number, number];
  /** time used for keyframes when it differs from local (VJ mode loops keys on bars) */
  keyT?: number;
  /** seconds since the last detected hit (Infinity = none) */
  hitAge?: number;
  /** tracker sync at this moment (song playback only) */
  trackerAge?: (f: SyncFilter) => number;
}

const v3 = (p: ParamValues, k: string, d: number[] = [0, 0, 0]) => (p[k] ?? d) as number[];
const f1 = (p: ParamValues, k: string, d = 0) => (p[k]?.[0] ?? d);
const DEG = Math.PI / 180;

// cache of subdivided geometries per source geometry (shared glyphs / model meshes)
const subCache = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();
/** The geometry at a detail level (0 = original); reference = length that detail 0 would treat as one edge. */
function subdivided(src: THREE.BufferGeometry, detail: number, smooth: number, reference: number): THREE.BufferGeometry {
  if (detail <= 0) return src;
  let m = subCache.get(src);
  if (!m) subCache.set(src, (m = new Map()));
  const key = `${detail}|${smooth}|${reference.toPrecision(4)}`;
  let g = m.get(key);
  if (!g) {
    g = subdivide(src, { maxEdge: detailEdge(reference, detail), smooth }) ?? src;
    if (m.size > 6) {
      for (const [k, v] of m) if (v !== src) v.dispose(), m.delete(k);
    }
    m.set(key, g);
  }
  return g;
}

export function applyTransform(o: THREE.Object3D, p: ParamValues) {
  o.position.fromArray(v3(p, 'position'));
  const r = v3(p, 'rotation');
  o.rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG);
  const s = v3(p, 'scale', [1, 1, 1]);
  const k = f1(p, 'size', 1);
  o.scale.set(s[0] * k, s[1] * k, s[2] * k);
  o.visible = f1(p, 'visible', 1) >= 0.5;
}

export function applyStandardMaterial(m: THREE.MeshStandardMaterial, p: ParamValues) {
  m.color.fromArray(v3(p, 'color', [0.8, 0.8, 0.8]));
  m.metalness = f1(p, 'metalness', 0.5);
  m.roughness = f1(p, 'roughness', 0.5);
  m.emissive.fromArray(v3(p, 'emissive', [0, 0, 0]));
  m.emissiveIntensity = f1(p, 'emissiveIntensity', 0);
  applyStyleToShaded(m, p);
  applyShading(m, p);
  m.side = sideOf(p, THREE.FrontSide);
}

/**
 * Material flags of the Shading params (the colour work happens in the deform patch, DeformProgram.setShading):
 * faceted = flat normals, opacity < 1 blends.
 * A model's own transparency is kept in userData.authoredOpacity / authoredTransparent and multiplied in.
 */
export function applyShading(m: THREE.Material, p: ParamValues) {
  const shading = Math.round(f1(p, 'shading', 0));
  const flat = shading === 2;
  if ('flatShading' in m && (m as THREE.MeshStandardMaterial).flatShading !== flat) {
    (m as THREE.MeshStandardMaterial).flatShading = flat;
    m.needsUpdate = true;
  }
  const ud = m.userData as { authoredOpacity?: number; authoredTransparent?: boolean };
  const opacity = Math.max(0, Math.min(1, f1(p, 'opacity', 1))) * (ud.authoredOpacity ?? 1);
  const transparent = opacity < 1 || !!ud.authoredTransparent;
  if (m.transparent !== transparent) {
    m.transparent = transparent;
    m.depthWrite = !transparent || !!ud.authoredTransparent;
    m.needsUpdate = true;
  }
  m.opacity = opacity;
}

// ---------- render style: shaded / wireframe / old-school vector outlines ----------

export const enum Style {
  Shaded = 0,
  Wireframe = 1,
  Outlines = 2,
  HiddenLine = 3,
  ShadedOutlines = 4,
}

function styleOf(p: ParamValues): Style {
  // projects from before 'style' existed only had a wireframe toggle
  return Math.round(p.style?.[0] ?? (f1(p, 'wireframe') >= 0.5 ? 1 : 0));
}

/** Wireframe flag + polygon offset (so outlines drawn on top of the shaded surface don't z-fight). */
function applyStyleToShaded(m: THREE.Material, p: ParamValues) {
  const style = styleOf(p);
  if ('wireframe' in m) (m as THREE.MeshStandardMaterial).wireframe = style === Style.Wireframe;
  m.polygonOffset = style === Style.ShadedOutlines;
  m.polygonOffsetFactor = 1;
  m.polygonOffsetUnits = 1;
}

const edgesCache = new WeakMap<THREE.BufferGeometry, Map<number, THREE.EdgesGeometry>>();
/** Feature edges of a geometry: only where adjacent faces meet at more than `angle` degrees (no triangle diagonals). */
function edgesFor(geo: THREE.BufferGeometry, angle: number): THREE.EdgesGeometry {
  const a = Math.round(Math.min(90, Math.max(1, angle)));
  let byAngle = edgesCache.get(geo);
  if (!byAngle) edgesCache.set(geo, (byAngle = new Map()));
  let e = byAngle.get(a);
  if (!e) byAngle.set(a, (e = new THREE.EdgesGeometry(geo, a)));
  return e;
}

/** Per-node materials for the outline styles; deform applies to lines and fill too. */
export class StyleKit {
  lineMat = new THREE.LineBasicMaterial();
  private wideLineMat = new LineMaterial({ fog: true, blending: THREE.NoBlending });
  fillMat = new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  /** draws nothing: the see-through outline style hides the faces entirely */
  hiddenMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  style = Style.Shaded;
  private angle = 20;

  constructor(deform: DeformProgram) {
    deform.patch(this.lineMat);
    deform.patchOutline(this.wideLineMat);
    deform.patch(this.fillMat);
  }

  update(p: ParamValues): void {
    this.style = styleOf(p);
    this.angle = f1(p, 'edgeAngle', 20);
    const c = v3(p, 'lineColor', [1, 1, 1]);
    const k = f1(p, 'lineIntensity', 1); // > 1 = HDR, picked up by Bloom
    this.lineMat.color.setRGB(c[0] * k, c[1] * k, c[2] * k);
    this.wideLineMat.color.copy(this.lineMat.color);
    this.wideLineMat.linewidth = THREE.MathUtils.clamp(f1(p, 'lineThickness', 1), 1, 16);
    this.fillMat.color.fromArray(v3(p, 'fillColor', [0, 0, 0]));
    this.fillMat.side = sideOf(p, THREE.FrontSide);
    // fill opacity: 0 = depth-only occluder (background shows, back lines still hidden), <1 = translucent tint
    const op = Math.min(1, Math.max(0, f1(p, 'fillOpacity', 1)));
    const translucent = op > 0.001 && op < 0.999;
    // A translucent hidden-line fill and its strokes must be in the same render queue.
    this.wideLineMat.transparent = this.style === Style.HiddenLine && translucent;
    if (this.fillMat.transparent !== translucent) this.fillMat.needsUpdate = true;
    this.fillMat.transparent = translucent;
    this.fillMat.opacity = op;
    this.fillMat.colorWrite = op > 0.001;
    this.fillMat.depthWrite = true;
  }

  /** Point a mesh at the right material for the style and show/hide its outline child. */
  apply(mesh: THREE.Mesh, shaded: THREE.Material | THREE.Material[]): void {
    const wantLines = this.style >= Style.Outlines;
    let lines = mesh.userData.outline as THREE.LineSegments | OutlineSegments | undefined;
    if (wantLines) {
      // a geometry may bring its own line drawing (e.g. a sweep's rings)
      const eg = (mesh.geometry.userData.lines as THREE.BufferGeometry | undefined) ?? edgesFor(mesh.geometry, this.angle);
      const wide = this.wideLineMat.linewidth > 1;
      if (!lines || wide !== (lines instanceof OutlineSegments)) {
        if (lines) mesh.remove(lines);
        lines = wide ? new OutlineSegments(wideOutlineGeometry(mesh.geometry, eg), this.wideLineMat) : new THREE.LineSegments(eg, this.lineMat);
        lines.frustumCulled = false;
        lines.raycast = () => {};
        // all fills (renderOrder 0) are drawn before any lines, so depth-only / filled faces hide lines behind them
        lines.renderOrder = 1;
        mesh.add(lines);
        mesh.userData.outline = lines;
      } else if (lines instanceof OutlineSegments) lines.geometry = wideOutlineGeometry(mesh.geometry, eg);
      else lines.geometry = eg;
      lines.visible = true;
    } else if (lines) lines.visible = false;
    mesh.material = this.style === Style.Outlines ? this.hiddenMat : this.style === Style.HiddenLine ? this.fillMat : shaded;
  }

  dispose(): void {
    this.lineMat.dispose();
    this.wideLineMat.dispose();
    this.fillMat.dispose();
    this.hiddenMat.dispose();
  }
}

/** 'faces' param -> material side. 3 ("as authored") keeps `authored`. */
function sideOf(p: ParamValues, authored: THREE.Side, defaultFaces = 0): THREE.Side {
  const f = Math.round(f1(p, 'faces', defaultFaces));
  return f === 1 ? THREE.BackSide : f === 2 ? THREE.DoubleSide : f === 3 ? authored : THREE.FrontSide;
}

export function updateDeformUniforms(d: DeformProgram, ctx: FrameCtx, p: ParamValues) {
  d.uniforms.uTime.value = ctx.t;
  d.uniforms.uLocalTime.value = ctx.local;
  d.uniforms.uBeat.value = ctx.beat;
  d.uniforms.uHit.value = hitPulse(ctx.hitAge ?? Infinity);
  (d.uniforms.uFFT.value as THREE.Vector4).fromArray(ctx.fft);
  for (const decl of d.decls) d.setParam(decl.name, p[decl.name] ?? decl.default);
  d.uniforms.dtWhole.value = Math.round(f1(p, 'deformSpace')) === 1 ? 1 : 0;
}

export interface ObjectRuntime {
  object: THREE.Object3D;
  deform?: DeformProgram;
  update(p: ParamValues, ctx: FrameCtx, data: Record<string, unknown>): void;
  /** The pieces that become physics bodies (default: the whole object). */
  physicsParts?(perLetter: boolean): THREE.Object3D[];
  /** MESH_SHAPES index when the parts are primitive meshes (exact box / sphere colliders); null = none */
  colliderShape?: number | null;
  dispose(): void;
}

// ---------- mesh ----------

// k = 2^(detail - 2): detail 2 gives the original resolutions, each step doubles the segments
const SHAPES: ((k: number) => THREE.BufferGeometry)[] = [
  (k) => new THREE.BoxGeometry(1, 1, 1, Math.max(1, 16 * k), Math.max(1, 16 * k), Math.max(1, 16 * k)),
  (k) => new THREE.SphereGeometry(0.6, Math.max(8, 96 * k), Math.max(4, 48 * k)),
  (k) => new THREE.TorusGeometry(0.5, 0.2, Math.max(6, 48 * k), Math.max(12, 160 * k)),
  (k) => new THREE.TorusKnotGeometry(0.45, 0.15, Math.max(32, 300 * k), Math.max(6, 40 * k)),
  (k) => new THREE.IcosahedronGeometry(0.7, Math.max(0, Math.round(5 * k))),
  (k) => new THREE.PlaneGeometry(2, 2, Math.max(1, 96 * k), Math.max(1, 96 * k)),
  (k) => new THREE.CylinderGeometry(0.4, 0.4, 1.2, Math.max(8, 64 * k), Math.max(1, 32 * k)),
];

export class MeshRuntime implements ObjectRuntime {
  object: THREE.Mesh;
  deform = new DeformProgram();
  private shapeKey = '';
  private material = new THREE.MeshStandardMaterial();
  private kit = new StyleKit(this.deform);

  constructor() {
    this.object = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.deform.patch(this.material);
  }

  update(p: ParamValues, _ctx: FrameCtx): void {
    const shape = Math.max(0, Math.min(SHAPES.length - 1, Math.round(f1(p, 'shape', 2))));
    const detail = Math.max(0, Math.min(6, Math.round(f1(p, 'detail', 2))));
    if (`${shape}|${detail}` !== this.shapeKey) {
      this.object.geometry.dispose();
      this.object.geometry = SHAPES[shape](Math.pow(2, detail - 2));
      this.shapeKey = `${shape}|${detail}`;
    }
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

// ---------- text ----------

const ALIGN = [0, 0.5, 1];

function rand(i: number, k: number): number {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class TextRuntime implements ObjectRuntime {
  object = new THREE.Group();
  deform = new DeformProgram();
  private material = new THREE.MeshStandardMaterial();
  private kit = new StyleKit(this.deform);
  private layoutKey = '';
  private layout: TextLayout | null = null;
  private meshes: THREE.Mesh[] = [];
  /** set when a font finishes loading */
  invalidate = () => (this.layoutKey = '');

  constructor() {
    this.deform.patch(this.material);
  }

  update(p: ParamValues, ctx: FrameCtx, data: Record<string, unknown>): void {
    const text = typeof data.text === 'string' ? data.text : 'DEMO';
    const fontKey = typeof data.fontAssetId === 'string' ? data.fontAssetId : 'default';
    const bevel = Math.max(0, f1(p, 'bevel', 0.02));
    const tracking = f1(p, 'tracking', 0.02);
    const lineHeight = f1(p, 'lineHeight', 1.2);
    const detail = Math.max(0, Math.min(6, Math.round(f1(p, 'detail', 0))));
    const smooth = detail > 0 ? Math.round(f1(p, 'smooth', 0) * 20) / 20 : 0;
    const key = `${fontKey}|${text}|${bevel.toFixed(3)}|${tracking.toFixed(4)}|${lineHeight.toFixed(3)}|${detail}|${smooth}`;
    if (key !== this.layoutKey) {
      const layout = layoutText(fontKey, text, bevel, tracking, lineHeight);
      if (layout) {
        this.layoutKey = key;
        this.layout = layout;
        for (const m of this.meshes) this.object.remove(m);
        this.meshes = layout.letters.map((l) => new THREE.Mesh(subdivided(l.geometry, detail, smooth, 1), this.material));
        for (const m of this.meshes) this.object.add(m);
      }
    }
    applyTransform(this.object, p);
    applyStandardMaterial(this.material, p);
    this.kit.update(p);
    const layout = this.layout;
    if (!layout) return;

    const depth = f1(p, 'depth', 0.25);
    const align = ALIGN[Math.round(f1(p, 'align', 1))] ?? 0.5;
    const reveal = f1(p, 'reveal', 1);
    const waveAmp = f1(p, 'waveAmp');
    const waveFreq = f1(p, 'waveFreq', 1);
    const waveSpeed = f1(p, 'waveSpeed', 2);
    const scatter = f1(p, 'scatter');
    const letterSpin = f1(p, 'letterSpin');
    const bounce = f1(p, 'beatBounce');
    const n = layout.letters.length;
    const lines = layout.lineWidths.length;
    const beatPulse = Math.pow(1 - (((ctx.beat % 1) + 1) % 1), 3);
    layout.letters.forEach((l, i) => {
      const m = this.meshes[i];
      // typewriter reveal: letters grow in one after another
      const k = Math.min(1, Math.max(0, reveal * n - i));
      const grow = 1 - Math.pow(1 - k, 3);
      m.visible = k > 0;
      const x = l.center.x - layout.lineWidths[l.line] * align;
      const y = l.center.y + ((lines - 1) * layout.lineHeight) / 2;
      const wave = waveAmp * Math.sin(x * waveFreq * Math.PI - ctx.local * waveSpeed);
      const sc = scatter;
      m.position.set(
        x + (rand(i, 1) - 0.5) * 6 * sc,
        y + wave + (rand(i, 2) - 0.5) * 6 * sc + bounce * beatPulse * (0.5 + rand(i, 7) * 0.5) * 0.3,
        (rand(i, 3) - 0.5) * 6 * sc,
      );
      m.rotation.set((rand(i, 4) - 0.5) * 6 * sc, (rand(i, 5) - 0.5) * 6 * sc + letterSpin * DEG, (rand(i, 6) - 0.5) * 6 * sc);
      m.scale.set(grow, grow, depth * Math.max(grow, 0.001));
      this.kit.apply(m, this.material);
    });
  }

  physicsParts(perLetter: boolean): THREE.Object3D[] {
    return perLetter && this.meshes.length ? this.meshes : [this.object];
  }

  dispose(): void {
    this.material.dispose();
    this.kit.dispose();
    // glyph geometries are cached and shared
  }
}

// ---------- model ----------

export interface ModelSource {
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
}

export class ModelRuntime implements ObjectRuntime {
  object = new THREE.Group();
  deform = new DeformProgram();
  private instance: THREE.Object3D | null = null;
  private source: ModelSource | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: THREE.AnimationAction[] = [];
  private motions: ReturnType<typeof modelMotions> = [];
  private materials: THREE.Material[] = [];
  /** meshes of the instance with their own (shaded) materials, for render-style switching */
  private meshes: { mesh: THREE.Mesh; shaded: THREE.Material | THREE.Material[]; original: THREE.BufferGeometry }[] = [];
  private kit = new StyleKit(this.deform);
  private fitScale = 1;
  private fitOffset = new THREE.Vector3();
  private inner = new THREE.Group();
  private subKey = '0|0';
  private reference = 1;

  constructor() {
    this.object.add(this.inner);
  }

  setSource(src: ModelSource | null): void {
    if (src === this.source) return;
    this.clearInstance();
    this.source = src;
    if (!src) return;
    const inst = cloneSkinned(src.scene);
    inst.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
        const c = m.clone();
        c.userData.authoredSide = m.side;
        this.deform.patch(c);
        this.materials.push(c);
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
      this.meshes.push({ mesh, shaded: mesh.material, original: mesh.geometry });
      mesh.frustumCulled = false; // deform/skinning can move vertices outside the bounds
    });
    // fit: about 2 units across, centred, standing on y = 0
    const box = new THREE.Box3().setFromObject(inst);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    this.fitScale = 2 / maxDim;
    this.reference = size.length() / 4;
    this.subKey = '0|0';
    const c = box.getCenter(new THREE.Vector3());
    this.fitOffset.set(-c.x, -box.min.y, -c.z);
    this.instance = inst;
    this.inner.add(inst);
    this.mixer = new THREE.AnimationMixer(inst);
    this.actions = src.animations.map((clip) => this.mixer!.clipAction(clip));
    this.motions = modelMotions(modelClipNames(src.animations));
  }

  update(p: ParamValues, ctx: FrameCtx): void {
    applyTransform(this.object, p);
    const detail = Math.max(0, Math.min(6, Math.round(f1(p, 'detail', 0))));
    const smooth = detail > 0 ? Math.round(f1(p, 'smooth', 0) * 20) / 20 : 0;
    if (`${detail}|${smooth}` !== this.subKey) {
      this.subKey = `${detail}|${smooth}`;
      this.instance?.updateMatrixWorld(true);
      for (const m of this.meshes) {
        // mesh-local units: scale the reference by how this mesh sits in the model
        const s = m.mesh.getWorldScale(new THREE.Vector3());
        const inst = this.instance?.getWorldScale(new THREE.Vector3()) ?? new THREE.Vector3(1, 1, 1);
        const rel = Math.max(1e-6, Math.max(s.x / inst.x, s.y / inst.y, s.z / inst.z));
        m.mesh.geometry = subdivided(m.original, detail, smooth, this.reference / rel);
      }
    }
    for (const m of this.materials) {
      applyStyleToShaded(m, p);
      if (m.userData.authoredOpacity === undefined) {
        m.userData.authoredOpacity = m.opacity;
        m.userData.authoredTransparent = m.transparent;
      }
      applyShading(m, p);
      m.side = sideOf(p, (m.userData.authoredSide as THREE.Side | undefined) ?? THREE.FrontSide, 3);
    }
    this.kit.update(p);
    for (const { mesh, shaded } of this.meshes) this.kit.apply(mesh, shaded);
    const fit = f1(p, 'fit', 1) >= 0.5;
    this.inner.scale.setScalar(fit ? this.fitScale : 1);
    this.inner.position.copy(fit ? this.fitOffset.clone().multiplyScalar(this.fitScale) : new THREE.Vector3());
    if (!this.mixer) return;
    const idx = Math.round(f1(p, 'animation')) - 1;
    const driven = this.motions.some(({ drive }) => f1(p, drive) >= 0.5);
    this.actions.forEach((a, i) => {
      const motion = this.motions[i];
      if (driven ? f1(p, motion.drive) < 0.5 : i !== idx) {
        a.stop();
        return;
      }
      if (!a.isScheduled()) a.play();
      a.enabled = true;
      const duration = a.getClip().duration;
      if (driven) {
        a.time = THREE.MathUtils.clamp(f1(p, motion.progress), 0, 1) * duration;
        return;
      }
      const dur = duration || 1;
      const time = f1(p, 'manualTime') >= 0.5 ? f1(p, 'animTime') : (ctx.local - f1(p, 'animOffset')) * f1(p, 'animSpeed', 1);
      a.time = f1(p, 'animLoop', 1) >= 0.5 ? ((time % dur) + dur) % dur : Math.min(dur, Math.max(0, time));
    });
    this.mixer.update(0);
  }

  private clearInstance() {
    if (this.instance) this.inner.remove(this.instance);
    this.mixer?.stopAllAction();
    for (const m of this.materials) {
      this.deform.release(m);
      m.dispose();
    }
    this.materials = [];
    this.meshes = [];
    this.instance = null;
    this.mixer = null;
    this.actions = [];
    this.motions = [];
  }

  dispose(): void {
    this.clearInstance();
    this.kit.dispose();
  }
}

// ---------- light ----------

export class LightRuntime implements ObjectRuntime {
  object = new THREE.Group();
  private light: THREE.Light | null = null;
  private type = -1;
  private target = new THREE.Object3D();

  constructor() {
    this.object.add(this.target);
  }

  update(p: ParamValues): void {
    const type = Math.round(f1(p, 'lightType'));
    if (type !== this.type) {
      if (this.light) {
        this.object.remove(this.light);
        this.light.dispose();
      }
      this.light =
        type === 1 ? new THREE.PointLight() : type === 2 ? new THREE.SpotLight() : type === 3 ? new THREE.AmbientLight() : type === 4 ? new THREE.HemisphereLight() : new THREE.DirectionalLight();
      if (this.light instanceof THREE.DirectionalLight || this.light instanceof THREE.SpotLight) this.light.target = this.target;
      this.object.add(this.light);
      this.type = type;
    }
    const l = this.light!;
    l.color.fromArray(v3(p, 'color', [1, 1, 1]));
    l.intensity = f1(p, 'intensity', 1);
    if (!(l instanceof THREE.HemisphereLight) && !(l instanceof THREE.AmbientLight)) l.position.fromArray(v3(p, 'position'));
    this.target.position.fromArray(v3(p, 'target'));
    if (l instanceof THREE.PointLight || l instanceof THREE.SpotLight) {
      l.distance = f1(p, 'distance');
      l.decay = 2;
    }
    if (l instanceof THREE.SpotLight) {
      l.angle = f1(p, 'angle', 30) * DEG;
      l.penumbra = 0.4;
    }
    if (l instanceof THREE.HemisphereLight) l.groundColor.fromArray(v3(p, 'groundColor', [0.1, 0.1, 0.1]));
  }

  dispose(): void {
    this.light?.dispose();
  }
}

// ---------- camera ----------

/** A path the camera can follow (a Spline node's curve). */
interface CurveLike {
  curve: THREE.Curve<THREE.Vector3>;
  closed: boolean;
}

export class CameraRuntime {
  camera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);

  update(p: ParamValues, ctx: FrameCtx, aspect: number, paths?: { path: CurveLike | null; target: CurveLike | null }): THREE.PerspectiveCamera {
    const cam = this.camera;
    let pos = v3(p, 'position', [0, 1, 5]);
    let tg = v3(p, 'target');
    const path = paths?.path?.curve;
    const progress = THREE.MathUtils.clamp(f1(p, 'progress'), 0, 1);
    const ahead = f1(p, 'lookAhead', 0.02);
    if (path) {
      // fly along the path; "path offset" is right / up / forward relative to the direction of travel
      const at = path.getPointAt(progress);
      const fwd = path.getTangentAt(progress).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
      if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
      right.normalize();
      const up = new THREE.Vector3().crossVectors(right, fwd);
      const o = v3(p, 'pathOffset', [0, 0, 0]);
      at.addScaledVector(right, o[0]).addScaledVector(up, o[1]).addScaledVector(fwd, o[2]);
      pos = at.toArray();
      if (!paths?.target && ahead > 0) {
        const closed = paths!.path!.closed;
        const u = closed ? (progress + ahead) % 1 : Math.min(1, progress + ahead);
        const look = u > progress || closed ? path.getPointAt(u) : at.clone().add(fwd);
        look.addScaledVector(right, o[0]).addScaledVector(up, o[1]);
        tg = look.toArray();
      }
    }
    const tpath = paths?.target?.curve;
    if (tpath) tg = tpath.getPointAt(THREE.MathUtils.clamp(progress + (path ? ahead : 0), 0, 1)).toArray();
    const shake = f1(p, 'shake');
    const sp = f1(p, 'shakeSpeed', 3);
    const n = (k: number) => Math.sin(ctx.t * sp * (1 + k * 0.37) + k * 1.7) * 0.6 + Math.sin(ctx.t * sp * (2.13 + k * 0.21) + k) * 0.4;
    cam.position.set(pos[0] + n(1) * shake * 0.3, pos[1] + n(2) * shake * 0.3, pos[2] + n(3) * shake * 0.3);
    cam.up.set(0, 1, 0);
    cam.lookAt(tg[0] + n(4) * shake * 0.2, tg[1] + n(5) * shake * 0.2, tg[2]);
    cam.rotateZ(f1(p, 'roll') * DEG);
    cam.fov = f1(p, 'fov', 45);
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    return cam;
  }
}
