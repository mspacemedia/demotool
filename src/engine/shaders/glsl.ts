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
};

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
 * label("..."), header("..."), tooltip("..."), unit("°"). Uniforms without [expose] get no control.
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
  return assemble(
    ['#version 300 es', 'precision highp float;', 'precision highp int;', uniformDecls(BUILTIN_UNIFORMS), SHADERTOY_DEFINES, 'out vec4 dt_FragColor;'].join('\n'),
    userCode,
    // alpha is forced to 1 like on Shadertoy (pasted shaders often write junk alpha); #define KEEP_ALPHA passes it on
    '#ifdef KEEP_ALPHA\nvoid main() { vec4 c = vec4(0.0, 0.0, 0.0, 1.0); mainImage(c, gl_FragCoord.xy); dt_FragColor = c; }\n#else\nvoid main() { vec4 c = vec4(0.0, 0.0, 0.0, 1.0); mainImage(c, gl_FragCoord.xy); dt_FragColor = vec4(c.rgb, 1.0); }\n#endif',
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
