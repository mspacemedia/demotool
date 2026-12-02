// Paste-time cleanup: turn GLSL from other tools (GLSL Sandbox, twigl, The Book of Shaders, three.js,
// WebGL1-era Shadertoy) into the Shadertoy `mainImage` form the Shader node runs, and helpers for
// turning a number in the code into an [expose]d, keyframeable parameter.
//
// Pure text transforms (regex + brace matching, no GLSL parser): every change is listed in `notes`
// so the user can see what happened, and the editor applies it as one undoable step.

import { stripComments } from './shadertoy';

export type Dialect = 'shadertoy' | 'main' | 'twigl-geek' | 'unknown';

export interface ConvertResult {
  code: string;
  changed: boolean;
  dialect: Dialect;
  /** human-readable list of what was changed (and what can't be supported) */
  notes: string[];
  /** iChannel0 should be set to "Previous frame" (the code read a backbuffer) */
  wantsPrevFrame: boolean;
}

/** Which format the code is written in. */
export function detectDialect(code: string): Dialect {
  const c = stripComments(code);
  if (/\bmainImage\s*\(/.test(c)) return 'shadertoy';
  if (/\bvoid\s+main\s*\(/.test(c)) return 'main';
  if (/\bFC\b/.test(c) && /\bo\s*[-+*/]?=/.test(c)) return 'twigl-geek';
  return 'unknown';
}

/** Code that is a fragment (pixel) shader rather than a vertex deform. */
export function looksLikeFragment(code: string): boolean {
  const c = stripComments(code);
  if (/\bmainImage\s*\(/.test(c) || /\bgl_FragColor\b/.test(c) || /\bgl_FragCoord\b/.test(c)) return true;
  if (/\bvoid\s+main\s*\(/.test(c) && /^\s*out\s+vec4\s+\w+\s*;/m.test(c)) return true;
  return detectDialect(code) === 'twigl-geek';
}

const LINE = (re: string) => new RegExp(`^[ \\t]*${re}[ \\t]*(?://.*)?\\r?\\n?`, 'gm');

/** Uniforms other tools declare that map onto what the Shader node already provides. */
const KNOWN_UNIFORMS: Record<string, (type: string) => string | null> = {
  // null = provided under this exact name already, just drop the declaration
  iTime: () => null,
  iGlobalTime: () => null,
  iResolution: () => null,
  iMouse: () => null,
  iFrame: () => null,
  iTimeDelta: () => null,
  iDate: () => null,
  iSampleRate: () => null,
  iChannelResolution: () => null,
  iChannelTime: () => null,
  iChannel0: () => null,
  iChannel1: () => null,
  iChannel2: () => null,
  iChannel3: () => null,
  uTime: (t) => (t === 'float' ? null : ''),
  uResolution: (t) => (t === 'vec2' ? null : ''),
  time: () => 'iTime',
  u_time: () => 'iTime',
  resolution: (t) => (t === 'vec3' ? 'iResolution' : 'iResolution.xy'),
  u_resolution: (t) => (t === 'vec3' ? 'iResolution' : 'iResolution.xy'),
  mouse: () => '(iMouse.xy / iResolution.xy)', // GLSL Sandbox: 0..1
  u_mouse: () => 'iMouse.xy', // The Book of Shaders: pixels
  surfaceSize: () => 'vec2(iResolution.x / iResolution.y, 1.0)',
};

/** Index of the `}` closing the block that opens at `open` (a `{`), or -1. */
function matchBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '/') i = code.indexOf('\n', i) < 0 ? code.length : code.indexOf('\n', i);
    else if (ch === '/' && code[i + 1] === '*') i = code.indexOf('*/', i) < 0 ? code.length : code.indexOf('*/', i) + 1;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Where to insert new top-level lines: after the opening comment block (and #version/#extension). */
function headerEnd(code: string): number {
  const m = /^(?:\s*(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*|#version[^\n]*|#extension[^\n]*))*[ \t]*\r?\n?/.exec(code);
  return m ? m[0].length : 0;
}

function insertAt(code: string, at: number, text: string): string {
  const before = code.slice(0, at);
  const sep = before && !before.endsWith('\n') ? '\n' : '';
  return before + sep + text + code.slice(at);
}

/** Convert pasted GLSL to the Shader node's format. Shadertoy code that already works comes back unchanged. */
export function convertShader(input: string): ConvertResult {
  const notes: string[] = [];
  let code = input.replace(/\r\n/g, '\n');
  const dialect = detectDialect(code);
  let wantsPrevFrame = false;
  const defines: string[] = [];

  const drop = (re: RegExp, note: string) => {
    if (re.test(code)) {
      code = code.replace(re, '');
      notes.push(note);
    }
    re.lastIndex = 0;
  };

  // 1. version / precision / extension lines (the node supplies GLSL ES 3.0 with highp)
  code = code.replace(/^[ \t]*#ifdef\s+GL_ES\s*\n((?:[ \t]*precision[^\n]*\n|[ \t]*\n)*)[ \t]*#endif[^\n]*\n?/gm, (_m, body: string) => {
    notes.push('Removed the #ifdef GL_ES precision block (the node always uses highp).');
    return body.replace(/[^\n]*\n/g, '');
  });
  drop(LINE('#version[^\\n]*'), 'Removed #version (the node compiles as GLSL ES 3.0).');
  drop(LINE('precision\\s+\\w+\\s+\\w+\\s*;'), 'Removed precision lines (the node always uses highp).');
  drop(LINE('#extension[^\\n]*'), 'Removed #extension lines (derivatives etc. are built into GLSL ES 3.0).');

  // 2. uniforms the node already provides, or that map onto Shadertoy inputs
  const used = new Set<string>();
  const nextChannel = () => [0, 1, 2, 3].find((i) => !used.has(`iChannel${i}`) && !new RegExp(`\\biChannel${i}\\b`).test(code));
  code = code.replace(/^[ \t]*uniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(\[\s*\d+\s*\])?\s*;[^\n]*\n?/gm, (line, type: string, name: string) => {
    const known = Object.hasOwn(KNOWN_UNIFORMS, name) ? KNOWN_UNIFORMS[name] : undefined;
    if (known) {
      const to = known(type);
      if (to === '') return line; // same name, different type: leave it for the compiler to report
      if (to) defines.push(`#define ${name} ${to}`);
      notes.push(to ? `uniform ${name} → ${to}` : `Removed "uniform ${type} ${name}" (provided by the node).`);
      return '';
    }
    if (type === 'sampler2D') {
      if (name === 'backbuffer') {
        used.add('iChannel0');
        wantsPrevFrame = true;
        defines.push(`#define ${name} iChannel0`);
        notes.push('backbuffer → iChannel0, set to "Previous frame" (feedback).');
        return '';
      }
      const ch = nextChannel();
      if (ch === undefined) return line;
      used.add(`iChannel${ch}`);
      defines.push(`#define ${name} iChannel${ch}`);
      notes.push(`Texture "${name}" → iChannel${ch}: choose its image in the Inspector.`);
      return '';
    }
    return line;
  });

  // other plain uniforms have no value source: give them a control
  const plain: string[] = [];
  code = code.replace(/^([ \t]*)(uniform\s+(?:(?:lowp|mediump|highp)\s+)?(?:float|int|vec2|vec3|vec4)\s+(\w+)\s*;)/gm, (m, indent: string, decl: string, name: string, offset: number) => {
    const prevLine = code.slice(0, offset).replace(/\n$/, '').split('\n').pop() ?? '';
    if (/\[.*\]/.test(prevLine) || /^\s*\[/.test(m)) return m;
    plain.push(name);
    return `${indent}[expose]\n${indent}${decl}`;
  });
  if (plain.length) notes.push(`Gave ${plain.join(', ')} a control in the Inspector ([expose]); set their ranges as needed.`);

  // varyings from a vertex stage that doesn't exist here
  code = code.replace(/^[ \t]*(?:varying|in)\s+(?:(?:lowp|mediump|highp)\s+)?vec2\s+(vUv|vUV|uv|v_texcoord|vTexCoord)\s*;[^\n]*\n?/gm, (_m, name: string) => {
    defines.push(`#define ${name} (gl_FragCoord.xy / iResolution.xy)`);
    notes.push(`${name} (from a vertex shader) → screen position 0..1.`);
    return '';
  });
  code = code.replace(/^[ \t]*varying\s+(?:(?:lowp|mediump|highp)\s+)?vec2\s+surfacePosition\s*;[^\n]*\n?/gm, () => {
    defines.push('#define surfacePosition ((gl_FragCoord.xy / iResolution.xy - 0.5) * vec2(iResolution.x / iResolution.y, 1.0))');
    notes.push('surfacePosition (GLSL Sandbox) → centred screen position.');
    return '';
  });
  if (/^[ \t]*varying\s/m.test(code)) notes.push('There are other varyings: they come from a vertex shader and have no value here.');

  // 3. WebGL1 texture functions
  const renames: [RegExp, string, string][] = [
    [/\btexture2DLod(?:EXT)?\s*\(/g, 'textureLod(', 'texture2DLod → textureLod'],
    [/\btexture2DGrad(?:EXT)?\s*\(/g, 'textureGrad(', 'texture2DGrad → textureGrad'],
    [/\btexture2D\s*\(/g, 'texture(', 'texture2D → texture'],
  ];
  for (const [re, to, note] of renames)
    if (re.test(code)) {
      code = code.replace(re, to);
      notes.push(note);
    }

  // 4. entry point
  const c = stripComments(code);
  if (dialect === 'main') {
    const outDecl = /^[ \t]*(?:layout\s*\([^)]*\)\s*)?out\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+(\w+)\s*;[^\n]*\n?/m.exec(code);
    let outName = outDecl?.[1] ?? 'fragColor';
    if (outDecl) code = code.replace(outDecl[0], '');
    const m = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.exec(code);
    const open = m ? m.index + m[0].length - 1 : -1;
    const close = m ? matchBrace(code, open) : -1;
    if (m && close > 0) {
      const body = code.slice(open, close);
      const fcOutside = (code.slice(0, m.index) + code.slice(close)).match(/\bgl_FragColor\b/);
      if (!outDecl && fcOutside) {
        // gl_FragColor written outside main: keep a global and copy it out
        defines.push('vec4 dt_fragColor;', '#define gl_FragColor dt_fragColor');
        code = code.slice(0, m.index) + 'void mainImage(out vec4 fragColor, in vec2 fragCoord) {' + body.slice(1) + '  fragColor = dt_fragColor;\n' + code.slice(close);
      } else {
        if (!outDecl && new RegExp(`\\b${outName}\\b`).test(c)) outName = 'dt_fragColor';
        const newBody = body.replace(/\bgl_FragColor\b/g, outName);
        code = code.slice(0, m.index) + `void mainImage(out vec4 ${outName}, in vec2 fragCoord) ` + newBody + code.slice(close);
      }
      notes.push(outDecl ? `void main() → mainImage (writes ${outName}).` : 'void main() → mainImage, gl_FragColor → the output colour.');
    }
  } else if (dialect === 'twigl-geek') {
    const body = code.trim().replace(/^/gm, '  ');
    code = `void mainImage(out vec4 o, in vec2 fragCoord) {\n  vec2 r = iResolution.xy;\n  float t = iTime;\n  vec2 m = iMouse.xy / iResolution.xy;\n  vec4 FC = gl_FragCoord;\n  o = vec4(0.0, 0.0, 0.0, 1.0);\n${body}\n}\n`;
    notes.push('twigl (geek) code wrapped in mainImage with r, t, m and FC set up.');
  } else if (dialect === 'unknown' && code.trim()) {
    notes.push('No mainImage() or main() found: this may be a snippet, not a whole shader.');
  }

  // 5. things that can't work in a single image pass
  if (/\bmainSound\s*\(/.test(c)) notes.push('Not supported: mainSound (Shadertoy sound shaders). Delete it; music comes from the timeline.');
  if (/\bsamplerCube\b|\btextureCube\s*\(/.test(c)) notes.push('Not supported: cube-map channels. Those lookups will fail to compile.');
  if (/\bmainVR\s*\(/.test(c)) notes.push('mainVR is ignored (no VR output).');

  if (defines.length) code = insertAt(code, headerEnd(code), defines.join('\n') + '\n');

  if (code !== input.replace(/\r\n/g, '\n')) code = code.replace(/^\s*\n/, '').replace(/\n{3,}/g, '\n\n'); // tidy removed lines
  const changed = code !== input.replace(/\r\n/g, '\n');
  return { code: changed ? code : input, changed, dialect, notes, wantsPrevFrame };
}

// ---------- expose a number as a parameter ----------

export interface Literal {
  from: number;
  to: number;
  value: number;
  type: 'float' | 'int';
  /** a top-level `const float x = 1.0;` or `#define X 1.0`: the whole line becomes the uniform */
  decl?: { kind: 'const' | 'define'; name: string; lineFrom: number; lineTo: number };
}

const NUM = String.raw`(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?[fFuU]?`;

/** The number literal at (or touching) position pos, if any. */
export function literalAt(code: string, pos: number): Literal | null {
  const lineFrom = code.lastIndexOf('\n', pos - 1) + 1;
  let lineTo = code.indexOf('\n', pos);
  if (lineTo < 0) lineTo = code.length;
  const line = code.slice(lineFrom, lineTo);
  if (/^\s*(?:\/\/\s*)?\[/.test(line)) return null; // an [expose, range(..)] attribute line
  if (code.lastIndexOf('/*', pos) > code.lastIndexOf('*/', pos - 2)) return null; // inside a block comment
  const comment = line.indexOf('//');
  const re = new RegExp(`(?<![\\w.])${NUM}(?![\\w.])`, 'g');
  for (const m of line.matchAll(re)) {
    const from = lineFrom + m.index!;
    const to = from + m[0].length;
    if (pos < from || pos > to) continue;
    if (comment >= 0 && m.index! > comment) return null;
    const text = m[0].replace(/[fFuU]$/, '');
    const isFloat = /[.eE]/.test(text);
    const lit: Literal = { from, to, value: Number(text), type: isFloat ? 'float' : 'int' };
    const depth = braceDepth(code, lineFrom);
    const constM = new RegExp(`^\\s*const\\s+(float|int)\\s+(\\w+)\\s*=\\s*-?\\s*${NUM}\\s*;\\s*(?://.*)?$`).exec(line);
    const defM = new RegExp(`^\\s*#define\\s+(\\w+)\\s+\\(?\\s*-?\\s*${NUM}\\s*\\)?\\s*(?://.*)?$`).exec(line);
    if (constM && depth === 0) {
      lit.type = constM[1] as 'float' | 'int';
      lit.decl = { kind: 'const', name: constM[2], lineFrom, lineTo };
    } else if (defM) lit.decl = { kind: 'define', name: defM[1], lineFrom, lineTo };
    if (lit.decl && /=\s*-|#define\s+\w+\s+\(?\s*-/.test(line)) lit.value = -lit.value;
    return lit;
  }
  return null;
}

function braceDepth(code: string, upTo: number): number {
  const c = stripComments(code.slice(0, upTo));
  let d = 0;
  for (const ch of c) if (ch === '{') d++;
  else if (ch === '}') d--;
  return d;
}

const RESERVED = new Set(
  'attribute const uniform varying break continue do for while if else in out inout float int uint void bool true false lowp mediump highp precision invariant discard return mat2 mat3 mat4 vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 sampler2D samplerCube struct layout centroid flat smooth switch case default'.split(' '),
);

/** Why this can't be the new uniform's name, or null if it's fine. */
export function badParamName(code: string, lit: Literal, name: string): string | null {
  if (!/^[A-Za-z_]\w*$/.test(name)) return 'Use letters, digits and _ (not starting with a digit).';
  if (RESERVED.has(name) || /^gl_/.test(name)) return `"${name}" is a GLSL keyword.`;
  if (/^(i|u)[A-Z]/.test(name) && /^(iTime|iResolution|iMouse|iFrame|iDate|iChannel\d|uTime|uBeat|uFFT|uHit|uPrev|uResolution|uLocalTime)$/.test(name)) return `"${name}" is a built-in input.`;
  if (lit.decl?.name === name) return null;
  if (new RegExp(`\\b${name}\\b`).test(stripComments(code))) return `"${name}" is already used in the code.`;
  return null;
}

/** A name for the new parameter, from the code around the number. */
export function suggestParamName(code: string, lit: Literal): string {
  if (lit.decl) return lit.decl.name;
  const before = code.slice(code.lastIndexOf('\n', lit.from - 1) + 1, lit.from);
  const assign = /(\w+)(?:\.\w+)?\s*[-+*/]?=\s*[^;=]*$/.exec(before);
  const call = /(\w+)\s*\(([^()]*)$/.exec(before);
  const ctor = call && /^(vec[234]|ivec[234]|mat[234]|float|int)$/.test(call[1]);
  // inside a function call: name it after the function and argument (sdGry(p, .7) -> sdGryArg2)
  // in an assignment: the variable already exists, so x = 0.5 -> xValue
  let base = call && !ctor ? `${call[1]}Arg${call[2].split(',').length}` : assign ? `${assign[1]}Value` : 'param';
  base = base.replace(/^[^A-Za-z_]+/, '') || 'param';
  const stem = base;
  for (let i = 0; ; i++) {
    const name = i ? `${stem}${i + 1}` : stem;
    if (!badParamName(code, lit, name)) return name;
  }
}

function fmt(n: number): string {
  return String(Number(n.toPrecision(6)));
}

/** Slider range around the current value. */
export function rangeFor(value: number, type: 'float' | 'int'): [number, number] {
  if (value === 0) return type === 'int' ? [0, 10] : [-1, 1];
  const a = Math.abs(value);
  const step = 10 ** (Math.floor(Math.log10(a * 2)) - 1); // round up to 2 significant digits
  const hi = type === 'int' ? Math.max(1, Math.ceil(a * 2)) : Number((Math.ceil((a * 2) / step - 1e-9) * step).toPrecision(6));
  return value > 0 ? [0, hi] : [-hi, 0];
}

/**
 * Replace the number with an [expose]d uniform (or turn a const/#define line into one).
 * Returns the new code and where the new declaration landed.
 */
export function exposeLiteral(code: string, lit: Literal, name: string): { code: string; declAt: number } {
  const [lo, hi] = rangeFor(lit.value, lit.type);
  const attrs = `[expose, range(${fmt(lo)}, ${fmt(hi)}), default(${fmt(lit.value)})${lit.type === 'int' ? ', step(1)' : ''}]`;
  const decl = `${attrs}\nuniform ${lit.type} ${name};`;
  if (lit.decl) {
    const indent = /^\s*/.exec(code.slice(lit.decl.lineFrom, lit.decl.lineTo))![0];
    let out = code.slice(0, lit.decl.lineFrom) + indent + decl.replace('\n', `\n${indent}`) + code.slice(lit.decl.lineTo);
    if (name !== lit.decl.name) out = out.replace(new RegExp(`\\b${lit.decl.name}\\b`, 'g'), name);
    return { code: out, declAt: lit.decl.lineFrom };
  }
  const replaced = code.slice(0, lit.from) + name + code.slice(lit.to);
  // next to the other uniforms if there are any at the top level, else after the opening comment
  let at = headerEnd(replaced);
  for (const m of replaced.matchAll(/^[ \t]*uniform\s[^\n]*;[^\n]*\n?/gm)) if (m.index! < lit.from && braceDepth(replaced, m.index!) === 0) at = m.index! + m[0].length;
  const out = insertAt(replaced, at, decl + '\n');
  return { code: out, declAt: at };
}
