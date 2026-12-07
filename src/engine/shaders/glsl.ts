import { PARAM_SIZES, type ParamSpec, type ParamType } from '../paramSpec';
import { CHUNKS } from './chunks';

/** Uniforms the engine supplies to every fullscreen shader (array types are written as 'vec3[4]'). */
export const BUILTIN_UNIFORMS: Record<string, string> = {
  uTime: 'float', // global song time, seconds
  uLocalTime: 'float', // time since the current clip started
  uShaderTime: 'float', // Shadertoy iTime: clip time through the node's time speed/offset params
  uBeat: 'float', // song position in beats
  uResolution: 'vec2',
  uFFT: 'vec4', // bass, low-mid, high-mid, treble (0..1)
  uHit: 'float', // 1 on a detected hit (kick above the threshold), decaying to 0
  uPrev: 'sampler2D', // this node's previous output (feedback)
  uStereo: 'sampler2D', // 512x2 stereo waveform: row 0 left, row 1 right (y = 0.25 / 0.75)
  uTimeDelta: 'float',
  uFrame: 'int',
  uDate: 'vec4',
  uMouse: 'vec4',
  uSampleRate: 'float',
  iChannel0: 'sampler2D',
  iChannel1: 'sampler2D',
  iChannel2: 'sampler2D',
  iChannel3: 'sampler2D',
  iChannelResolution: 'vec3[4]',
  uHistory: 'sampler2DArray', // past frames of iChannel0, 60 a second (when the code uses it): read with historyAt()
  uHistoryHead: 'int', // layer holding the newest frame
  uHistoryCount: 'int', // frames kept
  uSimDisplay: 'int', // 1 while a #pragma simulate shader draws its mainDisplay()
};

/** historyAt(uv, framesAgo): a past frame of iChannel0 (0 = now, 1 = 1/60 s ago…), blended between frames. */
// layer arithmetic in ints: float mod(3.0, 3.0) can come out as 3.0 on some GPUs (3/3 just under 1)
const HISTORY_HELPER = `vec4 historyAt(vec2 uv, float framesAgo) {
  int n = max(uHistoryCount, 1);
  float k = clamp(framesAgo, 0.0, float(n - 1));
  int k0 = int(floor(k));
  int k1 = min(k0 + 1, n - 1);
  vec4 a = texture(uHistory, vec3(uv, float((uHistoryHead - k0 + n) % n)));
  vec4 b = texture(uHistory, vec3(uv, float((uHistoryHead - k1 + n) % n)));
  return mix(a, b, k - float(k0));
}`;

export interface ShaderPragmas {
  /** `#pragma simulate rate(240) scale(0.5)`: stepped from the clip start at a fixed rate, seek-safe; scale = rows as a fraction of 1080 */
  simulate?: { rate: number; scale: number };
  /** set when the code reads uHistory / historyAt; `#pragma history frames(60) scale(0.5)` sizes it */
  history?: { frames: number; scale: number };
  /** the code has a mainDisplay() that draws the simulation state for output */
  display: boolean;
}

const PRAGMA_LINE = /^\s*#pragma\s+(simulate|history)\b(.*)$/gm;

export function shaderPragmas(code: string): ShaderPragmas {
  const out: ShaderPragmas = { display: /\bmainDisplay\s*\(/.test(code) };
  const num = (args: string, key: string, def: number, lo: number, hi: number) => {
    const m = new RegExp(`\\b${key}\\s*\\(\\s*([\\d.]+)\\s*\\)`).exec(args);
    const v = m ? parseFloat(m[1]) : def;
    return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : def));
  };
  let hist = '';
  for (const m of code.matchAll(PRAGMA_LINE)) {
    if (m[1] === 'simulate') out.simulate = { rate: Math.round(num(m[2], 'rate', 60, 1, 2400)), scale: num(m[2], 'scale', 1, 0.05, 1) };
    else hist = m[2];
  }
  if (/\b(uHistory|historyAt)\b/.test(code.replace(/\/\/.*$/gm, ''))) out.history = { frames: Math.round(num(hist, 'frames', 32, 2, 120)), scale: num(hist, 'scale', 0.5, 0.1, 1) };
  return out;
}

/** Shadertoy names, so shaders pasted from shadertoy.com run unchanged. iTime is clip-local (scaled by the time speed param). */
const SHADERTOY_DEFINES = `#define iTime uShaderTime
#define iGlobalTime uShaderTime
#define iResolution vec3(uResolution, 1.0)
#define iTimeDelta uTimeDelta
#define iFrame uFrame
#define iDate uDate
#define iMouse uMouse
#define iSampleRate uSampleRate
#define iChannelTime float[4](uShaderTime, uShaderTime, uShaderTime, uShaderTime)`;

export type UniformType = ParamType;
const SIZES = PARAM_SIZES;

/** An exposed shader parameter (same shape as every other animatable param). */
export type UniformDecl = ParamSpec;

/** A line holding only attributes, e.g. `[expose, range(0, 1)]` or `// [expose]`. */
const ATTR_LINE = /^\s*(?:\/\/\s*)?(\[.*\])\s*$/;
const UNIFORM_LINE = /^\s*uniform\s+(?:(?:lowp|mediump|highp)\s+)?(float|int|vec2|vec3|vec4)\s+(\w+)\s*;/;

export interface Attribute {
  name: string;
  args: (number | string)[];
}

/** Split on commas that are not inside parentheses or quotes. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Parse `[expose, range(0, 8)][tooltip("x")]` into attributes. */
export function parseAttributes(text: string): Attribute[] {
  const attrs: Attribute[] = [];
  for (const group of text.matchAll(/\[([^\]]*)\]/g)) {
    for (const item of splitTop(group[1])) {
      const m = /^(\w+)\s*(?:\((.*)\))?$/s.exec(item);
      if (!m) continue;
      const args = m[2] !== undefined ? splitTop(m[2]).map((a) => (/^["'].*["']$/.test(a) ? a.slice(1, -1) : Number(a))) : [];
      attrs.push({ name: m[1].toLowerCase(), args });
    }
  }
  return attrs;
}

/**
 * Find exposed parameters. Like Unity's [SerializeField]/[Range], attributes go on the line(s) above:
 *
 *   [expose, header("Camera"), range(0, 8), default(2), tooltip("Forward speed")]
 *   uniform float speed;
 *   [expose, color, default(1, 0.5, 0.2)]
 *   uniform vec3 tint;
 *   [expose, options("Off", "Low", "High")]
 *   uniform int quality;
 *   [expose, toggle] uniform float strobe;      // attributes may also sit on the same line
 *
 * Attributes: expose, range(min,max), default(...), step(s), color, toggle, options(...),
 * label("..."), header("..."), tooltip("..."), unit("°"), sceneTime (a moment in seconds: the slider spans the clip), curve("name") (on vec2 points: drawn
 * as one tone-curve widget). Uniforms without [expose] get no control.
 */
export function parseUniforms(code: string): UniformDecl[] {
  const out: UniformDecl[] = [];
  let pending: Attribute[] = [];
  for (const rawLine of code.split('\n')) {
    // attributes may prefix the uniform on the same line: `[expose] uniform float x;`
    const inline = /^\s*((?:\[[^\]]*\]\s*)+)(.*)$/.exec(rawLine);
    let line = rawLine;
    if (inline && UNIFORM_LINE.test(inline[2])) {
      pending.push(...parseAttributes(inline[1]));
      line = inline[2];
    }
    const attrOnly = ATTR_LINE.exec(line);
    if (attrOnly) {
      pending.push(...parseAttributes(attrOnly[1]));
      continue;
    }
    const m = UNIFORM_LINE.exec(line);
    if (!m) {
      if (line.trim() && !/^\s*\/\//.test(line)) pending = []; // attributes only bind to the next declaration
      continue;
    }
    const attrs = pending;
    pending = [];
    const type = m[1] as UniformType;
    const name = m[2];
    if (name in BUILTIN_UNIFORMS || !attrs.some((a) => a.name === 'expose')) continue;
    const size = SIZES[type];
    const decl: UniformDecl = { name, type, size, default: new Array(size).fill(type === 'int' ? 0 : type === 'float' ? 1 : 0.5) };
    for (const a of attrs) {
      const nums = a.args.filter((x): x is number => typeof x === 'number' && !Number.isNaN(x));
      const strs = a.args.map(String);
      switch (a.name) {
        case 'range':
          if (nums.length >= 2) [decl.min, decl.max] = nums;
          break;
        case 'default':
          if (nums.length) decl.default = Array.from({ length: size }, (_, i) => nums[Math.min(i, nums.length - 1)]);
          break;
        case 'step':
          if (nums.length) decl.step = nums[0];
          break;
        case 'color':
          decl.color = true;
          break;
        case 'toggle':
          decl.toggle = true;
          decl.min = 0;
          decl.max = 1;
          break;
        case 'options':
          decl.options = strs;
          decl.min = 0;
          decl.max = Math.max(0, strs.length - 1);
          decl.step = 1;
          break;
        case 'label':
          decl.label = strs[0];
          break;
        case 'header':
          decl.header = strs[0];
          break;
        case 'tooltip':
          decl.tooltip = strs[0];
          break;
        case 'unit':
          decl.unit = strs[0];
          break;
        case 'scenetime':
          decl.sceneTime = true;
          break;
        case 'curve':
          if (type === 'vec2') decl.curve = strs[0] ?? 'curve';
          break;
      }
    }
    if (type === 'int') decl.step ??= 1;
    out.push(decl);
  }
  return out;
}

export interface BuiltShader {
  source: string;
  /** for each line of `source` (0-based), the 1-based user line it came from, or 0 for generated lines */
  lineMap: number[];
}

/** Remove editor attributes (`[expose, ...]`) so the line is valid GLSL; keeps the line count. */
function stripAttributes(line: string): string {
  if (/^\s*\[.*\]\s*$/.test(line)) return '';
  const inline = /^\s*((?:\[[^\]]*\]\s*)+)(.*)$/.exec(line);
  return inline && UNIFORM_LINE.test(inline[2]) ? inline[2] : line;
}

/**
 * Assemble generated header + user code (with `#include "chunk"` expanded and `[attributes]` stripped) + footer,
 * keeping a map from output lines back to user lines for error reporting.
 */
export function assemble(header: string, userCode: string, footer: string): BuiltShader {
  const lines: string[] = [];
  const map: number[] = [];
  const gen = (s: string) => {
    for (const l of s.split('\n')) {
      lines.push(l);
      map.push(0);
    }
  };
  if (header) gen(header);
  const included = new Set<string>();
  userCode.split('\n').forEach((line, i) => {
    const inc = /^\s*#include\s+"(\w+)"/.exec(line);
    if (inc) {
      const chunk = CHUNKS[inc[1]];
      if (chunk && !included.has(inc[1])) {
        included.add(inc[1]);
        for (const l of chunk.split('\n')) {
          lines.push(l);
          map.push(i + 1); // errors inside a chunk point at the #include line
        }
      } else {
        lines.push(chunk ? '' : `#error unknown include "${inc[1]}"`);
        map.push(i + 1);
      }
      return;
    }
    lines.push(stripAttributes(line));
    map.push(i + 1);
  });
  if (footer) gen(footer);
  return { source: lines.join('\n'), lineMap: map };
}

export function uniformDecls(uniforms: Record<string, string>): string {
  return Object.entries(uniforms)
    .map(([name, type]) => {
      const arr = /^(\w+)(\[\d+\])$/.exec(type);
      return arr ? `uniform ${arr[1]} ${name}${arr[2]};` : `uniform ${type} ${name};`;
    })
    .join('\n');
}

/** Wrap a `mainImage(out vec4, in vec2)` user shader into a full GLSL ES 3.0 fragment shader. */
export function buildFragment(userCode: string): BuiltShader {
  // a simulation's mainDisplay() draws its state for output (uSimDisplay = 1); mainImage() is the step
  const call = /\bmainDisplay\s*\(/.test(userCode) ? 'if (uSimDisplay == 1) mainDisplay(c, gl_FragCoord.xy); else mainImage(c, gl_FragCoord.xy);' : 'mainImage(c, gl_FragCoord.xy);';
  return assemble(
    ['#version 300 es', 'precision highp float;', 'precision highp int;', 'precision highp sampler2DArray;', uniformDecls(BUILTIN_UNIFORMS), SHADERTOY_DEFINES, HISTORY_HELPER, 'out vec4 dt_FragColor;'].join('\n'),
    // our pragmas are for the engine, not the GLSL compiler (blanked, so line numbers stay)
    userCode.replace(PRAGMA_LINE, ''),
    // alpha is forced to 1 like on Shadertoy (pasted shaders often write junk alpha); #define KEEP_ALPHA passes it on
    // a simulation's state uses all four channels
    `${/^\s*#pragma\s+simulate\b/m.test(userCode) ? '#define KEEP_ALPHA\n' : ''}#ifdef KEEP_ALPHA\nvoid main() { vec4 c = vec4(0.0, 0.0, 0.0, 1.0); ${call} dt_FragColor = c; }\n#else\nvoid main() { vec4 c = vec4(0.0, 0.0, 0.0, 1.0); ${call} dt_FragColor = vec4(c.rgb, 1.0); }\n#endif`,
  );
}

export const FULLSCREEN_VERTEX = `#version 300 es
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export interface ShaderError {
  line: number; // 1-based user line, 0 if unknown
  message: string;
}

/** Parse a driver info log ("ERROR: 0:12: 'foo' : undeclared identifier") into user-line errors. */
export function parseInfoLog(log: string, lineMap: number[]): ShaderError[] {
  const errs: ShaderError[] = [];
  for (const raw of log.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(?:ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/.exec(line);
    if (m) {
      const srcLine = Number(m[1]) - 1; // driver lines are 1-based
      errs.push({ line: lineMap[srcLine] ?? 0, message: m[2] });
    } else if (!/^\W*$/.test(line)) errs.push({ line: 0, message: line });
  }
  return errs;
}

/** Errors as tooltip text: "line 12: 'foo' : undeclared identifier" (the first few). */
export function errorSummary(errs: ShaderError[] | undefined, max = 4): string {
  if (!errs?.length) return '';
  const lines = errs.slice(0, max).map((e) => (e.line ? `line ${e.line}: ${e.message}` : e.message));
  if (errs.length > max) lines.push(`…and ${errs.length - max} more (see the Shader panel)`);
  return lines.join('\n');
}
