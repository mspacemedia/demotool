import { MORE_FX } from './fx2';
import { GEN_FX } from './fx3';
import { POST_FX } from './fx4';
import { TIME_FX } from './fx5';
import { COLOUR_FX } from './fx6';
import { DEPTH_FX } from './fx7';
import { SHAPE_FX } from './fx8';
import { isLutFile } from './lut';
import type { AssetRef } from './project';
// Post-processing effect library. Each effect is an ordinary shader node (editable GLSL with [expose] params)
// whose input arrives on iChannel0. Bloom is the exception: it is multi-pass, so it is a built-in node type.

export interface FxDef {
  key: string;
  label: string;
  /** built-in node type instead of shader code */
  nodeType?: string;
  code?: string;
  /** inputs wired to a Render 3D output when the effect is added (e.g. iChannel1: depth) */
  passes?: Record<string, 'depth' | 'normal' | 'id' | 'emission' | 'motion'>;
  /** param values that differ from the node type's defaults (built-in node effects) */
  params?: Record<string, number[]>;
}

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

export const FX: FxDef[] = [
  { key: 'scroller', label: 'Sine scroller (text)', nodeType: 'scroller' },
  { key: 'bloom', label: 'Bloom', nodeType: 'bloom' },
  { key: 'pixelsort', label: 'Pixel sort', nodeType: 'pixelsort' },
  { key: 'retro', label: 'Retro machine (Amiga, ST, C64, Spectrum, CPC, MSX, PC, Game Boy)', nodeType: 'retro' },
  { key: 'text2d', label: 'Text (titles, pixel fonts, typewriter)', nodeType: 'text2d' },
  {
    key: 'rgbsplit',
    label: 'RGB split',
    code: `${head}
[expose, range(0, 0.05), default(0.006)]
uniform float amount;
[expose, range(0, 4), default(1), tooltip("Extra split on the bass")]
uniform float bassKick;
[expose, range(0, 360), default(0)]
uniform float angle;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float a = radians(angle);
  vec2 dir = vec2(cos(a), sin(a)) * amount * (1.0 + bassKick * uFFT.x);
  // radial: stronger towards the edges
  dir *= 0.5 + length(uv - 0.5) * 2.0;
  float r = texture(iChannel0, uv + dir).r;
  float g = texture(iChannel0, uv).g;
  float b = texture(iChannel0, uv - dir).b;
  fragColor = vec4(r, g, b, 1.0);
}
`,
  },
  {
    key: 'grain',
    label: 'Film grain',
    code: `${head}
[expose, range(0, 0.5), default(0.08)]
uniform float amount;
[expose, range(0.5, 4), default(1.5)]
uniform float grainSize;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = texture(iChannel0, uv).rgb;
  float n = hash21(floor(fragCoord / grainSize) + fract(uTime * 24.0) * 1000.0) - 0.5;
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col += n * amount * (1.0 - lum * 0.7);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'vignette',
    label: 'Vignette',
    code: `${head}
[expose, range(0, 2), default(0.8)]
uniform float strength;
[expose, range(0.1, 2), default(0.6)]
uniform float radius;
[expose, color, default(0, 0, 0)]
uniform vec3 edgeColor;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = texture(iChannel0, uv).rgb;
  vec2 p = (uv - 0.5) * vec2(iResolution.x / iResolution.y, 1.0);
  float v = smoothstep(radius, radius + 0.6, length(p));
  fragColor = vec4(mix(col, edgeColor, saturate(v * strength)), 1.0);
}
`,
  },
  {
    key: 'glitch',
    label: 'Glitch',
    code: `${head}
[expose, range(0, 1), default(0.3)]
uniform float amount;
[expose, range(1, 64), default(16)]
uniform float blocks;
[expose, range(0, 1), default(0.5), tooltip("How much the beat drives it")]
uniform float onBeat;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float beatPulse = pow(1.0 - fract(uBeat), 4.0);
  float amt = amount * mix(1.0, beatPulse * 2.0, onBeat);
  float step_ = floor(uTime * 12.0);
  vec2 block = floor(uv * vec2(blocks * 0.25, blocks));
  float r = hash21(block + step_);
  if (r < amt * 0.5) uv.x += (hash21(block * 1.7 + step_) - 0.5) * 0.2 * amt;
  vec3 col;
  col.r = texture(iChannel0, uv + vec2(0.01 * amt, 0.0)).r;
  col.g = texture(iChannel0, uv).g;
  col.b = texture(iChannel0, uv - vec2(0.01 * amt, 0.0)).b;
  if (hash21(vec2(step_, floor(uv.y * 80.0))) < amt * 0.08) col = 1.0 - col;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'crt',
    label: 'CRT',
    code: `${head}
[expose, range(0, 0.3), default(0.08)]
uniform float curvature;
[expose, range(0, 1), default(0.35)]
uniform float scanlines;
[expose, range(0, 1), default(0.25)]
uniform float mask;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 c = uv * 2.0 - 1.0;
  c *= 1.0 + curvature * dot(c.yx, c.yx);
  uv = c * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 col = texture(iChannel0, uv).rgb;
  col *= 1.0 - scanlines * (0.5 + 0.5 * sin(uv.y * iResolution.y * PI));
  float m = mod(fragCoord.x, 3.0);
  vec3 msk = m < 1.0 ? vec3(1.0, 0.7, 0.7) : m < 2.0 ? vec3(0.7, 1.0, 0.7) : vec3(0.7, 0.7, 1.0);
  col *= mix(vec3(1.0), msk, mask);
  col *= 1.0 - 0.3 * dot(c, c) * curvature * 4.0;
  fragColor = vec4(col * 1.15, 1.0);
}
`,
  },
  {
    key: 'grade',
    label: 'Colour grade',
    code: `${head}
[expose, range(-3, 3), default(0), header("Tone")]
uniform float exposure;
[expose, range(0, 2), default(1)]
uniform float contrast;
[expose, range(0, 2), default(1)]
uniform float saturation;
[expose, range(-180, 180), default(0)]
uniform float hueShift;
[expose, color, default(1, 1, 1), header("Tint")]
uniform vec3 gain;
[expose, color, default(0, 0, 0)]
uniform vec3 lift;

vec3 hueRotate(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = texture(iChannel0, uv).rgb * exp2(exposure);
  col = (col - 0.5) * contrast + 0.5;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation);
  col = hueRotate(col, radians(hueShift));
  col = col * gain + lift * (1.0 - col);
  fragColor = vec4(max(col, 0.0), 1.0);
}
`,
  },
  {
    key: 'trails',
    label: 'Feedback trails',
    code: `${head}
[expose, range(0, 0.99), default(0.85)]
uniform float persistence;
[expose, range(0.9, 1.1), default(1.01)]
uniform float zoom;
[expose, range(-10, 10), default(0.5)]
uniform float twist;
[expose, color, default(1, 0.97, 0.94)]
uniform vec3 decayTint;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 cur = texture(iChannel0, uv).rgb;
  vec2 p = (uv - 0.5) * rot(radians(twist)) / zoom + 0.5;
  vec3 prev = texture(uPrev, p).rgb * decayTint;
  fragColor = vec4(max(cur, prev * persistence), 1.0);
}
`,
  },
  {
    key: 'kaleido',
    label: 'Kaleidoscope',
    code: `${head}
[expose, range(1, 16), default(6), step(1)]
uniform float segments;
[expose, range(-180, 180), default(0)]
uniform float angle;
[expose, range(0, 1), default(1)]
uniform float mixAmount;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (uv - 0.5) * vec2(iResolution.x / iResolution.y, 1.0);
  float a = atan(p.y, p.x) + radians(angle);
  float seg = TAU / max(1.0, floor(segments));
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 q = vec2(cos(a), sin(a)) * length(p);
  q.x /= iResolution.x / iResolution.y;
  vec3 k = texture(iChannel0, q + 0.5).rgb;
  fragColor = vec4(mix(texture(iChannel0, uv).rgb, k, mixAmount), 1.0);
}
`,
  },
  {
    key: 'pixelate',
    label: 'Pixelate',
    code: `${head}
[expose, range(1, 64), default(6)]
uniform float pixelSize;
[expose, range(2, 64), default(64), tooltip("Colour levels per channel")]
uniform float levels;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 cell = floor(fragCoord / pixelSize) * pixelSize + pixelSize * 0.5;
  vec3 col = texture(iChannel0, cell / iResolution.xy).rgb;
  col = floor(col * levels + 0.5) / levels;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'mirror',
    label: 'Mirror',
    code: `${head}
[expose, options("Left to right", "Right to left", "Top to bottom", "Bottom to top", "Quad")]
uniform int mode;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  if (mode == 0) uv.x = uv.x > 0.5 ? 1.0 - uv.x : uv.x;
  else if (mode == 1) uv.x = uv.x < 0.5 ? 1.0 - uv.x : uv.x;
  else if (mode == 2) uv.y = uv.y < 0.5 ? 1.0 - uv.y : uv.y;
  else if (mode == 3) uv.y = uv.y > 0.5 ? 1.0 - uv.y : uv.y;
  else uv = 0.5 - abs(uv - 0.5);
  fragColor = vec4(texture(iChannel0, uv).rgb, 1.0);
}
`,
  },
];

FX.push(...MORE_FX, ...GEN_FX, ...POST_FX, ...TIME_FX, ...COLOUR_FX, ...DEPTH_FX, ...SHAPE_FX);

/** Node data for a new effect node: its code, plus channel bindings some effects want (the LUT effect picks the
 *  project's newest LUT asset for iChannel1). */
export function fxNodeData(def: FxDef, assets: AssetRef[] = []): Record<string, unknown> {
  const data: Record<string, unknown> = { code: def.code, fx: def.key };
  if (def.key === 'lut') {
    const lut = [...assets].reverse().find((a) => a.kind === 'image' && (isLutFile(a.name) || /lut/i.test(a.name)));
    if (lut) data.channels = [{ kind: 'none' }, { kind: 'image', assetId: lut.id, filter: 'linear', wrap: 'clamp' }];
  }
  return data;
}


export function fxByKey(key: string): FxDef | undefined {
  return FX.find((f) => f.key === key);
}
