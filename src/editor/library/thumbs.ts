// Thumbnail renderer for the library: its own small WebGL2 context, raw GL (no three.js), so previews never
// disturb the engine. Scenes render as they are; effects run over a sample frame; deforms bend a rotating cube.
// Music is faked with a steady 120 BPM pulse.
import { DEFORM_UNIFORMS } from '../../engine/deformCode';
import { presetByKey } from '../../engine/shaderLibrary';
import { assemble, buildFragment, parseUniforms, uniformDecls, type UniformDecl } from '../../engine/shaders/glsl';
import type { PreviewSpec } from './catalog';

export const THUMB_W = 320;
export const THUMB_H = 180;

interface Prog {
  prog: WebGLProgram;
  decls: UniformDecl[];
  loc: Map<string, WebGLUniformLocation | null>;
}

const FULLSCREEN_VS = '#version 300 es\nin vec2 aPos;\nvoid main() { gl_Position = vec4(aPos, 0.0, 1.0); }';
const DEFORM_FS = `#version 300 es
precision highp float;
in vec3 vW;
out vec4 outColor;
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 l = normalize(vec3(0.5, 0.8, 0.6));
  float dif = max(dot(n, l), 0.0);
  vec3 base = mix(vec3(0.55, 0.42, 1.0), vec3(0.25, 0.85, 1.0), n.y * 0.5 + 0.5);
  float rim = pow(1.0 - abs(n.z), 3.0);
  outColor = vec4(base * (0.18 + 0.82 * dif) + rim * 0.25, 1.0);
}`;

/** A cube with subdivided faces (so deforms have vertices to move), half size 0.8. */
function cubeMesh(seg: number): { pos: Float32Array; nrm: Float32Array; idx: Uint32Array } {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const faces: [number[], number[], number[]][] = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const h = 0.8;
  for (const [n, u, v] of faces) {
    const base = pos.length / 3;
    for (let j = 0; j <= seg; j++)
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * 2 - 1;
        const b = (j / seg) * 2 - 1;
        for (let k = 0; k < 3; k++) pos.push((n[k] + u[k] * a + v[k] * b) * h);
        nrm.push(...n);
      }
    for (let j = 0; j < seg; j++)
      for (let i = 0; i < seg; i++) {
        const q = base + j * (seg + 1) + i;
        idx.push(q, q + 1, q + seg + 1, q + 1, q + seg + 2, q + seg + 1);
      }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), idx: new Uint32Array(idx) };
}

function mul4(a: number[], b: number[]): number[] {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

export class ThumbRenderer {
  readonly canvas = document.createElement('canvas');
  private gl: WebGL2RenderingContext | null;
  private progs = new Map<string, Prog | null>();
  private quad: WebGLVertexArrayObject | null = null;
  private cube: { vao: WebGLVertexArrayObject; count: number } | null = null;
  private sample: WebGLTexture | null = null;
  private sample2: WebGLTexture | null = null;
  private audio: WebGLTexture | null = null;
  private stereo: WebGLTexture | null = null;
  private black: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private audioData = new Uint8Array(1024);
  private stereoData = new Uint8Array(1024);

  constructor() {
    this.canvas.width = THUMB_W;
    this.canvas.height = THUMB_H;
    this.gl = this.canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: true, depth: true });
    if (!this.gl) return;
    const gl = this.gl;
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const m = cubeMesh(24);
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = (data: Float32Array, loc: number) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    };
    buf(m.pos, 0);
    buf(m.nrm, 1);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    this.cube = { vao, count: m.idx.length };
    gl.bindVertexArray(null);
    this.black = this.dataTex(new Uint8Array(4), 1, 1, gl.RGBA);
    this.audio = this.dataTex(this.audioData, 512, 2, gl.RED);
    this.stereo = this.dataTex(this.stereoData, 512, 2, gl.RED);
    this.fbo = gl.createFramebuffer();
  }

  get ok(): boolean {
    return !!this.gl;
  }

  private dataTex(data: Uint8Array, w: number, h: number, fmt: number): WebGLTexture {
    const gl = this.gl!;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt === gl.RED ? gl.R8 : gl.RGBA8, w, h, 0, fmt, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private compile(key: string, vs: string, fs: string, decls: UniformDecl[]): Prog | null {
    if (this.progs.has(key)) return this.progs.get(key)!;
    const gl = this.gl!;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    const v = sh(gl.VERTEX_SHADER, vs);
    const f = sh(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(prog, v);
    gl.attachShader(prog, f);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.bindAttribLocation(prog, 0, 'position');
    gl.bindAttribLocation(prog, 1, 'normal');
    gl.linkProgram(prog);
    gl.deleteShader(v);
    gl.deleteShader(f);
    const p = gl.getProgramParameter(prog, gl.LINK_STATUS) ? { prog, decls, loc: new Map() } : null;
    if (!p) gl.deleteProgram(prog);
    this.progs.set(key, p);
    return p;
  }

  private u(p: Prog, name: string): WebGLUniformLocation | null {
    let l = p.loc.get(name);
    if (l === undefined) p.loc.set(name, (l = this.gl!.getUniformLocation(p.prog, name)));
    return l;
  }

  /** fake music at 120 BPM */
  private music(t: number) {
    const beat = t * 2;
    const pulse = Math.pow(1 - (beat % 1), 3);
    const fft: [number, number, number, number] = [0.35 + 0.5 * pulse, 0.35 + 0.15 * Math.sin(t * 3), 0.3 + 0.1 * Math.sin(t * 5), 0.2];
    for (let i = 0; i < 512; i++) {
      this.audioData[i] = Math.max(0, Math.min(255, 220 - i * 0.5 + 25 * Math.sin(i * 0.31 + t * 4) + 30 * pulse));
      const w = Math.sin(i * 0.11 + t * 9) * (0.4 + 0.4 * pulse);
      this.audioData[512 + i] = 128 + 100 * w;
      this.stereoData[i] = 128 + 100 * Math.sin(i * 0.049 + t * 2) * (0.6 + 0.3 * pulse);
      this.stereoData[512 + i] = 128 + 100 * Math.sin(i * 0.073 + t * 1.3 + 1) * (0.6 + 0.3 * pulse);
    }
    const gl = this.gl!;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, this.audio);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RED, gl.UNSIGNED_BYTE, this.audioData);
    gl.bindTexture(gl.TEXTURE_2D, this.stereo);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RED, gl.UNSIGNED_BYTE, this.stereoData);
    return { beat, fft, hit: Math.exp(-(beat % 1) * 4) };
  }

  private setParams(p: Prog) {
    const gl = this.gl!;
    for (const d of p.decls) {
      const l = this.u(p, d.name);
      if (!l) continue;
      const v = d.default;
      if (d.type === 'int') gl.uniform1i(l, Math.round(v[0]));
      else if (d.size === 1) gl.uniform1f(l, v[0]);
      else if (d.size === 2) gl.uniform2f(l, v[0], v[1]);
      else if (d.size === 3) gl.uniform3f(l, v[0], v[1], v[2]);
      else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
    }
  }

  private bindTex(p: Prog, name: string, unit: number, tex: WebGLTexture | null) {
    const gl = this.gl!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex ?? this.black);
    const l = this.u(p, name);
    if (l) gl.uniform1i(l, unit);
  }

  /** Render a fullscreen shader (scene preset or effect) into the bound framebuffer. */
  private drawShader(code: string, t: number, channels: (WebGLTexture | null)[]): boolean {
    const gl = this.gl!;
    const p = this.compile(code, FULLSCREEN_VS, buildFragment(code).source, parseUniforms(code));
    if (!p) return false;
    gl.useProgram(p.prog);
    const m = this.music(t);
    gl.uniform2f(this.u(p, 'uResolution'), THUMB_W, THUMB_H);
    for (const n of ['uTime', 'uLocalTime', 'uShaderTime']) gl.uniform1f(this.u(p, n), t);
    gl.uniform1f(this.u(p, 'uBeat'), m.beat);
    gl.uniform1f(this.u(p, 'uHit'), m.hit);
    gl.uniform4f(this.u(p, 'uFFT'), ...m.fft);
    gl.uniform1f(this.u(p, 'uTimeDelta'), 1 / 60);
    gl.uniform1i(this.u(p, 'uFrame'), Math.floor(t * 60));
    gl.uniform1f(this.u(p, 'uSampleRate'), 44100);
    for (let i = 0; i < 4; i++) {
      this.bindTex(p, `iChannel${i}`, i, channels[i] ?? null);
      gl.uniform3f(this.u(p, `iChannelResolution[${i}]`), THUMB_W, THUMB_H, 1);
    }
    this.bindTex(p, 'uPrev', 4, null);
    this.bindTex(p, 'uStereo', 5, this.stereo);
    this.setParams(p);
    gl.bindVertexArray(this.quad);
    gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  /** A scene preset rendered into a mipmapped texture: the input for effect previews. */
  private sampleTexture(key: string, t: number): WebGLTexture | null {
    const gl = this.gl!;
    const preset = presetByKey(key);
    if (!preset) return null;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(THUMB_W)) + 1, gl.RGBA8, THUMB_W, THUMB_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, THUMB_W, THUMB_H);
    const channels = (preset.channels ?? []).map((c) => (c.kind === 'audio' ? this.audio : null));
    this.drawShader(preset.code, t, channels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
  }

  private drawDeform(code: string, t: number): boolean {
    const gl = this.gl!;
    const header = ['#version 300 es', 'precision highp float;', 'precision highp int;', uniformDecls(DEFORM_UNIFORMS), 'uniform mat4 uMVP;', 'in vec3 position;', 'in vec3 normal;', 'out vec3 vW;'].join('\n');
    const vs = assemble(header, code, 'void main() { vec3 p = deform(position, normal); vW = p; gl_Position = uMVP * vec4(p, 1.0); }').source;
    const p = this.compile('deform\n' + code, vs, DEFORM_FS, parseUniforms(code));
    if (!p || !this.cube) return false;
    gl.useProgram(p.prog);
    const m = this.music(t);
    for (const n of ['uTime', 'uLocalTime']) gl.uniform1f(this.u(p, n), t);
    gl.uniform1f(this.u(p, 'uBeat'), m.beat);
    gl.uniform1f(this.u(p, 'uHit'), m.hit);
    gl.uniform4f(this.u(p, 'uFFT'), ...m.fft);
    this.setParams(p);
    // camera: perspective, looking at the origin from a slight height, cube turning slowly
    const a = 0.6 + t * 0.5;
    const c = Math.cos(a), s = Math.sin(a);
    const rotY = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    const tilt = 0.45, ct = Math.cos(tilt), st = Math.sin(tilt);
    const rotX = [1, 0, 0, 0, 0, ct, st, 0, 0, -st, ct, 0, 0, 0, 0, 1];
    const view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4.2, 1];
    const f = 1 / Math.tan((40 * Math.PI) / 360), asp = THUMB_W / THUMB_H, near = 0.1, far = 50;
    const proj = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
    gl.uniformMatrix4fv(this.u(p, 'uMVP'), false, mul4(proj, mul4(view, mul4(rotX, rotY))));
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.07, 0.075, 0.1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bindVertexArray(this.cube.vao);
    gl.drawElements(gl.TRIANGLES, this.cube.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.DEPTH_TEST);
    return true;
  }

  /** Render a preview at time t onto this.canvas. False if it doesn't compile (or isn't drawable). */
  render(spec: PreviewSpec, t: number): boolean {
    const gl = this.gl;
    if (!gl || spec.kind === 'icon') return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, THUMB_W, THUMB_H);
    if (spec.kind === 'deform') return this.drawDeform(spec.code, t);
    if (spec.kind === 'fx') {
      this.sample ??= this.sampleTexture('spheres', 3.3);
      this.sample2 ??= this.sampleTexture('plasma', 2);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, THUMB_W, THUMB_H);
      return this.drawShader(spec.code, t, [this.sample, this.sample2, this.sample2, this.sample]);
    }
    const channels = (spec.channels ?? []).map((c) => (c.kind === 'audio' ? this.audio : c.kind === 'image' || c.kind === 'scene' ? this.sample : null));
    if (!this.sample && spec.channels?.some((c) => c.kind === 'image' || c.kind === 'scene')) this.sample = this.sampleTexture('spheres', 3.3);
    return this.drawShader(spec.code, t, channels);
  }
}

let shared: ThumbRenderer | null = null;
export const thumbRenderer = (): ThumbRenderer => (shared ??= new ThumbRenderer());

// ---- cached still thumbnails, rendered a few per frame ----
const cache = new Map<string, HTMLCanvasElement | 'error'>();
const queue: { key: string; spec: PreviewSpec; done: (b: HTMLCanvasElement | 'error') => void }[] = [];
let pumping = false;

const STILL_T = 3.3;

function pump() {
  const r = thumbRenderer();
  const start = performance.now();
  while (queue.length && performance.now() - start < 24) {
    const job = queue.shift()!;
    const hit = cache.get(job.key);
    if (hit) {
      job.done(hit);
      continue;
    }
    if (!r.render(job.spec, STILL_T)) {
      cache.set(job.key, 'error');
      job.done('error');
      continue;
    }
    // copy now: the next job draws over the shared canvas
    const still = document.createElement('canvas');
    still.width = THUMB_W;
    still.height = THUMB_H;
    still.getContext('2d')!.drawImage(r.canvas, 0, 0);
    cache.set(job.key, still);
    job.done(still);
  }
  if (queue.length) requestAnimationFrame(pump);
  else pumping = false;
}

/** Ask for a still thumbnail; `done` runs once (synchronously if cached). Returns a cancel function. */
export function requestThumb(key: string, spec: PreviewSpec, done: (b: HTMLCanvasElement | 'error') => void): () => void {
  const hit = cache.get(key);
  if (hit) {
    done(hit);
    return () => {};
  }
  const job = { key, spec, done };
  queue.push(job);
  if (!pumping) {
    pumping = true;
    requestAnimationFrame(pump);
  }
  return () => {
    const i = queue.indexOf(job);
    if (i >= 0) queue.splice(i, 1);
  };
}
