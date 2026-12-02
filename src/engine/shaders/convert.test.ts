import { describe, expect, it } from 'vitest';
import { convertShader, detectDialect, exposeLiteral, literalAt, looksLikeFragment, suggestParamName, badParamName } from './convert';
import { curveIntegral, shadertoyParamSpecs, warpedTime } from './shadertoy';
import { shaderParamSpecs } from '../graph/graph';
import type { Curve } from '../project';

const SANDBOX = `#ifdef GL_ES
precision mediump float;
#endif

#extension GL_OES_standard_derivatives : enable

uniform float time;
uniform vec2 mouse;
uniform vec2 resolution;
uniform sampler2D backbuffer;

void main( void ) {
  vec2 p = gl_FragCoord.xy / resolution.xy;
  vec3 prev = texture2D(backbuffer, p).rgb;
  gl_FragColor = vec4(p, 0.5 + 0.5 * sin(time), 1.0);
}
`;

describe('convertShader', () => {
  it('leaves working Shadertoy code alone', () => {
    const st = 'void mainImage(out vec4 O, in vec2 F) { O = vec4(sin(iTime)); }\n';
    const r = convertShader(st);
    expect(r.changed).toBe(false);
    expect(r.code).toBe(st);
    expect(r.notes).toEqual([]);
  });

  it('converts GLSL Sandbox code', () => {
    const r = convertShader(SANDBOX);
    expect(r.dialect).toBe('main');
    expect(r.changed).toBe(true);
    expect(r.wantsPrevFrame).toBe(true);
    expect(r.code).not.toMatch(/precision|#ifdef|#extension|uniform|texture2D|gl_FragColor|void main\s*\(/);
    expect(r.code).toContain('#define time iTime');
    expect(r.code).toContain('#define resolution iResolution.xy');
    expect(r.code).toContain('#define mouse (iMouse.xy / iResolution.xy)');
    expect(r.code).toContain('#define backbuffer iChannel0');
    expect(r.code).toContain('void mainImage(out vec4 fragColor, in vec2 fragCoord) {');
    expect(r.code).toContain('fragColor = vec4(p,');
    expect(convertShader(r.code).changed).toBe(false); // idempotent
  });

  it('handles GLSL ES 3 out variables and The Book of Shaders names', () => {
    const r = convertShader(`#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
out vec4 outColor;
void main() { outColor = vec4(gl_FragCoord.xy / u_resolution, sin(u_time), 1.0); }`);
    expect(r.code).toContain('void mainImage(out vec4 outColor, in vec2 fragCoord) {');
    expect(r.code).toContain('#define u_time iTime');
    expect(r.code).not.toMatch(/#version|out vec4 outColor;/);
  });

  it('keeps a global when gl_FragColor is written outside main', () => {
    const r = convertShader('void paint() { gl_FragColor = vec4(1.0); }\nvoid main() { paint(); }');
    expect(r.code).toContain('#define gl_FragColor dt_fragColor');
    expect(r.code).toMatch(/fragColor = dt_fragColor;\s*}/);
  });

  it('drops duplicate Shadertoy uniform declarations (three.js ports)', () => {
    const r = convertShader('uniform float iTime;\nuniform vec3 iResolution;\nvoid mainImage(out vec4 o, in vec2 f) { o = vec4(iTime); }');
    expect(r.code).not.toContain('uniform');
    expect(r.dialect).toBe('shadertoy');
  });

  it('maps textures to channels and exposes plain uniforms', () => {
    const r = convertShader('uniform sampler2D tex;\nuniform float amount;\nvoid main() { gl_FragColor = texture2D(tex, vec2(0.5)) * amount; }');
    expect(r.code).toContain('#define tex iChannel0');
    expect(r.code).toContain('[expose]\nuniform float amount;');
    expect(r.code).toContain('texture(tex');
  });

  it('wraps twigl geek code', () => {
    const r = convertShader('o += vec4(FC.xy / r, sin(t), 1.);');
    expect(r.dialect).toBe('twigl-geek');
    expect(r.code).toMatch(/^void mainImage\(out vec4 o, in vec2 fragCoord\)/);
  });

  it('flags unsupported features', () => {
    expect(convertShader('vec2 mainSound(int s, float t) { return vec2(0); }\nvoid mainImage(out vec4 o, in vec2 f) {}').notes.join()).toMatch(/mainSound/);
  });
});

describe('fragment detection', () => {
  it('tells fragment shaders from vertex deforms', () => {
    expect(looksLikeFragment('void mainImage(out vec4 O, in vec2 F) {}')).toBe(true);
    expect(looksLikeFragment(SANDBOX)).toBe(true);
    expect(looksLikeFragment('vec3 deform(vec3 p, vec3 n) { return p + n * sin(uTime); }')).toBe(false);
    expect(detectDialect('// void main() {}\nvec3 deform(vec3 p, vec3 n) { return p; }')).toBe('unknown');
  });
});

describe('expose a number', () => {
  const code = `/* header */
const float ofx = 1.25;
#define STEPS 64
float f(vec3 p) {
  float d = .365;
  return sdGry(p, .725, 0.05, 1e5) + vec2(3, 4).x;
}`;
  const at = (s: string, i = 0) => code.indexOf(s) + i;

  it('finds literals but not digits inside names', () => {
    expect(literalAt(code, at('.365', 2))).toMatchObject({ value: 0.365, type: 'float' });
    expect(literalAt(code, at('1e5', 1))).toMatchObject({ value: 1e5, type: 'float' });
    expect(literalAt(code, at('vec3', 3))).toBeNull();
    expect(literalAt(code, at('(3, 4', 1))).toMatchObject({ value: 3, type: 'int' });
    expect(literalAt(code, at('1.25'))?.decl).toMatchObject({ kind: 'const', name: 'ofx' });
    expect(literalAt(code, at('64'))?.decl).toMatchObject({ kind: 'define', name: 'STEPS' });
  });

  it('skips comments and attribute lines, and names after the variable', () => {
    const c = '/* 11/16/22 */\n[expose, range(0, 2)]\nuniform float a;\nvoid f() { float d = 0.5; }';
    expect(literalAt(c, c.indexOf('16'))).toBeNull();
    expect(literalAt(c, c.indexOf('2)]'))).toBeNull();
    expect(suggestParamName(c, literalAt(c, c.indexOf('0.5'))!)).toBe('dValue');
  });

  it('turns a literal into an exposed uniform', () => {
    const lit = literalAt(code, at('.725'))!;
    const name = suggestParamName(code, lit);
    expect(name).toBe('sdGryArg2');
    const out = exposeLiteral(code, lit, 'gScale').code;
    expect(out).toContain('sdGry(p, gScale, 0.05');
    expect(out).toMatch(/^\/\* header \*\/\n\[expose, range\(0, 1\.5\), default\(0\.725\)\]\nuniform float gScale;\n/);
  });

  it('turns a const line into a uniform in place', () => {
    const out = exposeLiteral(code, literalAt(code, at('1.25'))!, 'ofx').code;
    expect(out).toContain('[expose, range(0, 2.5), default(1.25)]\nuniform float ofx;\n#define STEPS');
    expect(out).not.toContain('const float ofx');
  });

  it('renames when exposing a #define', () => {
    const out = exposeLiteral(code + '\nint n = STEPS;', literalAt(code, at('64'))!, 'steps').code;
    expect(out).toContain('uniform int steps;');
    expect(out).toContain('int n = steps;');
  });

  it('rejects bad names', () => {
    const lit = literalAt(code, at('.365'))!;
    expect(badParamName(code, lit, 'd')).toMatch(/already used/);
    expect(badParamName(code, lit, 'float')).toMatch(/keyword/);
    expect(badParamName(code, lit, '2x')).toMatch(/letters/);
    expect(badParamName(code, lit, 'slice')).toBeNull();
  });
});

describe('Shadertoy time and mouse params', () => {
  it('adds them only when the code uses iTime / iMouse', () => {
    expect(shadertoyParamSpecs('void mainImage(out vec4 o, in vec2 f) { o = vec4(uTime); }', new Set())).toEqual([]);
    const names = shaderParamSpecs('void mainImage(out vec4 o, in vec2 f) { o = vec4(iTime) + iMouse; }').map((p) => p.name);
    expect(names).toEqual(['timeSpeed', 'timeOffset', 'mouseMode', 'mouse', 'mouseDown']);
  });

  it('integrates a keyframed speed so time never jumps', () => {
    const curve: Curve = { keys: [{ t: 0, v: 1, interp: 'linear' }, { t: 10, v: 3, interp: 'linear' }] } as Curve;
    expect(curveIntegral(curve, 10)).toBeCloseTo(20, 3); // area under 1→3 over 10 s
    expect(warpedTime(4, 4, undefined, 2, 1)).toBe(9);
    const a = warpedTime(5, 5, curve, 2, 0);
    const b = warpedTime(5 + 1 / 60, 5 + 1 / 60, curve, 2, 0);
    expect(b - a).toBeGreaterThan(0);
    expect(b - a).toBeLessThan(0.05);
  });
});
