// Second batch of post effects: input image on iChannel0, [expose] params, editable code.
import type { FxDef } from './fx';

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

/**
 * Patches effect code saved in older projects (effect nodes keep their own copy of the code).
 * Each patch is a set of exact replacements, applied only when every old snippet is still present.
 */
/** The Merge layers `use alpha` control of layer n. */
const alphaDecl = (n: number) =>
  `[expose, toggle, default(0), label("use alpha"), tooltip("Cut the layer out by its alpha. A Render 3D's alpha is where its objects are: with Normal, solid objects (even black ones) cover what is below, and the empty background around them does not")]\nuniform float alpha${n};\n`;

export const RISO_SCREEN_DEFAULTS = [15, 75, 45] as const;
export const RISO_SCREEN_ANGLES = RISO_SCREEN_DEFAULTS.map((angle, index) => {
  const ink = index + 1;
  return `[expose, range(-180, 180), default(${angle}), unit("°"), label("ink ${ink} angle"), tooltip("Rotate this ink's dot screen")]
uniform float screenAngle${ink};`;
}).join('\n');

export const FX_PATCHES: Record<string, [string, string][][]> = {
  // blur: the tilt-shift band follows the angle (it was always horizontal)
  blur: [
    [
      [
        '[expose, header("Directional"), range(-180, 180), default(0), unit("°")]\nuniform float angle;\n[expose, header("Focus"), range(0, 1), default(0.5), label("focus position"), tooltip("Tilt-shift: height of the sharp band (0 bottom, 1 top)")]',
        '[expose, header("Direction"), range(-180, 180), default(0), unit("°"), tooltip("Directional: the direction of the streaks. Tilt-shift: the slant of the sharp band (0 = horizontal)")]\nuniform float angle;\n[expose, header("Focus"), range(0, 1), default(0.5), label("focus position"), tooltip("Tilt-shift: where the sharp band crosses the screen (0.5 = through the centre; at angle 0, 0 = bottom and 1 = top)")]',
      ],
      [
        '  if (mode == 2) r *= smoothstep(focusSize, focusSize + softness, abs(uv.y - focusY));',
        '  if (mode == 2) {\n    // distance from a band through the screen, slanted by angle (measured in screen heights, so 45° looks 45°)\n    float a = radians(angle);\n    vec2 n = vec2(-sin(a), cos(a));\n    vec2 q = (uv - 0.5) * vec2(iResolution.x / iResolution.y, 1.0);\n    r *= smoothstep(focusSize, focusSize + softness, abs(dot(q, n) - (focusY - 0.5)));\n  }',
      ],
    ],
  ],
  // outer glow: sample a mip level instead of 64 scattered full-res taps (was <10 fps when exporting wide halos)
  outerglow: [
    [
      ['vec4 shapeAt(vec2 uv) {\n  vec4 c = texture(iChannel0, uv);', 'vec4 shapeAt(vec2 uv, float lod) {\n  vec4 c = textureLod(iChannel0, uv, lod);'],
      [
        '  const int N = 64;\n',
        '  const int N = 64;\n  // read a mip level matching the tap spacing: smooth, and cache-friendly even for screen-sized halos\n  float lod = max(0.0, log2(rad * iResolution.y * 0.22) - 0.5);\n',
      ],
      ['vec4 s = shapeAt(uv + o);', 'vec4 s = shapeAt(uv + o, lod);'],
      ['float self = shapeAt(uv).a;', 'float self = shapeAt(uv, 0.0).a;'],
    ],
  ],
  // merge layers: per-layer "use alpha" (cut a layer out by its alpha, e.g. a Render 3D's objects)
  merge: [
    [
      ['uniform float key1;\n', 'uniform float key1;\n' + alphaDecl(1)],
      ['uniform float key2;\n', 'uniform float key2;\n' + alphaDecl(2)],
      ['uniform float key3;\n', 'uniform float key3;\n' + alphaDecl(3)],
      [
        'vec3 layer(vec3 col, vec4 src, int m, float opacity, float key) {\n  if (m == 0 || opacity <= 0.0) return col;\n  float k = key > 0.0 ? smoothstep(key - keySoftness, key + keySoftness, lum(src.rgb)) : 1.0;\n',
        'vec3 layer(vec3 col, vec4 src, int m, float opacity, float key, float useAlpha) {\n  if (m == 0 || opacity <= 0.0) return col;\n  float k = key > 0.0 ? smoothstep(key - keySoftness, key + keySoftness, lum(src.rgb)) : 1.0;\n  if (useAlpha > 0.5) k *= clamp(src.a, 0.0, 1.0);\n',
      ],
      ['mode1, opacity1, key1);', 'mode1, opacity1, key1, alpha1);'],
      ['mode2, opacity2, key2);', 'mode2, opacity2, key2, alpha2);'],
      ['mode3, opacity3, key3);', 'mode3, opacity3, key3, alpha3);'],
    ],
  ],
  // Riso: expose the original per-ink dot angles as controls.
  riso: [
    [
      ['uniform float dotSize;\n', 'uniform float dotSize;\n' + RISO_SCREEN_ANGLES + '\n'],
      [
        '    float ink = screenInk(cov, fragCoord, i == 0 ? 15.0 : i == 1 ? 75.0 : 45.0, fi, scale);',
        '    float ink = screenInk(cov, fragCoord, i == 0 ? screenAngle1 : i == 1 ? screenAngle2 : screenAngle3, fi, scale);',
      ],
    ],
    [
      ["  if (screen == 2) return cov;\n  float cell = dotSize * scale;", "  if (cov <= 0.0) return 0.0;\n  if (screen == 2) return cov;\n  float cell = dotSize * scale;"],
      ["  return cov > 0.98 ? 1.0 : smoothstep(rad + aa, rad - aa, dist);", "  return cov > 0.98 ? 1.0 : 1.0 - smoothstep(rad - aa, rad + aa, dist);"],
    ],
  ],
  // neon edges: keep the input's alpha instead of making everything opaque
  edges: [
    [
      [
        '  fragColor = vec4(texture(iChannel0, uv).rgb * keep + ec * e, 1.0);',
        '  // keep the input\'s alpha (a Render 3D\'s "where the objects are"), plus the edges themselves\n#define KEEP_ALPHA\n  fragColor = vec4(texture(iChannel0, uv).rgb * keep + ec * e, max(texture(iChannel0, uv).a, e));',
      ],
    ],
  ],
};
/**
 * Fixes for scene preset code saved by earlier versions. Nodes don't record which preset they came from, so each
 * patch is an exact, preset-specific line: user code that doesn't contain it is left alone.
 */
export const PRESET_PATCHES: [string, string][] = [
  // Matrix rain ran upwards
  [
    '  float head = fract(-iTime * speed * (0.3 + colSeed) * 0.2 + colSeed) * (rows + trail);',
    '  float head = fract(iTime * speed * (0.3 + colSeed) * 0.2 + colSeed) * (rows + trail); // grows = falls',
  ],
];
export function upgradePresetCode(code: string): string {
  for (const [from, to] of PRESET_PATCHES) if (code.includes(from)) code = code.replace(from, to);
  return code;
}

export function upgradeFxCode(key: string, code: string): string {
  for (const patch of FX_PATCHES[key] ?? []) {
    if (patch.every(([from]) => code.includes(from))) for (const [from, to] of patch) code = code.replace(from, to);
  }
  return code;
}

export const MORE_FX: FxDef[] = [
  {
    key: 'merge',
    label: 'Merge layers (stack up to 4 images)',
    code: `// Merge layers: iChannel0 = bottom layer, iChannel1..3 are stacked on top in order.
// Each layer has a blend mode, opacity and a luma key (dark parts become see-through), plus its own
// offset / zoom. Unwired layers are black, which Screen / Add / Lighten (the defaults) leave untouched.
#include "common"

[expose, header("Base (iChannel0)"), range(0, 2), default(1), label("brightness")]
uniform float base;

[expose, header("Layer 1 (iChannel1)"), options("Off", "Normal", "Add", "Screen", "Multiply", "Overlay", "Difference", "Lighten", "Darken", "Subtract"), default(3)]
uniform int mode1;
[expose, range(0, 1), default(1)]
uniform float opacity1;
[expose, range(0, 1), default(0), tooltip("Luma key: parts darker than this become see-through")]
uniform float key1;
[expose, toggle, default(0), label(\"use alpha\"), tooltip(\"Cut the layer out by its alpha. A Render 3D's alpha is where its objects are: with Normal, solid objects (even black ones) cover what is below, and the empty background around them does not\")]
uniform float alpha1;
[expose, range(0.5, 3), default(1)]
uniform float zoom1;
[expose, range(-1, 1), default(0, 0)]
uniform vec2 offset1;

[expose, header("Layer 2 (iChannel2)"), options("Off", "Normal", "Add", "Screen", "Multiply", "Overlay", "Difference", "Lighten", "Darken", "Subtract"), default(3)]
uniform int mode2;
[expose, range(0, 1), default(1)]
uniform float opacity2;
[expose, range(0, 1), default(0)]
uniform float key2;
[expose, toggle, default(0), label(\"use alpha\"), tooltip(\"Cut the layer out by its alpha. A Render 3D's alpha is where its objects are: with Normal, solid objects (even black ones) cover what is below, and the empty background around them does not\")]
uniform float alpha2;
[expose, range(0.5, 3), default(1)]
uniform float zoom2;
[expose, range(-1, 1), default(0, 0)]
uniform vec2 offset2;

[expose, header("Layer 3 (iChannel3)"), options("Off", "Normal", "Add", "Screen", "Multiply", "Overlay", "Difference", "Lighten", "Darken", "Subtract"), default(3)]
uniform int mode3;
[expose, range(0, 1), default(1)]
uniform float opacity3;
[expose, range(0, 1), default(0)]
uniform float key3;
[expose, toggle, default(0), label(\"use alpha\"), tooltip(\"Cut the layer out by its alpha. A Render 3D's alpha is where its objects are: with Normal, solid objects (even black ones) cover what is below, and the empty background around them does not\")]
uniform float alpha3;
[expose, range(0.5, 3), default(1)]
uniform float zoom3;
[expose, range(-1, 1), default(0, 0)]
uniform vec2 offset3;

[expose, header("Key"), range(0.01, 0.5), default(0.1), tooltip("Softness of every luma key")]
uniform float keySoftness;

float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 blendMode(int m, vec3 a, vec3 b) {
  if (m == 2) return a + b;
  if (m == 3) return 1.0 - (1.0 - clamp(a, 0.0, 1.0)) * (1.0 - clamp(b, 0.0, 1.0));
  if (m == 4) return a * b;
  if (m == 5) return mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a));
  if (m == 6) return abs(a - b);
  if (m == 7) return max(a, b);
  if (m == 8) return min(a, b);
  if (m == 9) return max(a - b, 0.0);
  return b;
}
vec2 layerUv(vec2 uv, float zoom, vec2 offset) { return (uv - 0.5) / zoom + 0.5 - offset * 0.5; }
vec3 layer(vec3 col, vec4 src, int m, float opacity, float key, float useAlpha) {
  if (m == 0 || opacity <= 0.0) return col;
  float k = key > 0.0 ? smoothstep(key - keySoftness, key + keySoftness, lum(src.rgb)) : 1.0;
  if (useAlpha > 0.5) k *= clamp(src.a, 0.0, 1.0);
  return mix(col, blendMode(m, col, src.rgb), opacity * k);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = texture(iChannel0, uv).rgb * base;
  col = layer(col, texture(iChannel1, layerUv(uv, zoom1, offset1)), mode1, opacity1, key1, alpha1);
  col = layer(col, texture(iChannel2, layerUv(uv, zoom2, offset2)), mode2, opacity2, key2, alpha2);
  col = layer(col, texture(iChannel3, layerUv(uv, zoom3, offset3)), mode3, opacity3, key3, alpha3);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'outerglow',
    label: 'Outer glow (halo around 3D objects)',
    code: `// Outer glow: a soft halo around the shapes in iChannel0, from their shape (a Render 3D's alpha = where the
// objects are) or from their brightness. Works on dark or textured objects too, unlike Bloom.
// Put it straight after a Render 3D (Outliner > + Add effect, or wire Render 3D -> iChannel0).
#include "common"
#include "noise"

[expose, header("Glow"), color, default(1.0, 0.45, 0.9)]
uniform vec3 color;
[expose, range(0, 6), default(2)]
uniform float intensity;
[expose, range(0.002, 0.25), default(0.05), tooltip("Halo size, as a fraction of the screen height")]
uniform float radius;
[expose, range(0.3, 4), default(1.2), tooltip("Higher = tighter halo that fades faster")]
uniform float falloff;
[expose, range(0, 1), default(0.3), tooltip("Thicken the shape before glowing (a harder, wider core)")]
uniform float spread;
[expose, range(0, 1), default(0), tooltip("Glow inside the shapes' edges too")]
uniform float inner;
[expose, toggle, default(1), tooltip("Only glow outside the shapes (keep the objects clean)")]
uniform float behind;

[expose, header("Source"), options("Object shape (Render 3D alpha)", "Brightness")]
uniform int source;
[expose, range(0, 1), default(0.5), tooltip("Brightness source: only parts brighter than this glow")]
uniform float threshold;
[expose, toggle, default(0), tooltip("Tint the halo with the colours of the image instead of a flat colour")]
uniform float imageColour;

[expose, header("Animation"), range(0, 2), default(0), tooltip("Halo swells on the beat")]
uniform float beatPulse;
[expose, range(0, 2), default(0), tooltip("Cycle the halo through a rainbow (cycles per second)")]
uniform float hueCycle;
[expose, range(0, 1), default(0), tooltip("Electric flicker")]
uniform float flicker;

vec4 shapeAt(vec2 uv, float lod) {
  vec4 c = textureLod(iChannel0, uv, lod);
  float m = source == 0 ? c.a : smoothstep(threshold - 0.1, threshold + 0.1, dot(c.rgb, vec3(0.299, 0.587, 0.114)));
  m = clamp(m * (1.0 + spread * 4.0), 0.0, 1.0);
  return vec4(c.rgb * m, m);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float pulse = 1.0 + beatPulse * pow(1.0 - fract(uBeat), 3.0);
  float rad = radius * pulse;
  vec2 aspect = vec2(iResolution.y / iResolution.x, 1.0);

  // gather the shape over a disc (golden-angle spiral, rotated per pixel so sparse taps become fine grain)
  float jitter = hash21(fragCoord) * 6.2831853;
  float acc = 0.0, wsum = 0.0;
  vec3 tint = vec3(0.0);
  const int N = 64;
  // read a mip level matching the tap spacing: smooth, and cache-friendly even for screen-sized halos
  float lod = max(0.0, log2(rad * iResolution.y * 0.22) - 0.5);
  for (int i = 0; i < N; i++) {
    float f = (float(i) + 0.5) / float(N);
    float r = sqrt(f);
    float a = float(i) * 2.39996323 + jitter;
    vec2 o = vec2(cos(a), sin(a)) * r * rad * aspect;
    float w = exp(-r * r * 3.0 * falloff);
    vec4 s = shapeAt(uv + o, lod);
    acc += s.a * w;
    tint += s.rgb * w;
    wsum += w;
  }
  // coverage of the disc -> halo strength (boosted so a thin shape still glows clearly)
  float halo = 1.0 - pow(1.0 - clamp(acc / wsum * 1.6, 0.0, 1.0), 2.0);
  tint = tint / max(acc, 1e-4);

  float self = shapeAt(uv, 0.0).a;
  float outside = behind > 0.5 ? 1.0 - self : 1.0;
  float glowAmt = halo * outside + inner * halo * self * (1.0 - halo);
  glowAmt *= 1.0 - flicker * 0.6 * (0.5 + 0.5 * sin(iTime * 47.0) * sin(iTime * 13.0 + 1.3)) * step(0.5, hash11(floor(iTime * 20.0)));

  vec3 gc = imageColour > 0.5 ? tint : color;
  if (hueCycle > 0.0) gc *= palette(iTime * hueCycle + uv.x * 0.3, vec3(0.6), vec3(0.4), vec3(1.0), vec3(0.0, 0.33, 0.67)) * 1.4;
  vec3 col = src.rgb + gc * glowAmt * intensity * pulse;
  fragColor = vec4(col, max(src.a, clamp(glowAmt, 0.0, 1.0)));
}
`,
  },
  {
    key: 'blendmask',
    label: 'Blend / mask (A + B through a mask)',
    code: `// Blend / mask: iChannel0 = A (base), iChannel1 = B (layer), iChannel2 = mask.
// Wire a Render 3D into "mask" to use its objects as a stencil (its alpha = where the objects are),
// or any shader / scene for luminance masks. Edit freely; [expose] uniforms are animatable.
#include "common"

[expose, header("Blend"), options("Normal", "Add", "Multiply", "Screen", "Overlay", "Difference", "Subtract", "Lighten", "Darken", "Colour dodge")]
uniform int mode;
[expose, range(0, 1), default(1)]
uniform float opacity;
[expose, header("Mask"), options("Mask alpha (3D objects)", "Mask luminance", "B alpha", "B luminance", "A luminance", "No mask")]
uniform int maskSource;
[expose, toggle, default(0), tooltip("Swap inside and outside")]
uniform float invert;
[expose, range(0, 1), default(0), tooltip("Hard cut-off (0 = use the mask as is)")]
uniform float threshold;
[expose, range(0, 0.5), default(0.05)]
uniform float feather;
[expose, range(0, 0.05), default(0), tooltip("Grow (+) or shrink (-) the mask, in screen widths")]
uniform float grow;
[expose, header("Edge"), range(0, 4), default(0), tooltip("Glow along the mask edge")]
uniform float edgeGlow;
[expose, range(0.001, 0.03), default(0.006)]
uniform float edgeWidth;
[expose, color, default(1.0, 0.5, 0.9)]
uniform vec3 edgeColor;

float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float rawMask(vec2 uv) {
  vec4 m = texture(iChannel2, uv);
  vec4 b = texture(iChannel1, uv);
  float r = 1.0;
  if (maskSource == 0) r = m.a;
  else if (maskSource == 1) r = lum(m.rgb);
  else if (maskSource == 2) r = b.a;
  else if (maskSource == 3) r = lum(b.rgb);
  else if (maskSource == 4) r = lum(texture(iChannel0, uv).rgb);
  return r;
}
float maskAt(vec2 uv) {
  float m = rawMask(uv);
  if (grow != 0.0) {
    // cheap dilate / erode: max / min over a ring of 8 taps
    vec2 r = vec2(abs(grow)) * vec2(1.0, iResolution.x / iResolution.y);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      float s = rawMask(uv + vec2(cos(a), sin(a)) * r);
      m = grow > 0.0 ? max(m, s) : min(m, s);
    }
  }
  if (threshold > 0.0) m = smoothstep(threshold - feather, threshold + feather, m);
  return invert > 0.5 ? 1.0 - m : m;
}
vec3 blend(vec3 a, vec3 b) {
  if (mode == 1) return a + b;
  if (mode == 2) return a * b;
  if (mode == 3) return 1.0 - (1.0 - a) * (1.0 - b);
  if (mode == 4) return mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a));
  if (mode == 5) return abs(a - b);
  if (mode == 6) return max(a - b, 0.0);
  if (mode == 7) return max(a, b);
  if (mode == 8) return min(a, b);
  if (mode == 9) return a / max(1.0 - b, 1e-3);
  return b;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 a = texture(iChannel0, uv).rgb;
  vec3 b = texture(iChannel1, uv).rgb;
  float m = maskAt(uv);
  vec3 col = mix(a, blend(a, b), m * opacity);
  if (edgeGlow > 0.0) {
    vec2 px = vec2(edgeWidth, edgeWidth * iResolution.x / iResolution.y);
    float gx = maskAt(uv + vec2(px.x, 0.0)) - maskAt(uv - vec2(px.x, 0.0));
    float gy = maskAt(uv + vec2(0.0, px.y)) - maskAt(uv - vec2(0.0, px.y));
    col += edgeColor * clamp(length(vec2(gx, gy)), 0.0, 1.0) * edgeGlow;
  }
  fragColor = vec4(col, max(m, texture(iChannel0, uv).a));
}
`,
  },
  {
    key: 'displacemap',
    label: 'Displace by map (refract through 3D / any image)',
    code: `${head}
// iChannel0 = image to bend, iChannel1 = the map that bends it (e.g. a Render 3D of glass letters, or a noise shader)
[expose, range(-0.2, 0.2), default(0.04)]
uniform float amount;
[expose, options("Luminance slope", "Red/green as XY", "Alpha slope (3D objects)")]
uniform int source;
[expose, range(0.5, 8), default(2), tooltip("Slope sampling distance in pixels")]
uniform float spread;
[expose, range(0, 0.05), default(0.004), tooltip("Split colours as they bend")]
uniform float dispersion;

float h(vec2 uv) {
  vec4 m = texture(iChannel1, uv);
  return source == 2 ? m.a : dot(m.rgb, vec3(0.299, 0.587, 0.114));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 o;
  if (source == 1) o = texture(iChannel1, uv).rg * 2.0 - 1.0;
  else {
    vec2 px = spread / iResolution.xy;
    o = vec2(h(uv + vec2(px.x, 0.0)) - h(uv - vec2(px.x, 0.0)), h(uv + vec2(0.0, px.y)) - h(uv - vec2(0.0, px.y))) * 4.0;
  }
  vec2 d = o * amount;
  vec3 col;
  col.r = texture(iChannel0, uv + d * (1.0 + dispersion * 40.0)).r;
  col.g = texture(iChannel0, uv + d).g;
  col.b = texture(iChannel0, uv + d * (1.0 - dispersion * 40.0)).b;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'dither',
    label: 'Retro dither',
    code: `${head}
[expose, options("Bayer 4x4", "Bayer 8x8")]
uniform int matrix;
[expose, range(2, 16), default(4), step(1), tooltip("Colour levels per channel (2 = 8-colour)")]
uniform float levels;
[expose, range(1, 8), default(2), step(1), label("pixel size")]
uniform float pixelSize;
[expose, toggle, default(0), tooltip("Map to two colours (1-bit)")]
uniform float oneBit;
[expose, color, default(0.06, 0.05, 0.1)]
uniform vec3 dark;
[expose, color, default(0.75, 0.95, 0.6)]
uniform vec3 bright;

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return float(m[q.y * 4 + q.x]) / 16.0;
}
float bayer8(vec2 p) {
  return (bayer4(p) + bayer4(floor(p / 4.0)) / 4.0) / (1.0 + 1.0 / 4.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 cell = floor(fragCoord / pixelSize);
  vec3 col = texture(iChannel0, (cell * pixelSize + pixelSize * 0.5) / iResolution.xy).rgb;
  float th = (matrix == 1 ? bayer8(cell) : bayer4(cell)) - 0.5;
  if (oneBit > 0.5) {
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(dark, bright, step(0.5, l + th * 0.9));
  } else {
    float n = max(levels - 1.0, 1.0);
    col = floor(col * n + 0.5 + th) / n;
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'vhs',
    label: 'VHS tape',
    code: `${head}
[expose, range(0, 1), default(0.5), tooltip("Line wobble")]
uniform float wobble;
[expose, range(0, 0.02), default(0.004), tooltip("Colour bleed")]
uniform float bleed;
[expose, range(0, 1), default(0.3)]
uniform float noise;
[expose, range(0, 1), default(0.4), tooltip("Rolling tracking band")]
uniform float tracking;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float line = floor(uv.y * iResolution.y / 2.0);
  uv.x += (hash21(vec2(line, floor(iTime * 30.0))) - 0.5) * 0.004 * wobble;
  float band = smoothstep(0.08, 0.0, abs(fract(uv.y - iTime * 0.15) - 0.5)) * tracking;
  uv.x += band * 0.02 * sin(uv.y * 200.0 + iTime * 20.0);
  vec3 col;
  col.r = texture(iChannel0, uv + vec2(bleed, 0.0)).r;
  col.g = texture(iChannel0, uv).g;
  col.b = texture(iChannel0, uv - vec2(bleed, 0.0)).b;
  col += (hash21(fragCoord + fract(iTime) * 100.0) - 0.5) * noise * 0.3;
  col += band * 0.15;
  col *= 0.92 + 0.08 * sin(uv.y * iResolution.y * 1.5);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'zoomblur',
    label: 'Zoom blur',
    code: `${head}
[expose, range(0, 0.3), default(0.06)]
uniform float strength;
[expose, range(0, 2), default(1), tooltip("Extra blur on every beat")]
uniform float onBeat;
[expose, range(0, 1), default(0.5)]
uniform vec2 center;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float s = strength * (1.0 + onBeat * pow(1.0 - fract(uBeat), 3.0) * 3.0);
  vec2 dir = uv - center;
  vec3 col = vec3(0.0);
  for (float i = 0.0; i < 24.0; i++) col += texture(iChannel0, center + dir * (1.0 - s * i / 24.0)).rgb;
  fragColor = vec4(col / 24.0, 1.0);
}
`,
  },
  {
    key: 'edges',
    label: 'Neon edges',
    code: `${head}
[expose, range(0, 10), default(3)]
uniform float strength;
[expose, range(0, 1), default(0.15), tooltip("Keep this much of the original image")]
uniform float keep;
[expose, color, default(0.3, 1.0, 0.9)]
uniform vec3 color;
[expose, range(0, 1), default(0), tooltip("Rainbow edges")]
uniform float rainbow;

float lum(vec2 uv) { return dot(texture(iChannel0, uv).rgb, vec3(0.299, 0.587, 0.114)); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 px = 1.0 / iResolution.xy;
  float gx = lum(uv + vec2(px.x, 0.0)) - lum(uv - vec2(px.x, 0.0));
  float gy = lum(uv + vec2(0.0, px.y)) - lum(uv - vec2(0.0, px.y));
  float e = clamp(length(vec2(gx, gy)) * strength, 0.0, 1.0);
  vec3 ec = mix(color, palette(uv.x + iTime * 0.2, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.67)), rainbow);
  // keep the input's alpha (a Render 3D's \"where the objects are\"), plus the edges themselves
#define KEEP_ALPHA
  fragColor = vec4(texture(iChannel0, uv).rgb * keep + ec * e, max(texture(iChannel0, uv).a, e));
}
`,
  },
  {
    key: 'halftone',
    label: 'Halftone',
    code: `${head}
[expose, range(3, 40), default(10), label("dot spacing")]
uniform float spacing;
[expose, range(-90, 90), default(45)]
uniform float angle;
[expose, toggle, default(0), tooltip("Keep colours instead of ink")]
uniform float colour;
[expose, color, default(0.05, 0.05, 0.1)]
uniform vec3 ink;
[expose, color, default(0.95, 0.92, 0.85)]
uniform vec3 paper;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = rot(radians(angle)) * fragCoord;
  vec2 cell = floor(p / spacing) * spacing + spacing * 0.5;
  vec2 c = rot(-radians(angle)) * cell;
  vec3 src = texture(iChannel0, c / iResolution.xy).rgb;
  float l = dot(src, vec3(0.299, 0.587, 0.114));
  float r = spacing * 0.5 * sqrt(1.0 - l) * 1.2;
  float d = length(p - cell);
  float dotMask = smoothstep(r, r - 1.0, d);
  vec3 col = colour > 0.5 ? mix(paper, src, dotMask) : mix(paper, ink, dotMask);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'strobe',
    label: 'Beat strobe / invert',
    code: `${head}
[expose, options("Flash", "Invert", "Black")]
uniform int mode;
[expose, range(0, 1), default(0.6)]
uniform float amount;
[expose, range(0.25, 8), default(1), tooltip("Strobes per beat")]
uniform float rate;
[expose, range(0.02, 1), default(0.2), tooltip("Fraction of each pulse that is lit")]
uniform float duty;
[expose, color, default(1, 1, 1)]
uniform vec3 color;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 col = texture(iChannel0, fragCoord / iResolution.xy).rgb;
  float on = step(fract(uBeat * rate), duty) * amount;
  if (mode == 0) col = mix(col, color, on);
  else if (mode == 1) col = mix(col, 1.0 - col, on);
  else col = mix(col, vec3(0.0), on);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'displace',
    label: 'Wave displace',
    code: `${head}
[expose, range(0, 0.1), default(0.015)]
uniform float amount;
[expose, range(0, 60), default(12)]
uniform float frequency;
[expose, range(0, 10), default(2)]
uniform float speed;
[expose, options("Sine waves", "Noise", "Ripple")]
uniform int kind;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 o;
  if (kind == 0) o = vec2(sin(uv.y * frequency + iTime * speed), cos(uv.x * frequency * 0.8 + iTime * speed));
  else if (kind == 1) o = vec2(vnoise(uv * frequency + iTime * speed), vnoise(uv * frequency - iTime * speed + 7.0)) * 2.0 - 1.0;
  else {
    vec2 d = uv - 0.5;
    o = normalize(d + 1e-4) * sin(length(d) * frequency * 3.0 - iTime * speed * 3.0);
  }
  fragColor = vec4(texture(iChannel0, uv + o * amount).rgb, 1.0);
}
`,
  },
  {
    key: 'duotone',
    label: 'Duotone',
    code: `${head}
[expose, color, default(0.1, 0.0, 0.3)]
uniform vec3 shadows;
[expose, color, default(1.0, 0.6, 0.2)]
uniform vec3 highlights;
[expose, range(0.2, 3), default(1)]
uniform float contrast;
[expose, range(0, 1), default(1)]
uniform float mixAmount;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 src = texture(iChannel0, fragCoord / iResolution.xy).rgb;
  float l = clamp((dot(src, vec3(0.299, 0.587, 0.114)) - 0.5) * contrast + 0.5, 0.0, 1.0);
  fragColor = vec4(mix(src, mix(shadows, highlights, l), mixAmount), 1.0);
}
`,
  },
  {
    key: 'ascii',
    label: 'ASCII / text mode',
    code: `${head}
[expose, range(4, 32), default(10), label("cell size")]
uniform float cell;
[expose, toggle, default(1), tooltip("Keep the source colours")]
uniform float colour;
[expose, color, default(0.3, 1.0, 0.4)]
uniform vec3 mono;

// 5x5 glyphs (as bitmasks) from dark to bright: ' . : - = + * # % @'
float glyphBit(float n, vec2 p) {
  p = floor(p * vec2(-4.0, 4.0) + 2.5);
  if (clamp(p.x, 0.0, 4.0) == p.x && clamp(p.y, 0.0, 4.0) == p.y) {
    float i = p.x + 5.0 * p.y;
    if (int(mod(n / exp2(i), 2.0)) == 1) return 1.0;
  }
  return 0.0;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 c = floor(fragCoord / cell) * cell;
  vec3 src = texture(iChannel0, (c + cell * 0.5) / iResolution.xy).rgb;
  float l = dot(src, vec3(0.299, 0.587, 0.114));
  float n = 0.0;
  if (l > 0.1) n = 4096.0;
  if (l > 0.2) n = 65600.0;
  if (l > 0.3) n = 332772.0;
  if (l > 0.4) n = 15255086.0;
  if (l > 0.5) n = 23385164.0;
  if (l > 0.6) n = 15252014.0;
  if (l > 0.7) n = 13199452.0;
  if (l > 0.8) n = 11512810.0;
  vec2 p = mod(fragCoord / (cell * 0.5), 2.0) - 1.0;
  float g = glyphBit(n, p);
  vec3 col = (colour > 0.5 ? src : mono) * g;
  fragColor = vec4(col, 1.0);
}
`,
  },
];
