import * as THREE from 'three';

const VERT = `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export function fullscreenMaterial(fragment: string, uniforms: Record<string, THREE.IUniform>): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: `precision highp float;\nprecision highp int;\nin vec2 vUv;\nout vec4 outColor;\n${fragment}`,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

/** Draws a material over the whole target. */
export class FullscreenPass {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;

  constructor() {
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  render(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.quad.geometry.dispose();
  }
}

export function makeTarget(w: number, h: number, opts: { depth?: boolean; samples?: number; mipmaps?: boolean } = {}): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: THREE.HalfFloatType,
    depthBuffer: opts.depth ?? false,
    samples: opts.samples ?? 0,
    generateMipmaps: opts.mipmaps ?? false,
    minFilter: opts.mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

/**
 * A mipmapped copy of another node's output, for shaders that read it with textureLod (blurs, glows,
 * Shadertoy buffers sampled at a mip level). The renderer rebuilds the mip chain after each copy.
 */
export class MipCopy {
  private target: THREE.WebGLRenderTarget | null = null;
  // NaN / Inf pixels become black: one bad pixel would otherwise spread into a blob down the mip chain
  private material = fullscreenMaterial(
    `uniform sampler2D tSrc;\nvoid main() { vec4 c = texture(tSrc, vUv); outColor = any(isnan(c)) || any(isinf(c)) ? vec4(0.0) : c; }`,
    { tSrc: { value: null } },
  );

  update(renderer: THREE.WebGLRenderer, pass: FullscreenPass, src: THREE.Texture): THREE.Texture {
    const img = src.image as { width?: number; height?: number } | undefined;
    const w = Math.max(1, img?.width ?? 1);
    const h = Math.max(1, img?.height ?? 1);
    if (!this.target) this.target = makeTarget(w, h, { mipmaps: true });
    else if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    this.material.uniforms.tSrc.value = src;
    pass.render(renderer, this.material, this.target);
    return this.target.texture;
  }

  dispose(): void {
    this.target?.dispose();
    this.material.dispose();
  }
}

/** Read/write target pair: a node renders into `write`, then swaps so `read` is its latest output. */
export class PingPong {
  read: THREE.WebGLRenderTarget;
  write: THREE.WebGLRenderTarget;
  constructor(w: number, h: number) {
    this.read = makeTarget(w, h);
    this.write = makeTarget(w, h);
  }
  swap(): void {
    [this.read, this.write] = [this.write, this.read];
  }
  setSize(w: number, h: number): void {
    this.read.setSize(w, h);
    this.write.setSize(w, h);
  }
  dispose(): void {
    this.read.dispose();
    this.write.dispose();
  }
}

// ---------- tone mapping + background composite for Render 3D ----------

const TONEMAP = `
uniform sampler2D tScene;
uniform sampler2D tBg;
uniform bool useBg;
uniform vec3 bgColor;
uniform float exposure;
uniform int mode; // 0 none, 1 ACES, 2 AgX, 3 Neutral, 4 Reinhard

vec3 srgbOETF(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 aces(vec3 x) { const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14; return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0); }
vec3 agxContrast(vec3 x) { vec3 x2 = x * x; vec3 x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
vec3 agx(vec3 v) {
  const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 mi = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  const float lo = -12.47393, hi = 4.026069;
  v = m * v;
  v = clamp(log2(max(v, 1e-10)), lo, hi);
  v = (v - lo) / (hi - lo);
  v = agxContrast(v);
  v = mi * v;
  return pow(max(v, 0.0), vec3(2.2));
}
vec3 neutral(vec3 color) {
  const float startCompression = 0.76, desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  const float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

void main() {
  vec4 s = texture(tScene, vUv);
  vec3 c = s.a > 0.0 ? s.rgb / s.a : vec3(0.0); // un-premultiply antialiased edges
  c *= exposure;
  if (mode == 1) c = aces(c);
  else if (mode == 2) c = agx(c);
  else if (mode == 3) c = neutral(c);
  else if (mode == 4) c = c / (1.0 + c);
  c = srgbOETF(c);
  vec3 bg = useBg ? texture(tBg, vUv).rgb : bgColor;
  // alpha = where the objects are (coverage), so a Render 3D can drive masks downstream
  outColor = vec4(mix(bg, c, clamp(s.a, 0.0, 1.0)), clamp(s.a, 0.0, 1.0));
}
`;

export function createTonemapMaterial(): THREE.RawShaderMaterial {
  return fullscreenMaterial(TONEMAP, {
    tScene: { value: null },
    tBg: { value: null },
    useBg: { value: false },
    bgColor: { value: new THREE.Vector3() },
    exposure: { value: 1 },
    mode: { value: 2 },
  });
}

// ---------- bloom (dual-filter blur pyramid) ----------

const BLOOM = `
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform vec2 halfPixel;
uniform int stage; // 0 prefilter+down, 1 down, 2 up (adds tBase), 3 composite
uniform float threshold;
uniform float radius;
uniform float strength;
uniform vec3 tint;
uniform float norm;

vec3 down(sampler2D t, vec2 uv) {
  vec3 s = texture(t, uv).rgb * 4.0;
  s += texture(t, uv - halfPixel).rgb;
  s += texture(t, uv + halfPixel).rgb;
  s += texture(t, uv + vec2(halfPixel.x, -halfPixel.y)).rgb;
  s += texture(t, uv - vec2(halfPixel.x, -halfPixel.y)).rgb;
  return s / 8.0;
}
vec3 up(sampler2D t, vec2 uv) {
  vec2 h = halfPixel;
  vec3 s = texture(t, uv + vec2(-h.x * 2.0, 0.0)).rgb;
  s += texture(t, uv + vec2(-h.x, h.y)).rgb * 2.0;
  s += texture(t, uv + vec2(0.0, h.y * 2.0)).rgb;
  s += texture(t, uv + vec2(h.x, h.y)).rgb * 2.0;
  s += texture(t, uv + vec2(h.x * 2.0, 0.0)).rgb;
  s += texture(t, uv + vec2(h.x, -h.y)).rgb * 2.0;
  s += texture(t, uv + vec2(0.0, -h.y * 2.0)).rgb;
  s += texture(t, uv + vec2(-h.x, -h.y)).rgb * 2.0;
  return s / 12.0;
}

void main() {
  if (stage == 0) {
    vec3 c = down(tSrc, vUv);
    float l = max(c.r, max(c.g, c.b));
    float knee = 0.2;
    float soft = clamp(l - threshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-5);
    float w = max(soft, l - threshold) / max(l, 1e-5);
    outColor = vec4(c * w, 1.0);
  } else if (stage == 1) {
    outColor = vec4(down(tSrc, vUv), 1.0);
  } else if (stage == 2) {
    outColor = vec4(texture(tBase, vUv).rgb + up(tSrc, vUv) * radius, 1.0);
  } else {
    vec3 base = texture(tBase, vUv).rgb;
    outColor = vec4(base + up(tSrc, vUv) * strength * tint / norm, 1.0);
  }
}
`;

const LEVELS = 5;

export class Bloom {
  private material = fullscreenMaterial(BLOOM, {
    tSrc: { value: null },
    tBase: { value: null },
    halfPixel: { value: new THREE.Vector2() },
    stage: { value: 0 },
    threshold: { value: 0.6 },
    radius: { value: 0.6 },
    strength: { value: 0.8 },
    tint: { value: new THREE.Vector3(1, 1, 1) },
    norm: { value: 1 },
  });
  private downs: THREE.WebGLRenderTarget[] = [];
  private ups: THREE.WebGLRenderTarget[] = [];

  constructor(w: number, h: number) {
    for (let i = 0; i < LEVELS; i++) {
      this.downs.push(makeTarget(1, 1));
      this.ups.push(makeTarget(1, 1));
    }
    this.setSize(w, h);
  }

  setSize(w: number, h: number): void {
    for (let i = 0; i < LEVELS; i++) {
      const lw = Math.max(1, w >> (i + 1));
      const lh = Math.max(1, h >> (i + 1));
      this.downs[i].setSize(lw, lh);
      this.ups[i].setSize(lw, lh);
    }
  }

  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, input: THREE.Texture, inputSize: [number, number], out: THREE.WebGLRenderTarget, p: { threshold: number; strength: number; radius: number; tint: number[] }, glowFrom?: THREE.Texture | null): void {
    const u = this.material.uniforms;
    u.threshold.value = p.threshold;
    u.radius.value = p.radius;
    u.strength.value = p.strength;
    (u.tint.value as THREE.Vector3).fromArray(p.tint);
    let norm = 1;
    for (let i = 1; i < LEVELS; i++) norm += Math.pow(p.radius, i);
    u.norm.value = norm;
    // down (from the glow source when there is one: selective bloom from a Render 3D's emission)
    let src: THREE.Texture = glowFrom ?? input;
    let srcSize = inputSize;
    for (let i = 0; i < LEVELS; i++) {
      u.stage.value = i === 0 ? 0 : 1;
      u.tSrc.value = src;
      (u.halfPixel.value as THREE.Vector2).set(0.5 / srcSize[0], 0.5 / srcSize[1]);
      pass.render(renderer, this.material, this.downs[i]);
      src = this.downs[i].texture;
      srcSize = [this.downs[i].width, this.downs[i].height];
    }
    // up: ups[i] = downs[i] + radius * up(ups[i+1])
    let upSrc = this.downs[LEVELS - 1];
    for (let i = LEVELS - 2; i >= 0; i--) {
      u.stage.value = 2;
      u.tSrc.value = upSrc.texture;
      u.tBase.value = this.downs[i].texture;
      (u.halfPixel.value as THREE.Vector2).set(0.5 / upSrc.width, 0.5 / upSrc.height);
      pass.render(renderer, this.material, this.ups[i]);
      upSrc = this.ups[i];
    }
    // composite onto the input
    u.stage.value = 3;
    u.tSrc.value = upSrc.texture;
    u.tBase.value = input;
    (u.halfPixel.value as THREE.Vector2).set(0.5 / upSrc.width, 0.5 / upSrc.height);
    pass.render(renderer, this.material, out);
  }

  dispose(): void {
    this.material.dispose();
    for (const t of [...this.downs, ...this.ups]) t.dispose();
  }
}
