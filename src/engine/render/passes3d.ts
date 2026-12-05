import * as THREE from 'three';
import { fullscreenMaterial, type FullscreenPass } from './passes';
import type { DeformProgram } from './shaderProgram';
import { isSurfaceMesh, OutlineSegments } from './outline';

/*
 * Extra outputs of a Render 3D, each drawn only when something is wired to it:
 *   depth    r = distance from the camera plane (scene units), g = world height (y), b = depth 0..1 of the camera
 *            range, a = 1 on objects / 0 on the background
 *   normal   view-space normal * 0.5 + 0.5 (rebuilt from depth), a = 1 on objects
 *   id       r = the object's matte ID / 255 (0 = background), nearest filtering
 *   emission what glows: emissive colours of lit materials and the unlit glow of particles and lines, black elsewhere
 *   motion   rg = screen motion in UV units per second (from the camera and whole-object movement), a = 1 on objects
 * Depth and normal come from the main render's own depth buffer, so deforms, skinning and morphs match exactly.
 * The other three re-render the scene with per-mesh pass materials that run the node's vertex deform too.
 */

export type AuxPort = 'depth' | 'normal' | 'id' | 'emission' | 'motion';
export const AUX_PORTS: AuxPort[] = ['depth', 'normal', 'id', 'emission', 'motion'];

const DEPTH_FS = `
uniform sampler2D tDepth;
uniform mat4 projInv;
uniform mat4 viewInv;
uniform float far;
vec3 viewPos(vec2 uv, float d) {
  vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
void main() {
  float d = texture(tDepth, vUv).x;
  if (d >= 1.0) { outColor = vec4(far, 0.0, 1.0, 0.0); return; }
  vec3 vp = viewPos(vUv, d);
  vec3 wp = (viewInv * vec4(vp, 1.0)).xyz;
  outColor = vec4(-vp.z, wp.y, clamp(-vp.z / far, 0.0, 1.0), 1.0);
}
`;

const NORMAL_FS = `
uniform sampler2D tDepth;
uniform mat4 projInv;
uniform vec2 texel;
vec3 viewPos(vec2 uv) {
  float d = texture(tDepth, uv).x;
  vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
void main() {
  float d = texture(tDepth, vUv).x;
  if (d >= 1.0) { outColor = vec4(0.5, 0.5, 1.0, 0.0); return; }
  vec3 c = viewPos(vUv);
  // the neighbour on the same surface (smaller depth step) on each axis, so edges stay clean
  vec3 l = viewPos(vUv - vec2(texel.x, 0.0)), r = viewPos(vUv + vec2(texel.x, 0.0));
  vec3 b = viewPos(vUv - vec2(0.0, texel.y)), t = viewPos(vUv + vec2(0.0, texel.y));
  vec3 dx = abs(r.z - c.z) < abs(c.z - l.z) ? r - c : c - l;
  vec3 dy = abs(t.z - c.z) < abs(c.z - b.z) ? t - c : c - b;
  vec3 n = normalize(cross(dx, dy));
  outColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

const PASS_VS = `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform mat4 prevModel;
uniform mat4 prevViewProj;
varying vec4 vCur;
varying vec4 vPrev;
varying vec2 vUv0;
void main() {
  vUv0 = uv;
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vCur = gl_Position;
  vec4 pp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  pp = instanceMatrix * pp;
  #endif
  vPrev = prevViewProj * prevModel * pp;
}
`;

const ID_FS = `
uniform float uId;
void main() { gl_FragColor = vec4(uId / 255.0, 0.0, 0.0, 1.0); }
`;

const EMISSION_FS = `
uniform vec3 uEmissive;
uniform sampler2D uEmissiveMap;
uniform float uUseMap;
varying vec2 vUv0;
void main() {
  vec3 e = uEmissive;
  if (uUseMap > 0.5) e *= texture2D(uEmissiveMap, vUv0).rgb;
  gl_FragColor = vec4(e, 1.0);
}
`;

const MOTION_FS = `
uniform float uInvDt;
varying vec4 vCur;
varying vec4 vPrev;
void main() {
  vec2 v = (vCur.xy / vCur.w - vPrev.xy / vPrev.w) * 0.5 * uInvDt;
  gl_FragColor = vec4(v, 0.0, 1.0);
}
`;

type PassKind = 'id' | 'emission' | 'motion';
const PASS_FS: Record<PassKind, string> = { id: ID_FS, emission: EMISSION_FS, motion: MOTION_FS };

const auxTarget = (w: number, h: number, kind: AuxPort) =>
  new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: kind === 'id' ? THREE.UnsignedByteType : THREE.HalfFloatType,
    depthBuffer: kind === 'id' || kind === 'emission' || kind === 'motion',
    minFilter: kind === 'id' ? THREE.NearestFilter : THREE.LinearFilter,
    magFilter: kind === 'id' ? THREE.NearestFilter : THREE.LinearFilter,
    generateMipmaps: false,
  });

export interface PassObjectInfo {
  /** matte ID of the node this mesh belongs to */
  matteId: number;
  deform?: DeformProgram;
}

export class Render3DPasses {
  private targets = new Map<AuxPort, THREE.WebGLRenderTarget>();
  private depthMat = fullscreenMaterial(DEPTH_FS, { tDepth: { value: null }, projInv: { value: new THREE.Matrix4() }, viewInv: { value: new THREE.Matrix4() }, far: { value: 100 } });
  private normalMat = fullscreenMaterial(NORMAL_FS, { tDepth: { value: null }, projInv: { value: new THREE.Matrix4() }, texel: { value: new THREE.Vector2() } });
  private passMats = new WeakMap<THREE.Object3D, Partial<Record<PassKind, THREE.ShaderMaterial>>>();
  private allMats = new Map<THREE.ShaderMaterial, DeformProgram | undefined>();
  // motion: matrices of the last frame drawn (prev) and of the one before it (before), with their times;
  // a redraw at the same time (paused editor) compares with 'before', so the blur doesn't vanish when paused
  private mats = new WeakMap<THREE.Object3D, { prev: THREE.Matrix4; before: THREE.Matrix4 }>();
  private cam = { prev: new THREE.Matrix4(), before: new THREE.Matrix4() };
  private prevT = Number.NaN;
  private beforeT = Number.NaN;
  private width = 1;
  private height = 1;

  setSize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    for (const t of this.targets.values()) t.setSize(Math.max(1, w), Math.max(1, h));
  }

  private target(kind: AuxPort): THREE.WebGLRenderTarget {
    let t = this.targets.get(kind);
    if (!t) this.targets.set(kind, (t = auxTarget(this.width, this.height, kind)));
    return t;
  }

  /** depth / normal from the main render's depth texture */
  fromDepth(renderer: THREE.WebGLRenderer, pass: FullscreenPass, kind: 'depth' | 'normal', depth: THREE.DepthTexture, camera: THREE.Camera): THREE.Texture {
    const t = this.target(kind);
    if (kind === 'depth') {
      const u = this.depthMat.uniforms;
      u.tDepth.value = depth;
      (u.projInv.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.viewInv.value as THREE.Matrix4).copy(camera.matrixWorld);
      u.far.value = (camera as THREE.PerspectiveCamera).far ?? 100;
      pass.render(renderer, this.depthMat, t);
    } else {
      const u = this.normalMat.uniforms;
      u.tDepth.value = depth;
      (u.projInv.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.texel.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      pass.render(renderer, this.normalMat, t);
    }
    return t.texture;
  }

  private material(obj: THREE.Object3D, kind: PassKind, deform: DeformProgram | undefined): THREE.ShaderMaterial {
    let set = this.passMats.get(obj);
    if (!set) this.passMats.set(obj, (set = {}));
    let m = set[kind];
    if (!m) {
      m = new THREE.ShaderMaterial({
        vertexShader: PASS_VS,
        fragmentShader: PASS_FS[kind],
        uniforms: {
          uId: { value: 0 },
          uEmissive: { value: new THREE.Color() },
          uEmissiveMap: { value: null },
          uUseMap: { value: 0 },
          uInvDt: { value: 0 },
          prevModel: { value: new THREE.Matrix4() },
          prevViewProj: { value: new THREE.Matrix4() },
        },
      });
      if (deform) deform.patchPass(m, kind);
      set[kind] = m;
      this.allMats.set(m, deform);
    }
    return m;
  }

  /**
   * Re-render the scene into one of the per-mesh passes. `info(mesh)` gives the matte ID and deform of the node a
   * mesh belongs to. Non-mesh objects (particles, lines) keep their own material in the emission pass (they glow)
   * and are hidden in the others.
   */
  renderObjects(renderer: THREE.WebGLRenderer, kind: PassKind, scene: THREE.Scene, camera: THREE.Camera, t: number, info: (o: THREE.Object3D) => PassObjectInfo): THREE.Texture {
    const target = this.target(kind);
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const hidden: THREE.Object3D[] = [];
    const bg = scene.background;
    const fog = scene.fog;
    scene.background = null;
    scene.fog = null;
    camera.updateMatrixWorld();
    const viewProj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // motion is measured against the previous frame drawn; after a jump (or the first frame) it is zero
    const redraw = Math.abs(t - this.prevT) < 1e-6;
    const refT = redraw ? this.beforeT : this.prevT;
    const dt = t - refT;
    const continuous = kind === 'motion' && dt > 1e-4 && dt < 0.25;
    const ref = (m: { prev: THREE.Matrix4; before: THREE.Matrix4 }) => (redraw ? m.before : m.prev);
    scene.traverse((o) => {
      if (!o.visible) return;
      if (!isSurfaceMesh(o)) {
        if (kind !== 'emission' && (o instanceof OutlineSegments || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite)) {
          hidden.push(o);
          o.visible = false;
        }
        return;
      }
      const mesh = o;
      const own = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
      // Keep outline parents in the emission pass so their strokes render and hidden-line fills still occlude.
      if (!own.colorWrite) {
        if (kind !== 'emission') (hidden.push(o), (o.visible = false));
        return;
      }
      // unlit meshes (particles, hidden-line fills) glow as they are: their own material keeps instance colours
      if (kind === 'emission' && own.type === 'MeshBasicMaterial') return;
      const inf = info(o);
      const m = this.material(o, kind, inf.deform);
      const u = m.uniforms;
      if (kind === 'id') u.uId.value = inf.matteId;
      else if (kind === 'emission') {
        const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
        const col = u.uEmissive.value as THREE.Color;
        if (src.emissive) col.copy(src.emissive).multiplyScalar(src.emissiveIntensity ?? 1);
        else col.setRGB(0, 0, 0);
        u.uEmissiveMap.value = src.emissiveMap ?? null;
        u.uUseMap.value = src.emissiveMap ? 1 : 0;
      } else {
        const rec = this.mats.get(o);
        (u.prevModel.value as THREE.Matrix4).copy(continuous && rec ? ref(rec) : o.matrixWorld);
        (u.prevViewProj.value as THREE.Matrix4).copy(continuous ? ref(this.cam) : viewProj);
        u.uInvDt.value = continuous ? 1 / dt : 0;
      }
      m.side = own.side;
      swapped.push([mesh, mesh.material]);
      mesh.material = m;
    });
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setClearColor(0x000000, 1);
    for (const [mesh, mat] of swapped) mesh.material = mat;
    for (const o of hidden) o.visible = true;
    scene.background = bg;
    scene.fog = fog;
    if (kind === 'motion' && !redraw) {
      for (const [mesh] of swapped) {
        let rec = this.mats.get(mesh);
        if (!rec) this.mats.set(mesh, (rec = { prev: mesh.matrixWorld.clone(), before: mesh.matrixWorld.clone() }));
        rec.before.copy(rec.prev);
        rec.prev.copy(mesh.matrixWorld);
      }
      this.cam.before.copy(this.cam.prev);
      this.cam.prev.copy(viewProj);
      this.beforeT = this.prevT;
      this.prevT = t;
    }
    return target.texture;
  }

  dispose(): void {
    for (const t of this.targets.values()) t.dispose();
    this.targets.clear();
    for (const [m, deform] of this.allMats) (deform?.release(m), m.dispose());
    this.allMats.clear();
    this.depthMat.dispose();
    this.normalMat.dispose();
  }
}
