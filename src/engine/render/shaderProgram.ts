import * as THREE from 'three';
import { buildDeformInjection, buildDeformTest } from '../deformCode';
import { buildFragment, FULLSCREEN_VERTEX, parseInfoLog, parseUniforms, type ShaderError, type UniformDecl } from '../shaders/glsl';

export interface CompileResult {
  ok: boolean;
  errors: ShaderError[];
}

/** Compile a shader directly with GL to get a clean info log before handing it to three. */
export function testCompile(gl: WebGL2RenderingContext, source: string, type: number = gl.FRAGMENT_SHADER): string | null {
  const sh = gl.createShader(type);
  if (!sh) return 'Could not create shader';
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  const ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS);
  const log = ok ? null : gl.getShaderInfoLog(sh) || 'Unknown compile error';
  gl.deleteShader(sh);
  return log;
}

const stripVersion = (src: string) => src.replace(/^#version 300 es\n/, '');

function uniformValue(size: number): THREE.IUniform['value'] {
  return size === 1 ? 0 : size === 2 ? new THREE.Vector2() : size === 3 ? new THREE.Vector3() : new THREE.Vector4();
}

export function setUniform(u: THREE.IUniform | undefined, v: number[]): void {
  if (!u) return;
  if (typeof u.value === 'number') u.value = v[0] ?? 0;
  else if (u.value && 'fromArray' in u.value) u.value.fromArray(v);
}

/** A hot-reloadable fullscreen shader: keeps the last good material when new code fails to compile. */
export class ShaderProgram {
  material: THREE.RawShaderMaterial | null = null;
  decls: UniformDecl[] = [];
  private code: string | null = null;
  /** the code reads the stereo waveform texture */
  usesStereo = false;
  lastResult: CompileResult = { ok: true, errors: [] };

  /** Returns a result only when the code changed (and was recompiled). */
  update(gl: WebGL2RenderingContext, code: string): CompileResult | null {
    if (code === this.code) return null;
    this.code = code;
    this.usesStereo = /\buStereo\b/.test(code);
    const built = buildFragment(code);
    const log = testCompile(gl, built.source);
    if (log) {
      this.lastResult = { ok: false, errors: parseInfoLog(log, built.lineMap) };
      return this.lastResult;
    }
    const decls = parseUniforms(code);
    const uniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uLocalTime: { value: 0 },
      uShaderTime: { value: 0 },
      uBeat: { value: 0 },
      uResolution: { value: new THREE.Vector2() },
      uFFT: { value: new THREE.Vector4() },
      uPrev: { value: null },
      uStereo: { value: null },
      uTimeDelta: { value: 1 / 60 },
      uFrame: { value: 0 },
      uDate: { value: new THREE.Vector4() },
      uMouse: { value: new THREE.Vector4() },
      uSampleRate: { value: 44100 },
      uHit: { value: 0 },
      uHistory: { value: null },
      uHistoryHead: { value: 0 },
      uHistoryCount: { value: 1 },
      uSimDisplay: { value: 0 },
      iChannel0: { value: null },
      iChannel1: { value: null },
      iChannel2: { value: null },
      iChannel3: { value: null },
      iChannelResolution: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
    };
    for (const d of decls) uniforms[d.name] = { value: uniformValue(d.size) };
    this.material?.dispose();
    this.material = new THREE.RawShaderMaterial({
      // three prepends '#version 300 es' + its own defines, so strip ours (it was only needed for testCompile)
      glslVersion: THREE.GLSL3,
      vertexShader: stripVersion(FULLSCREEN_VERTEX),
      fragmentShader: stripVersion(built.source),
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.decls = decls;
    this.lastResult = { ok: true, errors: [] };
    return this.lastResult;
  }

  setParam(name: string, v: number[]): void {
    setUniform(this.material?.uniforms[name], v);
  }

  dispose(): void {
    this.material?.dispose();
    this.material = null;
    this.code = null;
  }
}

// Image map: runs after the normal is known and before lighting (lit materials only; basic ones skip it).
const IMAGE_MAP_PARS = `
uniform sampler2D uImg;
uniform float uImgOn;
uniform int uImgMode;
uniform float uImgAmount;
uniform float uImgGlow;
uniform vec4 uImgXform;
uniform float uImgRefract;
uniform vec2 uViewSize;
vec3 dtImgColor = vec3(0.0);
float dtImgMix = 0.0;
`;
const IMAGE_MAP_FRAGMENT = `
if (uImgOn > 0.5) {
  vec2 dtScreen = gl_FragCoord.xy / uViewSize;
  vec2 dtUv;
  if (uImgMode == 0) dtUv = vUv;                                          // UV: the object's own texture coordinates
  else if (uImgMode == 1) dtUv = dtScreen;                                // Screen: a window onto the image
  else if (uImgMode == 2) dtUv = dtScreen - normal.xy * uImgRefract;      // Refract: glass bends what is behind
  else dtUv = normal.xy * (0.5 + uImgRefract) + 0.5;                      // Reflect: chrome / matcap
  dtUv = (dtUv - 0.5) * uImgXform.xy + 0.5 + uImgXform.zw;
  vec3 dtImg = pow(max(texture(uImg, dtUv).rgb, 0.0), vec3(2.2));      // image is display-encoded; lighting is linear
  diffuseColor.rgb = mix(diffuseColor.rgb, dtImg, uImgAmount);   // painted on: lit like the material
  dtImgColor = dtImg;
  dtImgMix = uImgAmount * uImgGlow;                                   // glow: replaces the shading at the end
}
`;
// Shading models (the 'shading' param): applied to the lit result of standard materials only, so lines and fills
// keep their own colour. Branches on uniforms, so animating the mode never recompiles.
const SHADING_PARS = `
uniform int uShade;
uniform float uToonSteps;
uniform vec4 uRim;
uniform float uRimPow;
// flat colour: the picked colour is display (sRGB) encoded, lighting is linear, so decode it to come out exactly as picked
vec3 dtSrgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
`;
const SHADING_OUTPUT = `
#ifdef STANDARD
{
  if (uShade == 1) outgoingLight = diffuseColor.rgb + totalEmissiveRadiance;           // flat colour, unlit
  else if (uShade == 3) {
    // toon: light level relative to the base colour, rounded into bands
    float dtBase = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
    float dtL = dot(outgoingLight - totalEmissiveRadiance, vec3(0.2126, 0.7152, 0.0722)) / dtBase;
    float dtN = max(uToonSteps, 2.0);
    float dtQ = clamp(floor(dtL * (dtN - 1.0) + 0.5) / (dtN - 1.0), 0.0, 1.5);
    outgoingLight = diffuseColor.rgb * max(dtQ, 0.12) + totalEmissiveRadiance;
  } else if (uShade == 4) outgoingLight = pow(normalize(normal) * 0.5 + 0.5, vec3(2.2)); // view-space normal
  if (uRim.w > 0.0) {
    float dtF = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
    outgoingLight += uRim.rgb * uRim.w * pow(dtF, uRimPow);
  }
}
#endif
`;
const IMAGE_MAP_OUTPUT = `outgoingLight = mix(outgoingLight, dtImgColor, dtImgMix);
if (uMirror > 0.0 && vDtMirror.w > 0.0) {
  // planar mirror: the scene rendered from the mirrored camera (render/mirror.ts), blurred via its mips by roughness.
  // Metal tints the reflection with its colour; other surfaces reflect more at glancing angles (Fresnel).
  float dtRough = 0.0, dtMetal = 0.0, dtFres = 0.0;
  vec3 dtBase = vec3(1.0);
#ifdef STANDARD
  dtRough = roughnessFactor;
  dtMetal = metalnessFactor;
  dtBase = diffuseColor.rgb;
  dtFres = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 5.0);
#endif
  // alpha = something was reflected there (empty sky leaves the surface as it is, so a background image still shows)
  vec4 dtRefl = textureLod(uMirrorTex, vDtMirror.xy / vDtMirror.w, dtRough * 6.0);
  vec3 dtTint = mix(vec3(1.0), dtBase, dtMetal);
  float dtW = uMirror * mix(mix(uMirror, 1.0, dtFres), 1.0, dtMetal) * clamp(dtRefl.a, 0.0, 1.0);
  outgoingLight = mix(outgoingLight, dtRefl.rgb / max(dtRefl.a, 1e-3) * dtTint, dtW);
}`;
// planar mirror (Material "mirror" param): projective coordinates into the mirrored render
const MIRROR_PARS_VERTEX = `
uniform mat4 uMirrorMat;
varying vec4 vDtMirror;
`;
const MIRROR_PARS_FRAGMENT = `
uniform sampler2D uMirrorTex;
uniform float uMirror;
varying vec4 vDtMirror;
`;

/**
 * Vertex deform code shared by all materials of one node. Materials are patched via onBeforeCompile;
 * uniform objects are shared, so per-frame updates reach every material without recompiling.
 */
/** The deform a material was patched with (Render 3D passes look up a mesh's deform through its material). */
export const deformOfMaterial = new WeakMap<THREE.Material, DeformProgram>();

export class DeformProgram {
  decls: UniformDecl[] = [];
  injection = '';
  key = 'none';
  readonly uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uLocalTime: { value: 0 },
    uBeat: { value: 0 },
    uFFT: { value: new THREE.Vector4() },
    uHit: { value: 0 },
    // deform space: each part (0) or the whole object (1), and the inverse of the node root's world matrix
    dtWhole: { value: 0 },
    dtRootInv: { value: new THREE.Matrix4() },
    // image map (the node's "image" input), applied in the fragment shader of lit materials
    uImg: { value: null },
    uImgOn: { value: 0 },
    uImgMode: { value: 0 },
    uImgAmount: { value: 1 },
    uImgGlow: { value: 0 },
    uImgXform: { value: new THREE.Vector4(1, 1, 0, 0) },
    uImgRefract: { value: 0.08 },
    uViewSize: { value: new THREE.Vector2(1, 1) },
    // planar mirror: amount (0 = off), the mirrored render and world -> its texture coordinates
    uMirror: { value: 0 },
    uMirrorTex: { value: null },
    uMirrorMat: { value: new THREE.Matrix4() },
    // shading model, toon bands, rim light (colour x amount) and its falloff
    uShade: { value: 0 },
    uToonSteps: { value: 3 },
    uRim: { value: new THREE.Vector4(1, 1, 1, 0) },
    uRimPow: { value: 3 },
  };
  /** the mirrored render of this node's mirror (engine.renderMirrors) */
  mirrorTarget: THREE.WebGLRenderTarget | null = null;
  private code: string | null = null;

  /** Bind the image input (null = off) and its mapping params for this frame. */
  setImage(tex: THREE.Texture | null, p: Record<string, number[] | undefined>, viewSize: [number, number], t: number): void {
    const u = this.uniforms;
    const g0 = (k: string, d: number) => p[k]?.[0] ?? d;
    u.uMirror.value = Math.max(0, Math.min(1, g0('mirror', 0)));
    if (u.uMirror.value <= 0) u.uMirrorTex.value = null;
    u.uImg.value = tex;
    u.uImgOn.value = tex ? 1 : 0;
    if (!tex) return;
    const g = (k: string, d: number[]) => p[k] ?? d;
    u.uImgMode.value = Math.round(g('mapMode', [0])[0]);
    u.uImgAmount.value = g('mapAmount', [1])[0];
    u.uImgGlow.value = g('mapGlow', [0.5])[0];
    const sc = g('mapScale', [1, 1]);
    const of = g('mapOffset', [0, 0]);
    const sp = g('mapScroll', [0, 0]);
    (u.uImgXform.value as THREE.Vector4).set(sc[0], sc[1], of[0] + sp[0] * t, of[1] + sp[1] * t);
    u.uImgRefract.value = g('mapRefract', [0.08])[0];
    (u.uViewSize.value as THREE.Vector2).set(viewSize[0], viewSize[1]);
  }
  /** Bind the shading params (Shading header) for this frame. */
  setShading(p: Record<string, number[] | undefined>): void {
    const u = this.uniforms;
    const g0 = (k: string, d: number) => p[k]?.[0] ?? d;
    u.uShade.value = Math.round(g0('shading', 0));
    u.uToonSteps.value = Math.round(g0('toonSteps', 3));
    const rc = p.rimColor ?? [1, 1, 1];
    (u.uRim.value as THREE.Vector4).set(rc[0], rc[1], rc[2], Math.max(0, g0('rimAmount', 0)));
    u.uRimPow.value = Math.max(0.1, g0('rimPower', 3));
  }

  lastResult: CompileResult = { ok: true, errors: [] };
  private materials = new Set<THREE.Material>();

  update(gl: WebGL2RenderingContext, code: string): CompileResult | null {
    if (code === this.code) return null;
    this.code = code;
    if (!code.trim()) {
      this.injection = '';
      this.key = 'none';
      this.decls = [];
    } else {
      const built = buildDeformTest(code);
      const log = testCompile(gl, built.source, gl.VERTEX_SHADER);
      if (log) {
        this.lastResult = { ok: false, errors: parseInfoLog(log, built.lineMap) };
        return this.lastResult;
      }
      this.decls = parseUniforms(code);
      for (const d of this.decls) if (!this.uniforms[d.name] || typeof this.uniforms[d.name].value !== typeof uniformValue(d.size)) this.uniforms[d.name] = { value: uniformValue(d.size) };
      this.injection = buildDeformInjection(code);
      this.key = `deform:${hash(this.injection)}`;
    }
    for (const m of this.materials) m.needsUpdate = true;
    this.lastResult = { ok: true, errors: [] };
    return this.lastResult;
  }

  /** Make a material use this deform (idempotent). */
  patch(mat: THREE.Material): void {
    if (this.materials.has(mat)) return;
    this.materials.add(mat);
    deformOfMaterial.set(mat, this);
    // vUv for the image map's UV mode
    (mat as THREE.Material & { defines?: Record<string, string> }).defines = { ...(mat as THREE.Material & { defines?: Record<string, string> }).defines, USE_UV: '' };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
${MIRROR_PARS_VERTEX}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
vDtMirror = uMirrorMat * modelMatrix * vec4(transformed, 1.0);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
${IMAGE_MAP_PARS}
${SHADING_PARS}
${MIRROR_PARS_FRAGMENT}`)
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
#ifdef STANDARD
if (uShade == 1) diffuseColor.rgb = dtSrgbToLinear(clamp(diffuse, 0.0, 1.0));
#endif`)
        .replace('#include <emissivemap_fragment>', `${IMAGE_MAP_FRAGMENT}
#include <emissivemap_fragment>`)
        .replace('#include <opaque_fragment>', `${SHADING_OUTPUT}
${IMAGE_MAP_OUTPUT}
#include <opaque_fragment>`);
      this.injectVertex(shader);
    };
    mat.customProgramCacheKey = () => this.key;
    mat.needsUpdate = true;
  }

  /**
   * Make a Render 3D pass material (object ID, emission, motion) follow this deform: vertex code only.
   * The material's vertex shader must use three's begin_vertex / beginnormal_vertex chunks.
   */
  patchPass(mat: THREE.Material, extraKey: string): void {
    if (this.materials.has(mat)) return;
    this.materials.add(mat);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      this.injectVertex(shader);
    };
    mat.customProgramCacheKey = () => `${this.key}:${extraKey}`;
    mat.needsUpdate = true;
  }

  /** Deform each endpoint before the LineMaterial expands the segment in screen space. */
  patchOutline(mat: THREE.Material): void {
    this.materials.add(mat);
    mat.onBeforeCompile = (shader) => {
      if (!this.injection) return;
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${this.injection}\n`)
        // Outline edges don't have surface normals, just like the one-pixel LineSegments.
        .replace('vec4( instanceStart, 1.0 )', 'vec4(dtDeform(instanceStart, vec3(0.0)), 1.0)')
        .replace('vec4( instanceEnd, 1.0 )', 'vec4(dtDeform(instanceEnd, vec3(0.0)), 1.0)');
    };
    mat.customProgramCacheKey = () => `${this.key}:outline`;
    mat.needsUpdate = true;
  }

  private injectVertex(shader: { vertexShader: string }): void {
    if (!this.injection) return;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${this.injection}\n`)
      // object-space normal attribute: declared for every material (objectNormal isn't, e.g. MeshBasicMaterial)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = dtDeform(transformed, normal);')
      // lighting follows the deformed surface: the normal is rebuilt from two nearby deformed points
      // (t x b = n before deforming, so orientation is kept). #define KEEP_NORMALS in the deform code skips it.
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
#ifndef KEEP_NORMALS
{
  vec3 dn_t = normalize(abs(objectNormal.y) < 0.99 ? cross(objectNormal, vec3(0.0, 1.0, 0.0)) : cross(objectNormal, vec3(1.0, 0.0, 0.0)));
  vec3 dn_b = cross(objectNormal, dn_t);
  const float dn_e = 0.002;
  vec3 dn_p0 = dtDeform(position, objectNormal);
  vec3 dn_n = cross(dtDeform(position + dn_t * dn_e, objectNormal) - dn_p0, dtDeform(position + dn_b * dn_e, objectNormal) - dn_p0);
  if (dot(dn_n, dn_n) > 1e-20) objectNormal = normalize(dn_n);
}
#endif`,
      );
  }

  release(mat: THREE.Material): void {
    this.materials.delete(mat);
    if (deformOfMaterial.get(mat) === this) deformOfMaterial.delete(mat);
  }

  setParam(name: string, v: number[]): void {
    setUniform(this.uniforms[name], v);
  }

  /** Whole-object deform: the node's root object (call once its pose for this frame is final). */
  setRoot(root: THREE.Object3D): void {
    root.updateWorldMatrix(true, false);
    (this.uniforms.dtRootInv.value as THREE.Matrix4).copy(root.matrixWorld).invert();
  }
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
