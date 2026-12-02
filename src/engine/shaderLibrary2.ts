// Second batch of scene presets (classic demo effects). Shadertoy-style code with [expose] params.
import type { ShaderPreset } from './shaderLibrary';

const H = `#include "common"\n#include "noise"\n`;

export const MORE_PRESETS: ShaderPreset[] = [
  {
    key: 'dotsphere',
    label: 'Vector dot sphere',
    category: 'Classic',
    code: `// Rotating sphere of dots ("vector balls")
${H}
[expose, header("Sphere"), range(4, 40), default(18), step(1)]
uniform float rings;
[expose, range(0.1, 0.6), default(0.32)]
uniform float radius;
[expose, range(0, 3), default(0.7)]
uniform float spinSpeed;
[expose, range(0.002, 0.03), default(0.008), label("dot size")]
uniform float dotSize;
[expose, range(0, 1), default(0.3), tooltip("Sphere breathes with the bass")]
uniform float bassPump;
[expose, header("Colour"), color, default(0.4, 0.8, 1.0)]
uniform vec3 nearColor;
[expose, color, default(0.15, 0.05, 0.4)]
uniform vec3 farColor;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec3 col = vec3(0.0);
  float R = radius * (1.0 + bassPump * uFFT.x * 0.5);
  for (float i = 0.0; i < 40.0; i++) {
    if (i >= rings) break;
    float lat = (i + 0.5) / rings * PI - PI * 0.5;
    float count = max(3.0, floor(rings * 2.0 * cos(lat)));
    for (float j = 0.0; j < 80.0; j++) {
      if (j >= count) break;
      float lon = j / count * TAU;
      vec3 p = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon)) * R;
      p.xz *= rot(iTime * spinSpeed);
      p.yz *= rot(iTime * spinSpeed * 0.6);
      float persp = 1.0 / (1.6 - p.z);
      vec2 sp = p.xy * persp;
      float depth = clamp(p.z / R * 0.5 + 0.5, 0.0, 1.0);
      float s = dotSize * persp * (0.6 + depth);
      float d = length(uv - sp);
      col += mix(farColor, nearColor, depth) * smoothstep(s, s * 0.3, d);
    }
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'synthwave',
    label: 'Synthwave mountains',
    category: 'Backdrop',
    code: `// Neon grid floor, wireframe mountains, striped sun
${H}
[expose, header("Motion"), range(0, 10), default(3)]
uniform float speed;
[expose, range(0.1, 0.7), default(0.4)]
uniform float horizon;
[expose, header("Mountains"), range(0, 0.5), default(0.18)]
uniform float mountainHeight;
[expose, header("Colour"), color, default(1.0, 0.2, 0.9)]
uniform vec3 gridColor;
[expose, color, default(1.0, 0.75, 0.2)]
uniform vec3 sunTop;
[expose, color, default(1.0, 0.1, 0.5)]
uniform vec3 sunBottom;
[expose, color, default(0.03, 0.0, 0.08)]
uniform vec3 sky;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float asp = iResolution.x / iResolution.y;
  vec3 col = mix(sky * 2.0, sky, uv.y);
  if (uv.y > horizon) {
    vec2 s = vec2((uv.x - 0.5) * asp, uv.y - horizon - 0.18);
    float sun = smoothstep(0.2, 0.195, length(s));
    float stripes = step(0.0, sin((uv.y - horizon) * 120.0 + iTime * 2.0) + 1.0 - (uv.y - horizon) * 10.0);
    col = mix(col, mix(sunBottom, sunTop, clamp(s.y * 3.0 + 0.6, 0.0, 1.0)), sun * stripes);
    // mountains: layered noise ridge with glowing edge
    float x = uv.x * 6.0;
    float m = horizon + mountainHeight * (fbm(vec2(x, 1.0)) * 1.4 - 0.2) * (0.4 + abs(uv.x - 0.5) * 2.0);
    if (uv.y < m) col = sky * 0.5 + gridColor * 0.15 * smoothstep(0.02, 0.0, abs(fract(x * 4.0) - 0.5) - 0.48);
    col += gridColor * smoothstep(0.004, 0.0, abs(uv.y - m)) * 0.8;
  } else {
    float y = (horizon - uv.y) / horizon;
    float z = 1.0 / max(y, 0.001);
    vec2 g = vec2((uv.x - 0.5) * z * 3.0, z + iTime * speed);
    vec2 f = abs(fract(g) - 0.5);
    float line = smoothstep(0.04 * z * 0.3, 0.0, min(f.x, f.y) - 0.0) ;
    col = sky * 0.4 + gridColor * line * (0.4 + uFFT.x) * smoothstep(0.0, 0.15, y);
    col += gridColor * 0.25 * exp(-y * 8.0);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'truchet',
    label: 'Truchet tiles',
    category: 'Classic',
    code: `// Animated Truchet arcs
${H}
[expose, header("Tiles"), range(2, 30), default(10)]
uniform float scale;
[expose, range(0.02, 0.3), default(0.08), label("line width")]
uniform float width;
[expose, range(0, 3), default(0.5)]
uniform float flowSpeed;
[expose, range(0, 1), default(0.3), tooltip("Tiles flip on the beat")]
uniform float flipOnBeat;
[expose, header("Colour"), color, default(0.3, 1.0, 0.8)]
uniform vec3 lineColor;
[expose, color, default(0.04, 0.02, 0.1)]
uniform vec3 background;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * scale;
  vec2 id = floor(uv);
  vec2 f = fract(uv) - 0.5;
  float h = hash21(id + floor(uBeat) * flipOnBeat * 7.0);
  if (h < 0.5) f.x = -f.x;
  vec2 c = f - sign(f.x + f.y + 1e-4) * 0.5;
  float d = abs(length(c) - 0.5);
  float a = atan(c.y, c.x);
  float flow = 0.5 + 0.5 * sin(a * 4.0 + iTime * flowSpeed * 6.0 * (mod(id.x + id.y, 2.0) * 2.0 - 1.0));
  vec3 col = mix(background, lineColor * (0.5 + flow), smoothstep(width, width * 0.6, d));
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'hexgrid',
    label: 'Hex pulse grid',
    category: 'Backdrop',
    code: `// Hexagon grid with audio pulses rippling outward
${H}
[expose, header("Grid"), range(2, 30), default(9)]
uniform float scale;
[expose, range(0.0, 0.2), default(0.04), label("edge width")]
uniform float edge;
[expose, range(0, 5), default(2), tooltip("Ripple speed")]
uniform float ripple;
[expose, range(0, 3), default(1.2), tooltip("Bass drives the pulse")]
uniform float bass;
[expose, header("Colour"), color, default(0.1, 0.7, 1.0)]
uniform vec3 color;
[expose, color, default(1.0, 0.3, 0.6)]
uniform vec3 pulseColor;

vec4 hexCoords(vec2 uv) {
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(uv, r) - h;
  vec2 b = mod(uv - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  return vec4(gv, uv - gv);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * scale;
  vec4 h = hexCoords(uv);
  vec2 p = abs(h.xy);
  float d = max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  float border = smoothstep(0.5 - edge, 0.5, d);
  float dist = length(h.zw) / scale;
  float wave = 0.5 + 0.5 * sin(dist * 18.0 - iTime * ripple * 3.0);
  float pulse = pow(wave, 6.0) * (0.3 + uFFT.x * bass);
  vec3 col = color * border + pulseColor * pulse * (1.0 - border) * (0.3 + hash21(h.zw) * 0.7);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'matrix',
    label: 'Matrix rain',
    category: 'Classic',
    code: `// Falling glyph rain
${H}
[expose, header("Rain"), range(10, 120), default(48), step(1)]
uniform float columns;
[expose, range(0, 5), default(1.5)]
uniform float speed;
[expose, range(2, 40), default(14), tooltip("Trail length in glyphs")]
uniform float trail;
[expose, color, default(0.25, 1.0, 0.45)]
uniform vec3 color;

float glyph(vec2 p, float seed) {
  // 5x5 pixel random glyph
  vec2 c = floor(p * 5.0);
  if (c.x < 0.0 || c.y < 0.0 || c.x > 4.0 || c.y > 4.0) return 0.0;
  return step(0.5, hash21(c + seed * 13.1));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float cols = columns;
  float rows = cols * iResolution.y / iResolution.x;
  vec2 cell = vec2(floor(uv.x * cols), floor(uv.y * rows));
  vec2 f = fract(vec2(uv.x * cols, uv.y * rows));
  float colSeed = hash11(cell.x * 3.7);
  float head = fract(iTime * speed * (0.3 + colSeed) * 0.2 + colSeed) * (rows + trail); // grows = falls
  float k = head - (rows - cell.y);
  float b = (k > 0.0 && k < trail) ? 1.0 - k / trail : 0.0;
  float g = glyph(f * 1.1 - 0.05, cell.x + cell.y * 31.0 + floor(iTime * 8.0 * hash11(cell.y)));
  vec3 col = color * g * b;
  col += vec3(0.8, 1.0, 0.85) * g * step(0.0, k) * step(k, 1.0);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'galaxy',
    label: 'Spiral galaxy',
    category: 'Backdrop',
    code: `// Rotating spiral galaxy with dust
${H}
[expose, header("Galaxy"), range(1, 6), default(2), step(1)]
uniform float arms;
[expose, range(0, 2), default(0.15)]
uniform float rotationSpeed;
[expose, range(1, 10), default(4.5), tooltip("How tightly the arms wind")]
uniform float winding;
[expose, range(0.2, 2), default(1)]
uniform float brightness;
[expose, header("Colour"), color, default(1.0, 0.85, 0.6)]
uniform vec3 core;
[expose, color, default(0.4, 0.5, 1.0)]
uniform vec3 armColor;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * 2.2;
  uv.y *= 1.6; // tilt
  float r = length(uv);
  float a = atan(uv.y, uv.x) - iTime * rotationSpeed;
  float spiral = sin(a * arms + log(r + 1e-3) * winding);
  float armMask = smoothstep(0.0, 1.0, spiral) * exp(-r * 1.3);
  float dust = fbm(vec2(a * 2.0, r * 6.0) + iTime * 0.05);
  vec3 col = armColor * armMask * (0.5 + dust) * 1.5;
  col += core * exp(-r * 6.0) * 1.5;
  col += vec3(1.0) * step(0.997, hash21(floor(fragCoord * 0.7))) * 0.8; // stars
  fragColor = vec4(col * brightness, 1.0);
}
`,
  },
  {
    key: 'aurora',
    label: 'Aurora',
    category: 'Backdrop',
    code: `// Northern lights curtains over a night sky
${H}
[expose, header("Aurora"), range(0, 2), default(0.3)]
uniform float speed;
[expose, range(0.5, 4), default(1.5)]
uniform float intensity;
[expose, range(1, 6), default(3), step(1)]
uniform float layers;
[expose, header("Colour"), color, default(0.1, 1.0, 0.5)]
uniform vec3 low;
[expose, color, default(0.6, 0.2, 1.0)]
uniform vec3 high;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = mix(vec3(0.0, 0.01, 0.04), vec3(0.02, 0.04, 0.12), uv.y);
  for (float i = 0.0; i < 6.0; i++) {
    if (i >= layers) break;
    float x = uv.x * (2.0 + i) + iTime * speed * (0.5 + i * 0.2);
    float curtainY = 0.55 + 0.15 * (fbm(vec2(x, i * 3.1)) - 0.5) * 2.0 + i * 0.05;
    float d = uv.y - curtainY;
    float band = exp(-max(d, 0.0) * 6.0) * smoothstep(-0.02, 0.02, d);
    float rays = 0.6 + 0.4 * vnoise(vec2(x * 8.0, iTime * speed * 2.0));
    col += mix(low, high, clamp(d * 3.0, 0.0, 1.0)) * band * rays * intensity * 0.35;
  }
  col += vec3(1.0) * step(0.998, hash21(floor(fragCoord))) * uv.y;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'clouds',
    label: 'Cloudy sky',
    category: 'Backdrop',
    code: `// Drifting fbm clouds with sun glow
${H}
[expose, header("Clouds"), range(0, 2), default(0.15)]
uniform float wind;
[expose, range(0, 1), default(0.5)]
uniform float cover;
[expose, range(1, 8), default(3)]
uniform float scale;
[expose, header("Colour"), color, default(0.25, 0.5, 0.9)]
uniform vec3 skyTop;
[expose, color, default(0.8, 0.85, 0.95)]
uniform vec3 skyBottom;
[expose, color, default(1.0, 0.9, 0.7)]
uniform vec3 sun;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = vec2(uv.x * iResolution.x / iResolution.y, uv.y) * scale + vec2(iTime * wind, 0.0);
  vec3 col = mix(skyBottom, skyTop, uv.y);
  vec2 sp = vec2(0.75, 0.75);
  col += sun * exp(-length(uv - sp) * 6.0) * 0.8;
  float c = fbm(p) * 0.6 + fbm(p * 2.3 + 4.0) * 0.4;
  float m = smoothstep(1.0 - cover, 1.0 - cover + 0.3, c);
  vec3 cloud = mix(vec3(0.55, 0.6, 0.7), vec3(1.0), smoothstep(0.3, 0.8, c));
  col = mix(col, cloud, m);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'caustics',
    label: 'Water caustics',
    category: 'Backdrop',
    code: `// Underwater light caustics
${H}
[expose, header("Water"), range(0.2, 3), default(1)]
uniform float speed;
[expose, range(1, 12), default(5)]
uniform float scale;
[expose, range(0.5, 4), default(1.6)]
uniform float sharpness;
[expose, header("Colour"), color, default(0.0, 0.25, 0.4)]
uniform vec3 deep;
[expose, color, default(0.6, 1.0, 1.0)]
uniform vec3 light;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  // the classic caustic iteration needs large coordinates (hence the -250 offset)
  vec2 p = fragCoord / iResolution.y * scale - 250.0;
  float t = iTime * speed * 0.5 + 23.0;
  vec2 i = p;
  float c = 1.0;
  for (int n = 0; n < 5; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.005), p.y / (cos(i.y + tt) / 0.005)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  float v = pow(abs(c), 8.0 / sharpness);
  vec3 col = deep + light * clamp(v, 0.0, 1.0);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'moire',
    label: 'Moiré circles (interference rings)',
    category: 'Classic',
    code: `// Two sets of concentric rings over each other. Every pixel takes one of four colours: on a ring of A, of B,
// of both, or of neither, so the sets interfere into checkered moiré. Each set has its own centre, motion,
// spacing (frequency), width and size, and can be straight stripes instead of rings.
// For a figure filled with a different pattern: a second copy of this scene (e.g. A = stripes, other colours)
// and a Blend / mask effect with the figure as the mask.
${H}
[expose, header("Ring set A"), options("Rings", "Stripes"), label("A shape")]
uniform int shapeA;
[expose, range(-1.5, 1.5), default(-0.35, -0.2), label("A centre"), tooltip("Rings: the centre. Stripes: a point the stripes pass through")]
uniform vec2 centreA;
[expose, range(1, 120), default(18), label("A frequency"), tooltip("Rings per screen height")]
uniform float freqA;
[expose, range(0.02, 0.98), default(0.5), label("A width"), tooltip("Ring thickness as a fraction of the spacing (0.5 = rings and gaps equal)")]
uniform float widthA;
[expose, range(0.05, 4), default(4), label("A size"), tooltip("Radius of the ring field (screen heights); for stripes, half the width of the striped band. Outside it, set A is off")]
uniform float sizeA;
[expose, range(-180, 180), default(-35), unit("°"), label("A stripe angle")]
uniform float angleA;
[expose, range(-4, 4), default(0.5), label("A ring speed"), tooltip("Rings per second moving outwards (negative = inwards)")]
uniform float speedA;
[expose, range(0, 1), default(0.25), label("A orbit"), tooltip("How far the centre wanders")]
uniform float orbitA;
[expose, range(-2, 2), default(0.3), label("A orbit speed")]
uniform float orbitSpeedA;
[expose, header("Ring set B"), options("Rings", "Stripes"), label("B shape")]
uniform int shapeB;
[expose, range(-1.5, 1.5), default(0.45, 0.3), label("B centre")]
uniform vec2 centreB;
[expose, range(1, 120), default(18), label("B frequency")]
uniform float freqB;
[expose, range(0.02, 0.98), default(0.5), label("B width")]
uniform float widthB;
[expose, range(0.05, 4), default(4), label("B size")]
uniform float sizeB;
[expose, range(-180, 180), default(35), unit("°"), label("B stripe angle")]
uniform float angleB;
[expose, range(-4, 4), default(-0.5), label("B ring speed")]
uniform float speedB;
[expose, range(0, 1), default(0.25), label("B orbit")]
uniform float orbitB;
[expose, range(-2, 2), default(-0.23), label("B orbit speed")]
uniform float orbitSpeedB;
[expose, header("Music"), range(0, 0.5), default(0.1), label("bass width"), tooltip("Rings thicken on the bass")]
uniform float bassWidth;
[expose, range(0, 2), default(0), label("beat push"), tooltip("Rings jump outwards on every beat")]
uniform float beatPush;
[expose, header("Colours"), options("Four colours (A x B)", "XOR (two colours)"), label("colours")]
uniform int colourMode;
[expose, color, default(0.04, 0.02, 0.05), label("neither")]
uniform vec3 colNone;
[expose, color, default(0.75, 0.06, 0.1), label("A only")]
uniform vec3 colA;
[expose, color, default(0.12, 0.55, 0.1), label("B only")]
uniform vec3 colB;
[expose, color, default(0.55, 0.1, 0.6), label("both")]
uniform vec3 colBoth;

// antialiased band: 1 where fract(x) < width
float band(float x, float width) {
  float f = fract(x);
  float aa = fwidth(x) * 0.75 + 1e-4;
  return smoothstep(0.0, aa, f) * (1.0 - smoothstep(width - aa, width, f)) + (1.0 - smoothstep(0.0, aa, f)) * step(0.999, width + aa);
}
float ringSet(vec2 p, vec2 c, int shape, float angle, float freq, float width, float size, float phase) {
  float a = radians(angle);
  // rings: distance from the centre; stripes: signed distance across the stripes (abs for the size limit)
  float r = shape == 0 ? length(p - c) : dot(p - c, vec2(-sin(a), cos(a)));
  float d = abs(r);
  float edge = fwidth(d) + 1e-4;
  return band(r * freq - phase, width) * (1.0 - smoothstep(size - edge, size, d));
}
vec3 combine(float a, float b, vec3 none, vec3 onlyA, vec3 onlyB, vec3 both) {
  if (colourMode == 1) return mix(none, onlyA, abs(a - b));
  return mix(mix(none, onlyA, a), mix(onlyB, both, a), b);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float push = beatPush * pow(1.0 - fract(uBeat), 3.0);
  vec2 cA = centreA + orbitA * vec2(sin(iTime * orbitSpeedA * TAU * 0.25), cos(iTime * orbitSpeedA * TAU * 0.33));
  vec2 cB = centreB + orbitB * vec2(cos(iTime * orbitSpeedB * TAU * 0.29), sin(iTime * orbitSpeedB * TAU * 0.21));
  float wA = clamp(widthA + bassWidth * uFFT.x, 0.02, 0.98);
  float wB = clamp(widthB + bassWidth * uFFT.x, 0.02, 0.98);
  float a = ringSet(p, cA, shapeA, angleA, freqA, wA, sizeA, iTime * speedA + push);
  float b = ringSet(p, cB, shapeB, angleB, freqB, wB, sizeB, iTime * speedB + push);
  vec3 col = combine(a, b, colNone, colA, colB, colBoth);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'sunburst',
    label: 'Sunburst rays',
    category: 'Classic',
    code: `// Rotating radial rays, beat-synced
${H}
[expose, header("Rays"), range(2, 40), default(16), step(1)]
uniform float rays;
[expose, range(-3, 3), default(0.4)]
uniform float spin;
[expose, range(0, 1), default(0.5), tooltip("Rays jump on every beat")]
uniform float beatKick;
[expose, header("Colour"), color, default(1.0, 0.85, 0.2)]
uniform vec3 colA;
[expose, color, default(1.0, 0.35, 0.1)]
uniform vec3 colB;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float a = atan(uv.y, uv.x) + iTime * spin + floor(uBeat) * beatKick * 0.3;
  float s = step(0.0, sin(a * rays));
  vec3 col = mix(colB, colA, s);
  col *= 0.6 + 0.4 * exp(-length(uv) * 1.5);
  col += vec3(1.0, 0.95, 0.8) * smoothstep(0.12, 0.08, length(uv));
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'helix',
    label: 'DNA helix',
    category: 'Classic',
    code: `// Double helix of glowing dots and rungs
${H}
[expose, header("Helix"), range(0, 4), default(1)]
uniform float speed;
[expose, range(1, 12), default(4)]
uniform float turns;
[expose, range(0.05, 0.5), default(0.25)]
uniform float width;
[expose, range(10, 80), default(40), step(1)]
uniform float count;
[expose, header("Colour"), color, default(0.2, 0.8, 1.0)]
uniform vec3 colA;
[expose, color, default(1.0, 0.3, 0.6)]
uniform vec3 colB;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec3 col = vec3(0.0);
  for (float i = 0.0; i < 80.0; i++) {
    if (i >= count) break;
    float y = (i / count - 0.5) * 1.2;
    float a = y * turns * TAU + iTime * speed;
    float x1 = sin(a) * width, x2 = -x1;
    float z = cos(a);
    float s1 = 0.012 * (1.3 + z * 0.5), s2 = 0.012 * (1.3 - z * 0.5);
    col += colA * smoothstep(s1, s1 * 0.2, length(uv - vec2(x1, y))) * (0.6 + z * 0.4);
    col += colB * smoothstep(s2, s2 * 0.2, length(uv - vec2(x2, y))) * (0.6 - z * 0.4);
    if (abs(uv.y - y) < 0.003 && abs(uv.x) < abs(x1)) col += mix(colA, colB, (uv.x / max(abs(x1), 1e-3)) * 0.5 + 0.5) * 0.25;
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'menger',
    label: 'Menger sponge flythrough (branching)',
    category: '3D',
    code: `// Raymarched Menger sponge: fly the corridors and branch off at junctions.
// The camera follows a path on the sponge's corridor grid; at each junction it goes straight or turns
// left / right / up / down (deterministic, so it plays back the same every time).
${H}
#include "sdf"
[expose, header("Flight"), range(0, 3), default(0.6), tooltip("Corridor cells per second")]
uniform float speed;
[expose, options("Branch off randomly", "Straight", "Spiral staircase", "Zig-zag", "Always up (climb)")]
uniform int route;
[expose, range(0, 1), default(0.25), tooltip("Random route: chance of going straight on at a junction")]
uniform float straightChance;
[expose, range(1, 6), default(1), step(1), tooltip("Corridor cells between turns")]
uniform float turnEvery;
[expose, range(0.1, 0.95), default(0.7), tooltip("How wide the turns are (fraction of the corridor)")]
uniform float turnSmooth;
[expose, range(0, 100), default(7), step(1), tooltip("A different random route")]
uniform float seed;
[expose, options("Main corridors", "Side tunnels (1/3 size)", "Tiny tunnels (1/9 size)"), tooltip("Fly inside the smaller tunnels bored through the walls")]
uniform int tunnelSize;

[expose, header("Camera"), range(-90, 90), default(0), label("look left/right")]
uniform float lookYaw;
[expose, range(-90, 90), default(0), label("look up/down")]
uniform float lookPitch;
[expose, range(-180, 180), default(0), tooltip("Degrees")]
uniform float roll;
[expose, range(-2, 2), default(0), tooltip("Barrel roll, turns per second")]
uniform float rollSpeed;
[expose, range(0, 1), default(0.5), tooltip("Lean into turns")]
uniform float bank;
[expose, range(40, 140), default(90), label("field of view")]
uniform float fov;

[expose, header("Look"), range(1, 5), default(4), step(1)]
uniform float iterations;
[expose, color, default(1.0, 0.7, 0.4)]
uniform vec3 color;
[expose, color, default(0.3, 0.5, 1.0), tooltip("Colour of light deep in the tunnels")]
uniform vec3 glowColor;
[expose, range(0, 2), default(0.6)]
uniform float glow;
[expose, range(0, 1), default(0.12)]
uniform float fog;
[expose, range(0, 2), default(0.5), tooltip("Walls flash on the beat")]
uniform float beatFlash;

float menger(vec3 p, int iters) {
  float d = sdBox(p, vec3(1.0));
  float s = 1.0;
  for (int m = 0; m < 7; m++) {
    if (m >= iters) break;
    vec3 a = mod(p * s, 2.0) - 1.0;
    s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    float da = max(r.x, r.y), db = max(r.y, r.z), dc = max(r.z, r.x);
    d = max(d, (min(da, min(db, dc)) - 1.0) / s);
  }
  return d;
}
int gIters = 4;
float map(vec3 p) { return menger(opRep(p, vec3(2.0)), gIters); }

// ---- flight path on the corridor grid ----
// turn k at a junction: 0 straight, 1 right, 2 left, 3 up, 4 down
int turnAt(int j) {
  float h = hash11(float(j) * 17.31 + seed * 3.7);
  if (route == 1) return 0;
  if (route == 2) return (j % 2 == 0) ? 1 : 3;
  if (route == 3) return (j % 2 == 0) ? 1 : 2;
  if (route == 4) return (j % 2 == 0) ? 3 : 0;
  if (h < straightChance) return 0;
  return 1 + int(floor(hash11(float(j) * 7.13 + seed * 11.1) * 3.999));
}
void applyTurn(int k, inout vec3 D, inout vec3 U) {
  vec3 R = cross(U, D);
  if (k == 1) D = R;
  else if (k == 2) D = -R;
  else if (k == 3) { vec3 d = D; D = U; U = -d; }
  else if (k == 4) { vec3 d = D; D = -U; U = d; }
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float level = float(tunnelSize);
  float k = pow(3.0, -level);                 // tunnel scale
  float lane = 1.0 - k;                         // 0, 2/3, 8/9: tunnels that run through solid walls
  gIters = int(max(iterations, level + 2.0));
  float halfW = k / 3.0;                        // corridor half width
  float segLen = 2.0 * floor(max(turnEvery, 1.0));
  float r = turnSmooth * halfW;

  // distance along the path (corridor cells keep the same apparent speed at every tunnel size)
  float s = iTime * speed * 2.0 * k;
  // segment math is done in "cell units" so small tunnels turn just as often as big ones
  float L = segLen * k;
  float sc = s / k;                             // path length in big-cell units
  int n = int(floor(sc / segLen));
  float u = (sc - float(n) * segLen) * k;       // world distance into segment n
  n = min(n, 400);

  // walk the junctions: J = start of segment n, D[prev / cur / next], U likewise
  vec3 J = vec3(lane);
  vec3 Dp = vec3(0.0, 0.0, 1.0), Up = vec3(0.0, 1.0, 0.0);
  vec3 D = Dp, U = Up;
  for (int i = 0; i < 400; i++) {
    if (i >= n) break;
    J += D * L;
    Dp = D; Up = U;
    applyTurn(turnAt(i), D, U);
  }
  vec3 Dn = D, Un = U;
  applyTurn(turnAt(n), Dn, Un);
  if (n == 0) { Dp = D; Up = U; }

  // rounded corners: quadratic Bezier through each junction
  vec3 pos, F, UP;
  float turnAmt = 0.0;
  vec3 turnDir = vec3(0.0);
  if (u > L - r) {
    float tt = (u - (L - r)) / (2.0 * r);
    vec3 C = J + D * L;
    pos = mix(mix(C - D * r, C, tt), mix(C, C + Dn * r, tt), tt);
    F = normalize(mix(D, Dn, tt));
    UP = normalize(mix(U, Un, tt));
    turnAmt = sin(tt * 3.14159);
    turnDir = Dn - D;
  } else if (u < r && n > 0) {
    float tt = 0.5 + u / (2.0 * r);
    vec3 C = J;
    pos = mix(mix(C - Dp * r, C, tt), mix(C, C + D * r, tt), tt);
    F = normalize(mix(Dp, D, tt));
    UP = normalize(mix(Up, U, tt));
    turnAmt = sin(tt * 3.14159);
    turnDir = D - Dp;
  } else {
    pos = J + D * u;
    F = D;
    UP = U;
  }
  UP = normalize(UP - F * dot(UP, F));
  vec3 RT = cross(UP, F);

  // camera ray in local space, then look offsets, roll and banking
  vec3 l = normalize(vec3(uv, 1.0 / tan(radians(fov) * 0.5)));
  l.yz *= rot(radians(lookPitch));
  l.xz *= rot(radians(lookYaw));
  float lean = -dot(turnDir, RT) * turnAmt * bank * 0.6;
  l.xy *= rot(radians(roll) + iTime * rollSpeed * 6.28318 + lean);
  vec3 rd = normalize(RT * l.x + UP * l.y + F * l.z);
  vec3 ro = pos;

  float t = 0.0;
  int steps = 0;
  float maxT = 30.0 * k;
  for (int i = 0; i < 140; i++) {
    float d = map(ro + rd * t);
    steps = i;
    if (d < 0.0004 * k || t > maxT) break;
    t += d;
  }
  float ao = 1.0 - float(steps) / 140.0;
  float flash = 1.0 + beatFlash * pow(1.0 - fract(uBeat), 4.0);
  vec3 col = color * ao * ao * flash;
  float tk = t / k;                              // fog in tunnel widths, same look at every size
  col = mix(col, glowColor * glow * 0.4, 1.0 - exp(-tk * fog));
  col += glowColor * glow * 0.15 * smoothstep(0.0, 30.0, tk);
  fragColor = vec4(pow(max(col, 0.0), vec3(0.4545)), 1.0);
}
`,
  },
  {
    key: 'wormhole',
    label: 'Ring wormhole',
    category: '3D',
    code: `// Flying through glowing rings that bend with the music
${H}
[expose, header("Flight"), range(0, 10), default(3)]
uniform float speed;
[expose, range(0.2, 4), default(1.2), label("ring spacing")]
uniform float spacing;
[expose, range(0, 2), default(0.6)]
uniform float bend;
[expose, range(0.002, 0.05), default(0.012), label("ring thickness")]
uniform float thickness;
[expose, header("Colour"), range(0, 1), default(0.15)]
uniform float cycle;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec3 col = vec3(0.0);
  float z0 = iTime * speed;
  for (float i = 1.0; i < 40.0; i++) {
    float zr = (floor(z0 / spacing) + i) * spacing;
    float dz = zr - z0;
    vec2 c = bend * vec2(sin(zr * 0.3 + iTime * 0.2), cos(zr * 0.23)) * 0.3;
    vec2 p = uv * dz - c;
    float r = length(p);
    float ring = thickness * dz / (abs(r - 1.0) * dz + thickness * dz * 0.5 + 0.001);
    vec3 pc = palette(zr * 0.05 + iTime * cycle, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.67));
    col += pc * ring * exp(-dz * 0.08) * (0.6 + uFFT.x);
  }
  fragColor = vec4(col * 0.5, 1.0);
}
`,
  },
];
