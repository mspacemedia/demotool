// Built-in shader presets: classic demoscene effects as editable, Shadertoy-style code with [expose] params.
import type { ChannelBinding } from './channels';
import { FEEDBACK_SHADER, TUNNEL_SHADER } from './defaultShaders';
import { MORE_PRESETS } from './shaderLibrary2';
import { GEN_PRESETS } from './shaderLibrary3';
import { SIM_PRESETS } from './shaderLibrary4';
import { BASIC_PRESETS } from './shaderLibrary5';

export interface ShaderPreset {
  key: string;
  label: string;
  category: 'Basics' | 'Classic' | '3D' | 'Audio' | 'Backdrop' | 'Simulation';
  code: string;
  /** default iChannel bindings, e.g. the music for audio-reactive presets */
  channels?: ChannelBinding[];
}

const H = `#include "common"\n#include "noise"\n`;

export const SHADER_PRESETS: ShaderPreset[] = [
  { key: 'blocktunnel', label: 'Block tunnel (raymarched)', category: '3D', code: TUNNEL_SHADER },
  { key: 'plasmarings', label: 'Plasma rings + trails', category: 'Classic', code: FEEDBACK_SHADER },
  {
    key: 'plasma',
    label: 'Plasma',
    category: 'Classic',
    code: `// Old-school sine plasma with palette cycling
${H}
[expose, header("Plasma"), range(0.5, 20), default(6)]
uniform float scale;
[expose, range(0, 4), default(1)]
uniform float speed;
[expose, header("Palette"), range(0, 2), default(0.3)]
uniform float cycle;
[expose, color, default(0.5, 0.5, 0.5)]
uniform vec3 base;
[expose, color, default(0.0, 0.33, 0.67)]
uniform vec3 phase;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * scale;
  float t = iTime * speed;
  float v = sin(uv.x + t) + sin(uv.y * 0.7 + t * 1.3) + sin((uv.x + uv.y) * 0.6 + t * 0.7);
  v += sin(length(uv + vec2(sin(t * 0.5), cos(t * 0.3)) * 3.0) * 1.3 - t);
  vec3 col = palette(v * 0.25 + iTime * cycle, base, vec3(0.5), vec3(1.0), phase);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'rotozoom',
    label: 'Rotozoomer',
    category: 'Classic',
    code: `// Rotozoomer: uses iChannel0 if an image is bound, else a procedural XOR texture
${H}
[expose, header("Motion"), range(0, 4), default(0.5)]
uniform float rotSpeed;
[expose, range(0, 4), default(1)]
uniform float zoomSpeed;
[expose, range(0.2, 8), default(2)]
uniform float zoom;
[expose, toggle, default(0), header("Texture"), tooltip("Sample iChannel0 instead of the XOR pattern")]
uniform float useChannel;
[expose, color, default(1, 0.5, 0.2)]
uniform vec3 tint;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float t = iTime;
  float z = zoom * (1.2 + sin(t * zoomSpeed));
  uv = rot(t * rotSpeed) * uv * z + vec2(t * 0.3, t * 0.2);
  vec3 col;
  if (useChannel > 0.5) col = texture(iChannel0, fract(uv)).rgb;
  else {
    ivec2 p = ivec2(floor(uv * 64.0)) & 255;
    float x = float(p.x ^ p.y) / 255.0;
    col = mix(vec3(0.05), tint, x) * (0.6 + 0.4 * x);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'tunnel2d',
    label: 'Texture tunnel',
    category: 'Classic',
    code: `// Classic 2D tunnel (polar lookup), XOR texture or iChannel0
${H}
[expose, header("Tunnel"), range(0, 4), default(1)]
uniform float speed;
[expose, range(-2, 2), default(0.3)]
uniform float twist;
[expose, range(0, 1), default(0.25)]
uniform float wobble;
[expose, toggle, default(0)]
uniform float useChannel;
[expose, color, default(0.3, 0.7, 1.0)]
uniform vec3 tint;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  uv += wobble * vec2(sin(iTime * 0.7), cos(iTime * 0.5)) * 0.3;
  float r = length(uv);
  float a = atan(uv.y, uv.x) / TAU;
  vec2 tc = vec2(a + twist * iTime * 0.1, 0.3 / max(r, 1e-3) + iTime * speed);
  vec3 col;
  if (useChannel > 0.5) col = texture(iChannel0, fract(tc)).rgb;
  else {
    ivec2 p = ivec2(floor(fract(tc) * 128.0));
    col = tint * (float(p.x ^ p.y) / 128.0);
  }
  col *= smoothstep(0.0, 0.35, r); // depth fog in the middle
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'starfield',
    label: 'Starfield',
    category: 'Classic',
    code: `// 3D starfield flying towards the viewer.
// Stars are scattered at random (not one per grid cell), sized in pixels so they stay crisp,
// with a few bright ones among many faint ones, star colours and twinkle.
${H}
[expose, header("Stars"), range(0, 10), default(2), tooltip("Flight speed (for smooth speed changes keyframe 'time speed' instead)")]
uniform float speed;
[expose, range(1, 12), default(8), step(1), tooltip("Depth layers: more = deeper, denser field")]
uniform float layers;
[expose, range(0.02, 1), default(0.3), tooltip("How many stars: chance that a spot holds one")]
uniform float density;
[expose, range(4, 60), default(16), tooltip("Star spacing in the farthest layer (stars per screen height)")]
uniform float spread;
[expose, header("Look"), range(0.3, 4), default(1.3), tooltip("Star size in pixels at 1080p")]
uniform float size;
[expose, range(0, 1), default(0.3), tooltip("Stretch near stars into radial streaks")]
uniform float streak;
[expose, range(0, 1), default(0.25)]
uniform float glow;
[expose, range(0, 1), default(0.35)]
uniform float twinkle;
[expose, color, default(0.7, 0.85, 1.0)]
uniform vec3 color;
[expose, range(0, 1), default(0.6), tooltip("0 = all stars the tint colour, 1 = blue, white and orange stars")]
uniform float variety;
[expose, range(0, 1), default(0.5), tooltip("Faint, far-away stars that stay still behind the moving ones")]
uniform float backdrop;

vec3 starTemp(float h) { // blue - white - orange
  return h < 0.5 ? mix(vec3(0.62, 0.75, 1.0), vec3(1.0), h * 2.0) : mix(vec3(1.0), vec3(1.0, 0.74, 0.45), h * 2.0 - 1.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float px = 1.0 / iResolution.y;          // one pixel, in uv units
  float res = iResolution.y / 1080.0;      // sizes are given at 1080p
  vec2 dir = normalize(uv + 1e-5);
  vec2 side = vec2(-dir.y, dir.x);
  vec3 col = vec3(0.0);
  for (float i = 0.0; i < 12.0; i++) {
    if (i >= layers) break;
    float phase = i / layers + iTime * speed * 0.05;
    float depth = fract(phase);                 // 0 = far away, 1 = at the camera
    float z = mix(1.0, 0.03, depth);            // distance: perspective makes near stars race outwards
    float fade = smoothstep(0.0, 0.3, depth) * smoothstep(1.0, 0.92, depth);
    // a fresh random field every time a layer wraps around, so nothing repeats
    vec2 off = hash22(vec2(i * 7.13, floor(phase))) * 917.0;
    float k = z * spread;                       // grid cells per uv unit at this distance
    vec2 p = uv * k + off;
    vec2 cell = floor(p);
    float stretch = 1.0 + streak * 30.0 * depth * depth * depth;
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec2 c = cell + vec2(x, y);
        if (hash21(c + 0.37) > density) continue;      // most spots are empty
        vec2 q = (p - c - hash22(c)) / k;               // to the star, in uv units
        float r = dot(q, dir) / stretch, t = dot(q, side);
        float d = length(vec2(r, t)) / px;              // in pixels
        float h = hash21(c + 5.1);
        float bright = 0.25 + 3.0 * pow(h, 8.0);        // many faint stars, a few bright ones
        bright *= 1.0 + twinkle * 0.8 * sin(iTime * (2.0 + 6.0 * hash21(c + 9.3)) + h * 50.0);
        float rad = size * res * (0.45 + 1.1 * depth) * (0.8 + 0.5 * h);
        float radAA = max(rad, 0.75);                   // never smaller than a pixel: no shimmer
        float core = exp(-d * d / (radAA * radAA)) * (rad * rad) / (radAA * radAA) * 2.0;
        float halo = glow * 0.12 * exp(-d / (radAA * 5.0));
        vec3 tint = mix(color, starTemp(hash21(c + 2.7)) * dot(color, vec3(0.333)) * 1.3, variety);
        col += tint * (core + halo) * bright * fade;
      }
  }
  // distant backdrop: tiny still stars
  if (backdrop > 0.0) {
    float k = spread * 3.0;
    vec2 p = uv * k;
    vec2 cell = floor(p);
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec2 c = cell + vec2(x, y) + 4000.0;
        if (hash21(c + 0.71) > 0.45) continue;
        float d = length(p - (c - 4000.0) - hash22(c)) / k / px;
        float h = hash21(c + 1.9);
        float b = backdrop * (0.12 + 0.7 * pow(h, 6.0)) * (1.0 + twinkle * 0.6 * sin(iTime * (1.5 + 4.0 * h) + h * 70.0));
        vec3 tint = mix(color, starTemp(hash21(c + 3.3)) * dot(color, vec3(0.333)) * 1.3, variety);
        col += tint * b * exp(-d * d / (0.8 * res + 0.3));
      }
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'copper',
    label: 'Copper bars',
    category: 'Classic',
    code: `// Amiga-style copper/raster bars
${H}
[expose, header("Bars"), range(1, 12), default(6), step(1)]
uniform float bars;
[expose, range(0, 4), default(1)]
uniform float speed;
[expose, range(0.01, 0.2), default(0.06)]
uniform float thickness;
[expose, range(0, 1), default(0.35)]
uniform float spread;
[expose, header("Palette"), color, default(0.5, 0.5, 0.5)]
uniform vec3 base;
[expose, color, default(0.0, 0.33, 0.67)]
uniform vec3 phase;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = vec3(0.0);
  for (float i = 0.0; i < 12.0; i++) {
    if (i >= bars) break;
    float y = 0.5 + spread * sin(iTime * speed * 1.7 + i * 0.6);
    float d = abs(uv.y - y) / thickness;
    float bar = pow(max(0.0, 1.0 - d), 1.5);
    vec3 c = palette(i / bars + iTime * 0.1, base, vec3(0.5), vec3(1.0), phase);
    col = mix(col, c * (0.4 + 0.8 * bar), step(0.001, bar) * bar);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'twister',
    label: 'Twister',
    category: 'Classic',
    code: `// The classic twisting column
${H}
[expose, header("Twister"), range(0, 6), default(2)]
uniform float twist;
[expose, range(0, 4), default(1)]
uniform float speed;
[expose, range(0.05, 0.5), default(0.18)]
uniform float width;
[expose, color, default(1.0, 0.3, 0.4)]
uniform vec3 colA;
[expose, color, default(0.2, 0.5, 1.0)]
uniform vec3 colB;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float a = iTime * speed + uv.y * twist * (1.0 + 0.5 * sin(iTime * 0.7));
  vec3 col = vec3(0.02, 0.02, 0.05);
  for (int i = 0; i < 4; i++) {
    float a0 = a + float(i) * PI * 0.5;
    float x0 = sin(a0) * width;
    float x1 = sin(a0 + PI * 0.5) * width;
    if (x1 > x0 && uv.x > x0 && uv.x < x1) {
      float shade = (x1 - x0) / (width * 1.414);
      col = (mod(float(i), 2.0) < 1.0 ? colA : colB) * shade;
    }
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'fire',
    label: 'Fire',
    category: 'Classic',
    code: `// Rising fbm flames
${H}
[expose, header("Fire"), range(0, 4), default(1.2)]
uniform float speed;
[expose, range(0.5, 6), default(3)]
uniform float detail;
[expose, range(0, 2), default(1)]
uniform float height;
[expose, range(0, 3), default(1), tooltip("Bass makes the flames jump")]
uniform float bassBoost;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = vec2(uv.x * iResolution.x / iResolution.y, uv.y) * detail;
  float n = fbm(p - vec2(0.0, iTime * speed)) ;
  float h = height * (1.0 + uFFT.x * bassBoost);
  float f = n * 1.6 - uv.y / max(h, 0.05) + 0.25;
  f = clamp(f, 0.0, 1.0);
  vec3 col = vec3(1.5, 0.45, 0.08) * f + vec3(1.0, 0.9, 0.4) * pow(f, 3.0) * 1.5;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'metaballs',
    label: 'Metaballs',
    category: 'Classic',
    code: `// 2D metaballs with glow
${H}
[expose, header("Balls"), range(2, 12), default(6), step(1)]
uniform float count;
[expose, range(0, 3), default(1)]
uniform float speed;
[expose, range(0.5, 4), default(1.4)]
uniform float threshold;
[expose, color, default(0.2, 1.0, 0.7)]
uniform vec3 color;
[expose, color, default(0.05, 0.0, 0.15)]
uniform vec3 background;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float field = 0.0;
  for (float i = 0.0; i < 12.0; i++) {
    if (i >= count) break;
    vec2 c = 0.45 * vec2(sin(iTime * speed * (0.6 + i * 0.13) + i), cos(iTime * speed * (0.5 + i * 0.17) + i * 2.0));
    field += 0.012 / dot(uv - c, uv - c);
  }
  float edge = smoothstep(threshold * 0.9, threshold, field);
  vec3 col = mix(background + color * field * 0.08, color, edge);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'julia',
    label: 'Julia fractal',
    category: 'Classic',
    code: `// Animated Julia set
${H}
[expose, header("Fractal"), range(16, 200), default(96), step(1)]
uniform float iterations;
[expose, range(0, 2), default(0.3)]
uniform float morph;
[expose, range(0.2, 4), default(1.3)]
uniform float zoom;
[expose, header("Palette"), range(0, 2), default(0.15)]
uniform float cycle;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 z = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * 2.0 / zoom;
  vec2 c = vec2(-0.75, 0.15) + 0.2 * vec2(cos(iTime * morph), sin(iTime * morph * 1.3));
  float n = 0.0;
  for (int i = 0; i < 200; i++) {
    if (float(i) >= iterations || dot(z, z) > 16.0) break;
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    n++;
  }
  float s = n - log2(log2(max(dot(z, z), 1.0001))) + 4.0;
  vec3 col = n >= iterations ? vec3(0.0) : palette(s * 0.03 + iTime * cycle, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.1, 0.2));
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'voronoi',
    label: 'Voronoi cells',
    category: 'Backdrop',
    code: `// Animated cellular / voronoi pattern
${H}
[expose, header("Cells"), range(1, 20), default(6)]
uniform float scale;
[expose, range(0, 3), default(0.6)]
uniform float speed;
[expose, range(0, 0.2), default(0.04)]
uniform float edge;
[expose, color, default(0.1, 0.6, 0.9)]
uniform vec3 color;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y * scale;
  vec2 g = floor(uv), f = fract(uv);
  float d1 = 8.0, d2 = 8.0;
  vec2 id = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y);
    vec2 h = hash22(g + o);
    vec2 p = o + 0.5 + 0.45 * sin(iTime * speed + TAU * h) - f;
    float d = dot(p, p);
    if (d < d1) { d2 = d1; d1 = d; id = g + o; } else if (d < d2) d2 = d;
  }
  float e = smoothstep(0.0, edge, sqrt(d2) - sqrt(d1));
  vec3 col = color * (0.3 + 0.7 * hash21(id)) * e;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'checker',
    label: 'Checker floor + sky',
    category: 'Backdrop',
    code: `// Perspective checkerboard floor and gradient sky
${H}
[expose, header("Floor"), range(0, 10), default(2)]
uniform float speed;
[expose, range(0.1, 1), default(0.35)]
uniform float horizon;
[expose, color, default(1.0, 0.3, 0.8)]
uniform vec3 floorA;
[expose, color, default(0.1, 0.0, 0.2)]
uniform vec3 floorB;
[expose, header("Sky"), color, default(0.02, 0.0, 0.1)]
uniform vec3 skyTop;
[expose, color, default(1.0, 0.4, 0.2)]
uniform vec3 skyHorizon;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col;
  if (uv.y < horizon) {
    float y = (horizon - uv.y) / horizon;
    float z = 1.0 / max(y, 1e-3);
    vec2 p = vec2((uv.x - 0.5) * z * 2.0, z + iTime * speed);
    float c = mod(floor(p.x) + floor(p.y), 2.0);
    col = mix(floorB, floorA, c);
    col = mix(col, skyHorizon, exp(-y * 6.0)); // haze at the horizon
  } else {
    float y = (uv.y - horizon) / (1.0 - horizon);
    col = mix(skyHorizon, skyTop, pow(y, 0.6));
    // sun
    vec2 s = (fragCoord - vec2(0.5 * iResolution.x, horizon * iResolution.y)) / iResolution.y;
    float sun = smoothstep(0.2, 0.19, length(s - vec2(0.0, 0.08)));
    col = mix(col, vec3(1.0, 0.8, 0.3), sun * step(0.0, sin(s.y * 90.0 + 2.0) + 0.3 - s.y * 6.0));
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'spheres',
    label: 'Infinite spheres (raymarch)',
    category: '3D',
    code: `// Raymarched repeated spheres with fog
${H}
#include "sdf"
[expose, header("Camera"), range(0, 6), default(1.5)]
uniform float speed;
[expose, range(-1, 1), default(0.2)]
uniform float roll;
[expose, header("Look"), range(0.1, 1.2), default(0.45)]
uniform float radius;
[expose, color, default(0.3, 0.6, 1.0)]
uniform vec3 color;
[expose, range(0, 2), default(1), tooltip("Spheres pulse with the bass")]
uniform float bassPulse;

float map(vec3 p) {
  p = opRep(p, vec3(2.0));
  return sdSphere(p, radius * (1.0 + 0.3 * uFFT.x * bassPulse));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec3 ro = vec3(1.0, 1.0, iTime * speed);
  vec3 rd = normalize(vec3(uv, 1.2));
  rd.xy *= rot(iTime * roll);
  float t = 0.0;
  for (int i = 0; i < 96; i++) {
    float d = map(ro + rd * t);
    if (d < 0.001 || t > 40.0) break;
    t += d;
  }
  vec3 col = vec3(0.0);
  if (t < 40.0) {
    vec3 p = ro + rd * t;
    vec2 e = vec2(0.002, 0.0);
    vec3 n = normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
    float dif = max(dot(n, normalize(vec3(0.5, 0.8, -0.6))), 0.0);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    col = color * (0.15 + dif) + rim * 0.6;
  }
  col = mix(col, vec3(0.02, 0.02, 0.05), 1.0 - exp(-t * 0.06));
  fragColor = vec4(pow(col, vec3(0.4545)), 1.0);
}
`,
  },
  {
    key: 'kali',
    label: 'Kaliset fractal flight',
    category: '3D',
    code: `// Volumetric Kaliset ("star nest" style) flight
${H}
[expose, header("Flight"), range(0, 2), default(0.3)]
uniform float speed;
[expose, range(0.3, 0.7), default(0.53)]
uniform float formula;
[expose, range(4, 20), default(14), step(1)]
uniform float iterations;
[expose, header("Look"), range(0, 3), default(1)]
uniform float brightness;
[expose, range(0, 1), default(0.85)]
uniform float saturation;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec3 dir = normalize(vec3(uv, 1.0));
  dir.xz *= rot(iTime * 0.05);
  vec3 from = vec3(1.0, 0.5, 0.5) + vec3(0.0, 0.0, iTime * speed);
  float s = 0.1, fade = 1.0;
  vec3 v = vec3(0.0);
  for (int r = 0; r < 14; r++) {
    vec3 p = from + s * dir * 0.5;
    p = abs(vec3(0.85) - mod(p, vec3(1.7)));
    float pa = 0.0, a = 0.0;
    for (int i = 0; i < 20; i++) {
      if (float(i) >= iterations) break;
      p = abs(p) / dot(p, p) - formula;
      a += abs(length(p) - pa);
      pa = length(p);
    }
    a *= a * a;
    v += vec3(s, s * s, s * s * s * s) * a * 0.0015 * fade;
    fade *= 0.73;
    s += 0.1;
  }
  v = mix(vec3(length(v)), v, saturation);
  fragColor = vec4(v * 0.045 * brightness, 1.0);
}
`,
  },
  {
    key: 'spectrum',
    label: 'Spectrum bars',
    category: 'Audio',
    channels: [{ kind: 'audio' }],
    code: `// Music spectrum analyser (iChannel0 = music, set automatically)
${H}
[expose, header("Bars"), range(8, 128), default(48), step(1)]
uniform float bands;
[expose, range(0.5, 4), default(1.6)]
uniform float gain;
[expose, range(0, 0.5), default(0.15)]
uniform float gap;
[expose, header("Colour"), color, default(0.2, 1.0, 0.6)]
uniform vec3 low;
[expose, color, default(1.0, 0.2, 0.6)]
uniform vec3 high;
[expose, range(0, 1), default(0.35), tooltip("Mirror reflection below the bars")]
uniform float mirror;
[expose, header("Placement"), range(-1, 1), default(0, 0), tooltip("Move the analyser (fractions of the screen)")]
uniform vec2 position;
[expose, range(0.05, 2), default(1, 1), tooltip("Width and height (1 = the whole screen)")]
uniform vec2 size;
[expose, color, default(0.02, 0.02, 0.04)]
uniform vec3 background;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord / iResolution.xy - 0.5 - position * 0.5) / size + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { fragColor = vec4(background, 0.0); return; }
  float floorY = mirror > 0.0 ? 0.3 : 0.0;
  float y = uv.y - floorY;
  float reflection = 1.0;
  if (y < 0.0) { y = -y * 1.5; reflection = mirror * (1.0 - y * 2.0); }
  float b = floor(uv.x * bands);
  float fx = fract(uv.x * bands);
  float f = (b + 0.5) / bands;
  float level = texture(iChannel0, vec2(pow(f, 2.0) * 0.5, 0.25)).x * gain;
  float on = step(y, level * (1.0 - floorY)) * step(gap * 0.5, fx) * step(fx, 1.0 - gap * 0.5);
  vec3 col = mix(low, high, clamp(y / max(level, 1e-3), 0.0, 1.0)) * on * reflection;
  fragColor = vec4(background + col, 1.0);
}
`,
  },
  {
    key: 'oscilloscope',
    label: 'Oscilloscope',
    category: 'Audio',
    channels: [{ kind: 'audio' }],
    code: `// Music waveform as a glowing scope line (iChannel0 = music)
${H}
[expose, header("Scope"), range(0.1, 1), default(0.35)]
uniform float amplitude;
[expose, range(0.001, 0.05), default(0.01)]
uniform float thickness;
[expose, color, default(0.3, 1.0, 0.4)]
uniform vec3 color;
[expose, range(0, 1), default(0.5)]
uniform float grid;
[expose, header("Placement"), range(-1, 1), default(0, 0), tooltip("Move the scope (fractions of the screen)")]
uniform vec2 position;
[expose, range(0.05, 2), default(1, 1), tooltip("Width and height (1 = the whole screen)")]
uniform vec2 size;
[expose, color, default(0.0, 0.03, 0.02)]
uniform vec3 background;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord / iResolution.xy - 0.5 - position * 0.5) / size + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { fragColor = vec4(background, 0.0); return; }
  float wave = texture(iChannel0, vec2(uv.x, 0.75)).x;
  float y = 0.5 + (wave - 0.5) * 2.0 * amplitude;
  float d = abs(uv.y - y);
  float line = thickness / (d + thickness * 0.5);
  vec2 g = abs(fract(uv * vec2(10.0, 8.0)) - 0.5);
  float gl = grid * 0.06 * step(0.48, max(g.x, g.y));
  vec3 col = color * (line * 0.6 + gl) + background;
  fragColor = vec4(col, 1.0);
}
`,
  },
];

SHADER_PRESETS.unshift(...BASIC_PRESETS);
SHADER_PRESETS.push(...MORE_PRESETS, ...GEN_PRESETS, ...SIM_PRESETS);

export function presetByKey(key: string): ShaderPreset | undefined {
  return SHADER_PRESETS.find((p) => p.key === key);
}
