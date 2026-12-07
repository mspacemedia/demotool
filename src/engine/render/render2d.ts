// Render 2D: draws a list of 2D shapes (shape2d/) with an orthographic camera into a multisampled target, then
// puts the result over the background. Shapes with the same geometry that follow each other (a Duplicator's
// copies) draw as one instanced batch: fills first, then strokes. Colours are used as picked (no tone mapping),
// so a 2D design looks exactly like its colour swatches.
import * as THREE from 'three';
import type { ParamValues } from '../project';
import { fillTriangles, strokeTriangles, triangleGeometry } from '../shape2d/tess';
import type { Paint, Shape2, StrokeStyle } from '../shape2d/types';
import { fullscreenMaterial, type FullscreenPass, makeTarget, PingPong } from './passes';

/** Height of the 2D world in reference pixels (the frame is 1080 tall; its width follows the aspect). */
export const WORLD_HEIGHT = 1080;

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vn = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

const VERT = `
in vec3 position;
in vec3 iRow0;
in vec3 iRow1;
in vec4 iColA;
in vec4 iColB;
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
out vec2 vLocal;
out vec4 vA;
out vec4 vB;
void main() {
  vec3 q = vec3(position.xy, 1.0);
  vec2 p = vec2(dot(iRow0, q), dot(iRow1, q));
  vLocal = position.xy;
  vA = iColA;
  vB = iColB;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
in vec2 vLocal;
in vec4 vA;
in vec4 vB;
uniform int uKind;   // 0 solid, 1 linear, 2 radial
uniform vec2 uFrom;
uniform vec2 uTo;
out vec4 outColor;
void main() {
  vec4 c = vA;
  if (uKind == 1) {
    vec2 d = uTo - uFrom;
    c = mix(vA, vB, clamp(dot(vLocal - uFrom, d) / max(dot(d, d), 1e-6), 0.0, 1.0));
  } else if (uKind == 2) {
    c = mix(vA, vB, clamp(length(vLocal - uFrom) / max(length(uTo - uFrom), 1e-6), 0.0, 1.0));
  }
  outColor = vec4(c.rgb * c.a, c.a); // premultiplied
}`;

const COMPOSITE = `
uniform sampler2D tShapes;
uniform sampler2D tBg;
uniform bool useBg;
uniform bool uTransparent;
uniform vec3 bgColor;
void main() {
  vec4 s = texture(tShapes, vUv);
  float a = clamp(s.a, 0.0, 1.0);
  if (uTransparent && !useBg) {
    // straight colour with coverage as alpha, for Merge and masks downstream
    outColor = a > 0.0 ? vec4(s.rgb / a, a) : vec4(0.0);
    return;
  }
  vec3 bg = useBg ? texture(tBg, vUv).rgb : bgColor;
  outColor = vec4(bg * (1.0 - a) + s.rgb, a);
}`;

/** Blend factors for premultiplied colour, per BLENDS_2D entry. */
function setBlend(m: THREE.RawShaderMaterial, mode: number): void {
  m.blending = THREE.CustomBlending;
  m.blendEquation = mode === 4 ? THREE.ReverseSubtractEquation : THREE.AddEquation;
  m.blendSrc = mode === 3 ? THREE.DstColorFactor : THREE.OneFactor;
  m.blendDst = mode === 1 || mode === 4 ? THREE.OneFactor : mode === 2 ? THREE.OneMinusSrcColorFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendEquationAlpha = THREE.AddEquation;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
}

interface Batch {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  rows0: THREE.InstancedBufferAttribute;
  rows1: THREE.InstancedBufferAttribute;
  colA: THREE.InstancedBufferAttribute;
  colB: THREE.InstancedBufferAttribute;
  capacity: number;
}

interface CachedGeometry {
  geometry: THREE.BufferGeometry;
  frame: number;
}

const strokeKey = (s: StrokeStyle) => `${s.width}|${s.join}|${s.cap}|${s.dash}|${s.gap}|${s.offset}`;
const paintKey = (p: Paint) => (p.kind === 0 ? '0' : `${p.kind}|${p.from}|${p.to}`);

export class Render2DRuntime {
  readonly pp: PingPong;
  private msaa: THREE.WebGLRenderTarget;
  private samples: number;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private geometries = new Map<string, CachedGeometry>();
  private batches: Batch[] = [];
  private frame = 0;
  private composite = fullscreenMaterial(COMPOSITE, {
    tShapes: { value: null },
    tBg: { value: null },
    useBg: { value: false },
    uTransparent: { value: false },
    bgColor: { value: new THREE.Vector3() },
  });
  /** the camera of the last render: Render 2D space -> clip space (for the editor's 2D gizmos) */
  lastView = new THREE.Matrix4();

  constructor(private w: number, private h: number, samples = 4) {
    this.pp = new PingPong(w, h);
    this.samples = samples;
    this.msaa = makeTarget(w, h, { samples });
  }

  setSize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.pp.setSize(w, h);
    this.msaa.setSize(w, h);
  }

  private setSamples(n: number): void {
    if (n === this.samples) return;
    this.samples = n;
    this.msaa.dispose();
    this.msaa = makeTarget(this.w, this.h, { samples: n });
  }

  /** Fill or stroke triangles of a shape, cached across frames (unused ones are dropped after a while). */
  private geometry(s: Shape2, stroke: boolean): THREE.BufferGeometry | null {
    const key = stroke ? `S|${s.key}|${strokeKey(s.strokeStyle)}` : `F|${s.key}`;
    let g = this.geometries.get(key);
    if (!g) {
      const tris = stroke ? strokeTriangles(s.paths, s.strokeStyle) : fillTriangles(s.paths);
      g = { geometry: triangleGeometry(tris), frame: this.frame };
      this.geometries.set(key, g);
    }
    g.frame = this.frame;
    return g.geometry.getAttribute('position').count ? g.geometry : null;
  }

  private batch(i: number, count: number): Batch {
    let b = this.batches[i];
    if (!b || b.capacity < count) {
      if (b) {
        this.scene.remove(b.mesh);
        b.mesh.geometry.dispose();
        b.mesh.material.dispose();
      }
      const capacity = Math.max(16, 1 << Math.ceil(Math.log2(Math.max(1, count))));
      const geo = new THREE.InstancedBufferGeometry();
      const attr = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(THREE.DynamicDrawUsage);
      const rows0 = attr(3), rows1 = attr(3), colA = attr(4), colB = attr(4);
      geo.setAttribute('iRow0', rows0);
      geo.setAttribute('iRow1', rows1);
      geo.setAttribute('iColA', colA);
      geo.setAttribute('iColB', colB);
      const mat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { uKind: { value: 0 }, uFrom: { value: new THREE.Vector2() }, uTo: { value: new THREE.Vector2() } },
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      b = { mesh, rows0, rows1, colA, colB, capacity };
      this.batches[i] = b;
    }
    return b;
  }

  /** Draw the shapes (in order: later ones on top) and return the picture. */
  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, shapes: Shape2[], p: ParamValues, background: THREE.Texture | null): THREE.Texture {
    this.frame++;
    const aa = Math.round(f1(p, 'antialias', 1));
    this.setSamples(Math.min(aa === 0 ? 0 : aa === 1 ? 4 : 8, renderer.capabilities.maxSamples));

    // camera: 1080 reference pixels tall, panned, zoomed and rolled
    const zoom = Math.max(1e-3, f1(p, 'camZoom', 1));
    const hh = WORLD_HEIGHT / 2 / zoom;
    const hw = hh * (this.w / this.h);
    const cam = this.camera;
    cam.left = -hw;
    cam.right = hw;
    cam.top = hh;
    cam.bottom = -hh;
    cam.updateProjectionMatrix();
    const pan = vn(p, 'camPosition', [0, 0]);
    cam.position.set(pan[0], pan[1], 0);
    cam.rotation.set(0, 0, (f1(p, 'camRotation') * Math.PI) / 180);
    cam.updateMatrixWorld(true);
    this.lastView.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    // runs of consecutive shapes that share geometry, paints' layout and blend draw as one batch each
    let used = 0;
    const visible = shapes.filter((s) => s.opacity > 0 && (s.fill || s.stroke));
    let i = 0;
    let order = 0;
    while (i < visible.length) {
      const s0 = visible[i];
      const runKey = `${s0.key}|${s0.blend}|${s0.fill ? paintKey(s0.fill) : '-'}|${s0.stroke ? paintKey(s0.stroke) + strokeKey(s0.strokeStyle) : '-'}`;
      let j = i + 1;
      while (j < visible.length) {
        const s = visible[j];
        if (`${s.key}|${s.blend}|${s.fill ? paintKey(s.fill) : '-'}|${s.stroke ? paintKey(s.stroke) + strokeKey(s.strokeStyle) : '-'}` !== runKey) break;
        j++;
      }
      const run = visible.slice(i, j);
      for (const stroke of [false, true]) {
        const paint = stroke ? s0.stroke : s0.fill;
        if (!paint) continue;
        const geo = this.geometry(s0, stroke);
        if (!geo) continue;
        const b = this.batch(used++, run.length);
        const ig = b.mesh.geometry;
        if (ig.getAttribute('position') !== geo.getAttribute('position')) {
          ig.setAttribute('position', geo.getAttribute('position'));
          ig.setIndex(geo.getIndex());
        }
        for (let k = 0; k < run.length; k++) {
          const s = run[k];
          const pt = (stroke ? s.stroke : s.fill)!;
          const m = s.xf;
          b.rows0.setXYZ(k, m[0], m[2], m[4]);
          b.rows1.setXYZ(k, m[1], m[3], m[5]);
          b.colA.setXYZW(k, pt.a[0], pt.a[1], pt.a[2], pt.a[3] * s.opacity);
          b.colB.setXYZW(k, pt.b[0], pt.b[1], pt.b[2], pt.b[3] * s.opacity);
        }
        for (const a of [b.rows0, b.rows1, b.colA, b.colB]) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, run.length * a.itemSize);
          a.needsUpdate = true;
        }
        ig.instanceCount = run.length;
        const u = b.mesh.material.uniforms;
        u.uKind.value = paint.kind;
        (u.uFrom.value as THREE.Vector2).set(paint.from[0], paint.from[1]);
        (u.uTo.value as THREE.Vector2).set(paint.to[0], paint.to[1]);
        setBlend(b.mesh.material, s0.blend);
        b.mesh.renderOrder = order++;
        if (b.mesh.parent !== this.scene) this.scene.add(b.mesh);
      }
      i = j;
    }
    // unused batches leave the scene (kept for reuse)
    for (let k = used; k < this.batches.length; k++) if (this.batches[k].mesh.parent) this.scene.remove(this.batches[k].mesh);
    // forget geometries not drawn for a while
    if (this.frame % 120 === 0)
      for (const [k, g] of this.geometries)
        if (this.frame - g.frame > 240) {
          g.geometry.dispose();
          this.geometries.delete(k);
        }

    renderer.setRenderTarget(this.msaa);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene, cam);
    renderer.setClearColor(0x000000, 1);

    const u = this.composite.uniforms;
    u.tShapes.value = this.msaa.texture;
    u.tBg.value = background;
    u.useBg.value = !!background;
    u.uTransparent.value = f1(p, 'transparent') >= 0.5;
    (u.bgColor.value as THREE.Vector3).fromArray(vn(p, 'background', [0, 0, 0]));
    pass.render(renderer, this.composite, this.pp.write);
    this.pp.swap();
    return this.pp.read.texture;
  }

  dispose(): void {
    this.pp.dispose();
    this.msaa.dispose();
    this.composite.dispose();
    for (const b of this.batches) {
      b.mesh.geometry.dispose();
      b.mesh.material.dispose();
    }
    for (const g of this.geometries.values()) g.geometry.dispose();
    this.batches = [];
    this.geometries.clear();
  }
}
