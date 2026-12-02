// Third batch of scene presets: generative fractals, space, sound-driven visuals.
// Shadertoy-style code with [expose] params (every one is animatable).
import type { ShaderPreset } from './shaderLibrary';

const H = `#include "common"\n#include "noise"\n`;

/** Orbit camera shared by the raymarched presets: ro = eye, returns the ray for fragCoord. */
const ORBIT_CAMERA = `
[expose, header("Camera"), range(-2, 2), default(0.15), label("orbit speed"), tooltip("Turns per minute x 10")]
uniform float orbitSpeed;
[expose, range(-180, 180), default(0), label("orbit angle")]
uniform float orbitAngle;
[expose, range(-89, 89), default(20), label("height angle")]
uniform float elevation;
[expose, range(0.2, 12), default(3)]
uniform float distance;
[expose, range(20, 120), default(50), label("field of view")]
uniform float fov;
[expose, range(-180, 180), default(0)]
uniform float roll;

vec3 orbitRay(vec2 fragCoord, out vec3 ro) {
  float az = radians(orbitAngle) + iTime * orbitSpeed * 0.1 * TAU / 6.0;
  float el = radians(elevation);
  ro = distance * vec3(cos(el) * sin(az), sin(el), cos(el) * cos(az));
  vec3 fw = normalize(-ro);
  vec3 up0 = vec3(sin(radians(roll)), cos(radians(roll)), 0.0);
  vec3 rt = normalize(cross(fw, up0));
  vec3 up = cross(rt, fw);
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  return normalize(p.x * rt + p.y * up + fw / tan(radians(fov) * 0.5));
}
`;

export const GEN_PRESETS: ShaderPreset[] = [
  {
    key: 'mandelbulb',
    label: 'Mandelbulb',
    category: '3D',
    code: `// Raymarched Mandelbulb: power, phase and the bass shape the bulb. Lower the distance to fly inside.
${H}
[expose, header("Fractal"), range(2, 12), default(8)]
uniform float power;
[expose, range(0, 4), default(0.6), tooltip("Power added on the bass")]
uniform float bassPower;
[expose, range(-3.14, 3.14), default(0), tooltip("Twists the lobes (animate it for a slow morph)")]
uniform float phase;
[expose, range(0, 2), default(0.2), label("phase speed")]
uniform float phaseSpeed;
[expose, range(3, 12), default(8), step(1)]
uniform float iterations;
${ORBIT_CAMERA}
[expose, header("Look"), color, default(0.95, 0.55, 0.25)]
uniform vec3 colorA;
[expose, color, default(0.2, 0.45, 1.0)]
uniform vec3 colorB;
[expose, range(0, 3), default(0.8), tooltip("Glow along the edges (fakes light scattering)")]
uniform float glow;
[expose, range(0, 1), default(0.7), label("ambient occlusion")]
uniform float ao;
[expose, range(0, 2), default(0.5), tooltip("Flash on hits")]
uniform float hitFlash;
[expose, color, default(0.01, 0.01, 0.02)]
uniform vec3 background;

float gTrap;
float map(vec3 p) {
  vec3 z = p;
  float dr = 1.0, r = 0.0;
  float pw = power + bassPower * uFFT.x;
  float ph = phase + iTime * phaseSpeed;
  gTrap = 1e9;
  for (int i = 0; i < 12; i++) {
    if (float(i) >= iterations) break;
    r = length(z);
    if (r > 2.0) break;
    float th = acos(clamp(z.y / r, -1.0, 1.0)) * pw + ph;
    float fi = atan(z.z, z.x) * pw + ph;
    dr = pow(r, pw - 1.0) * pw * dr + 1.0;
    z = pow(r, pw) * vec3(sin(th) * cos(fi), cos(th), sin(th) * sin(fi)) + p;
    gTrap = min(gTrap, dot(z, z));
  }
  return 0.5 * log(max(r, 1e-6)) * r / dr;
}
vec3 normalAt(vec3 p, float e) {
  vec2 k = vec2(1, -1);
  return normalize(k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) + k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 ro;
  vec3 rd = orbitRay(fragCoord, ro);
  float t = 0.0, edge = 0.0;
  bool hit = false;
  for (int i = 0; i < 160; i++) {
    vec3 p = ro + rd * t;
    float d = map(p);
    edge += exp(-d * 40.0) * 0.02;
    float eps = 0.0007 * t;
    if (d < eps) { hit = true; break; }
    t += d * 0.9;
    if (t > 30.0) break;
  }
  vec3 col = background;
  if (hit) {
    vec3 p = ro + rd * t;
    float trap = gTrap;
    vec3 n = normalAt(p, 0.0005 * t);
    vec3 base = mix(colorA, colorB, clamp(sqrt(trap) * 0.6, 0.0, 1.0));
    vec3 l = normalize(vec3(0.6, 0.8, 0.4));
    float dif = max(dot(n, l), 0.0);
    float occ = 1.0;
    for (int k = 1; k <= 4; k++) { float h = 0.02 * float(k); occ -= (h - map(p + n * h)) * 4.0; }
    occ = mix(1.0, clamp(occ, 0.0, 1.0), ao);
    float spec = pow(max(dot(reflect(rd, n), l), 0.0), 24.0);
    col = base * (0.15 + dif) * occ + spec * 0.4;
  }
  col += glow * edge * mix(colorB, colorA, 0.5) * (1.0 + hitFlash * uHit);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'mandelbox',
    label: 'Mandelbox',
    category: '3D',
    code: `// Raymarched Mandelbox: folded alien architecture. Negative scales give the classic box, positive the spiky one.
${H}
[expose, header("Fractal"), range(-3, 3.5), default(-1.6)]
uniform float scale;
[expose, range(0.5, 1.5), default(1), label("fold limit")]
uniform float foldLimit;
[expose, range(0.01, 1), default(0.25), label("min radius")]
uniform float minRadius;
[expose, range(4, 16), default(10), step(1)]
uniform float iterations;
[expose, range(0, 1), default(0.15), tooltip("Scale wobble on the bass")]
uniform float bassMorph;
${ORBIT_CAMERA.replace('default(3)]\nuniform float distance', 'default(7)]\nuniform float distance')}
[expose, header("Look"), color, default(0.85, 0.8, 0.7)]
uniform vec3 color;
[expose, color, default(0.2, 0.8, 1.0), label("glow colour")]
uniform vec3 glowColor;
[expose, range(0, 3), default(0.6)]
uniform float glow;
[expose, range(0, 1), default(0.25)]
uniform float fog;
[expose, color, default(0.02, 0.02, 0.03)]
uniform vec3 background;

float gTrap;
float map(vec3 p) {
  float sc = scale + bassMorph * uFFT.x;
  float minR2 = minRadius * minRadius;
  vec3 z = p;
  float dr = 1.0;
  gTrap = 1e9;
  for (int i = 0; i < 16; i++) {
    if (float(i) >= iterations) break;
    z = clamp(z, -foldLimit, foldLimit) * 2.0 - z;
    float r2 = dot(z, z);
    if (r2 < minR2) { float k = 1.0 / minR2; z *= k; dr *= k; }
    else if (r2 < 1.0) { float k = 1.0 / r2; z *= k; dr *= k; }
    z = sc * z + p;
    dr = dr * abs(sc) + 1.0;
    gTrap = min(gTrap, length(z));
  }
  return length(z) / abs(dr);
}
vec3 normalAt(vec3 p, float e) {
  vec2 k = vec2(1, -1);
  return normalize(k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) + k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 ro;
  vec3 rd = orbitRay(fragCoord, ro);
  float t = 0.0, edge = 0.0;
  bool hit = false;
  for (int i = 0; i < 180; i++) {
    float d = map(ro + rd * t);
    edge += exp(-d * 30.0) * 0.015;
    if (d < 0.0008 * t) { hit = true; break; }
    t += d;
    if (t > 40.0) break;
  }
  vec3 col = background;
  if (hit) {
    vec3 p = ro + rd * t;
    float trap = gTrap;
    vec3 n = normalAt(p, 0.0005 * t);
    vec3 l = normalize(vec3(-0.4, 0.8, 0.5));
    float dif = max(dot(n, l), 0.0);
    float occ = clamp(map(p + n * 0.05) / 0.05, 0.0, 1.0);
    vec3 base = color * (0.6 + 0.4 * cos(trap * 2.0 + vec3(0, 1, 2)));
    col = base * (0.1 + dif * 0.9) * (0.3 + 0.7 * occ);
    col = mix(col, background, 1.0 - exp(-fog * t * t * 0.02));
  }
  col += glow * edge * glowColor;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'nebula',
    label: 'Volumetric nebula',
    category: 'Backdrop',
    code: `// Fly through glowing gas clouds: a raymarched volume of noise lit by its own emission.
${H}
[expose, header("Flight"), range(-3, 3), default(0.4)]
uniform float speed;
[expose, range(-1, 1), default(0.05), tooltip("Turns per second")]
uniform float spin;
[expose, header("Gas"), range(0.2, 3), default(1)]
uniform float density;
[expose, range(0.1, 2), default(0.6), tooltip("Size of the cloud structures")]
uniform float scale;
[expose, range(0, 1), default(0.55), tooltip("Empty space between clouds")]
uniform float threshold;
[expose, range(0, 2), default(0.6), tooltip("Gas billows on the bass")]
uniform float bassPulse;
[expose, range(16, 96), default(40), step(1), tooltip("Quality: more steps = smoother, slower")]
uniform float steps;
[expose, header("Colour"), color, default(1.0, 0.35, 0.55)]
uniform vec3 colorA;
[expose, color, default(0.25, 0.4, 1.0)]
uniform vec3 colorB;
[expose, color, default(1.0, 0.85, 0.6), label("core colour")]
uniform vec3 colorCore;
[expose, range(0, 4), default(0.9)]
uniform float brightness;
[expose, range(0, 2), default(0.6)]
uniform float stars;

float fbm3(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * vnoise3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return v;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  vec3 ro = vec3(0.0, 0.0, iTime * speed);
  vec3 rd = normalize(vec3(uv, 1.6));
  rd.xy *= rot(iTime * spin);
  vec3 col = vec3(0.0);
  float trans = 1.0;
  float dt = 6.0 / steps;
  float jitter = hash21(fragCoord);
  float pulse = 1.0 + bassPulse * uFFT.x;
  for (int i = 0; i < 96; i++) {
    if (float(i) >= steps || trans < 0.02) break;
    float t = (float(i) + jitter) * dt + 0.1;
    vec3 p = (ro + rd * t) * scale;
    float n = fbm3(p);
    float d = max(n - threshold, 0.0) * density * 3.0 * pulse;
    if (d > 0.0) {
      vec3 c = mix(colorA, colorB, 0.5 + 0.5 * sin(p.x * 1.3 + p.y * 0.7 + p.z * 0.4 + n * 4.0));
      c = mix(c, colorCore, smoothstep(0.2, 0.6, d) * 0.8);
      float a = 1.0 - exp(-d * dt);
      col += trans * a * c * brightness;
      trans *= 1.0 - a;
    }
  }
  vec3 sp = floor(rd * 300.0);
  float s = step(0.9985, hash21(sp.xy + sp.z * 17.0));
  col += trans * stars * s * vec3(0.9, 0.95, 1.0);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'blackhole',
    label: 'Black hole',
    category: '3D',
    code: `// A black hole: rays bend around it (Schwarzschild approximation), lighting up a Doppler-shifted accretion disc.
${H}
[expose, header("Black hole"), range(0.2, 2), default(1), tooltip("Event horizon radius")]
uniform float mass;
[expose, range(1.5, 6), default(2.6), label("disc inner")]
uniform float discInner;
[expose, range(3, 20), default(9), label("disc outer")]
uniform float discOuter;
[expose, range(0, 3), default(0.8), label("disc speed")]
uniform float discSpeed;
[expose, range(0, 1), default(0.7), tooltip("Brighter on the side spinning towards you")]
uniform float doppler;
[expose, range(0, 2), default(0.5), tooltip("Disc brightens on the bass")]
uniform float bassGlow;
${ORBIT_CAMERA.replace('default(20), label("height angle")', 'default(8), label("height angle")').replace('default(3)]\nuniform float distance', 'default(16)]\nuniform float distance').replace('default(0.15), label("orbit speed")', 'default(0.05), label("orbit speed")')}
[expose, header("Look"), color, default(1.0, 0.6, 0.25), label("disc colour")]
uniform vec3 discColor;
[expose, color, default(1.0, 0.95, 0.85), label("hot colour")]
uniform vec3 hotColor;
[expose, range(0, 5), default(1.6)]
uniform float brightness;
[expose, range(0, 2), default(1)]
uniform float stars;

vec3 starfield(vec3 d) {
  vec3 c = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float sc = k == 0 ? 120.0 : 260.0;
    vec3 g = floor(d * sc);
    float h = hash21(g.xy + g.z * 31.7);
    c += step(0.997, h) * (0.5 + 0.5 * hash21(g.yz)) * vec3(0.8 + 0.2 * hash21(g.zx), 0.9, 1.0);
  }
  return c + vec3(0.02, 0.015, 0.03) * fbm(d.xy * 3.0 + d.z);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 ro;
  vec3 rd = orbitRay(fragCoord, ro);
  vec3 p = ro, v = rd;
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  float rs = mass;
  vec3 h = cross(p, v);
  float h2 = dot(h, h);
  bool captured = false;
  for (int i = 0; i < 220; i++) {
    float r = length(p);
    float dt = clamp(0.08 * r, 0.02, 0.6);
    vec3 np = p + v * dt;
    // accretion disc crossing (y = 0 plane)
    if (p.y * np.y < 0.0) {
      vec3 q = mix(p, np, p.y / (p.y - np.y));
      float qr = length(q.xz);
      if (qr > discInner * rs && qr < discOuter * rs) {
        float u = (qr - discInner * rs) / ((discOuter - discInner) * rs);
        float ang = atan(q.z, q.x) + iTime * discSpeed / sqrt(qr);
        float rings = 0.55 + 0.45 * fbm(vec2(qr * 3.0, ang * 4.0));
        vec3 vel = normalize(vec3(-q.z, 0.0, q.x));
        float dop = 1.0 + doppler * dot(vel, -rd) * 0.8;
        float heat = pow(1.0 - u, 2.0);
        vec3 c = mix(discColor, hotColor, heat) * rings * dop * dop * (0.3 + 1.7 * heat);
        float a = smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.6, u) * (1.0 - alpha);
        col += c * a * brightness * (1.0 + bassGlow * uFFT.x);
        alpha += a * 0.85;
      }
    }
    p = np;
    // bend: a = -1.5 h^2 r / |r|^5 (photon orbit equation)
    float r2 = dot(p, p);
    v += -1.5 * h2 * rs * p / (r2 * r2 * sqrt(r2)) * dt;
    v = normalize(v);
    if (length(p) < rs) { captured = true; break; }
    if (length(p) > 60.0) break;
  }
  if (!captured) col += (1.0 - alpha) * stars * starfield(normalize(v));
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'city',
    label: 'Raymarched city',
    category: '3D',
    code: `// Endless procedural city: fly down the avenue between towers with lit windows.
${H}
#include "sdf"
[expose, header("Flight"), range(0, 10), default(2)]
uniform float speed;
[expose, range(0.3, 8), default(1.5), label("flight height")]
uniform float height;
[expose, range(-1, 1), default(0.25), tooltip("Weave left and right")]
uniform float weave;
[expose, range(-60, 60), default(0), label("look left/right")]
uniform float lookYaw;
[expose, range(-60, 60), default(-5), label("look up/down")]
uniform float lookPitch;
[expose, range(40, 120), default(75), label("field of view")]
uniform float fov;
[expose, header("City"), range(2, 30), default(9), label("max height")]
uniform float maxHeight;
[expose, range(0.3, 0.9), default(0.7), tooltip("Building width as a fraction of each block")]
uniform float fill;
[expose, range(0, 100), default(3), step(1)]
uniform float seed;
[expose, header("Look"), color, default(1.0, 0.75, 0.4), label("window colour")]
uniform vec3 windowColor;
[expose, color, default(0.3, 0.6, 1.0), label("neon colour")]
uniform vec3 neonColor;
[expose, range(0, 1), default(0.35), label("lit windows")]
uniform float litWindows;
[expose, range(0, 2), default(0.6), tooltip("Windows flicker with the music")]
uniform float musicFlicker;
[expose, color, default(0.05, 0.03, 0.1), label("sky")]
uniform vec3 skyColor;
[expose, range(0, 0.2), default(0.035)]
uniform float fog;

const float CELL = 4.0;
float bHeight(vec2 id) {
  if (abs(id.x) < 0.5) return -1.0; // the avenue
  float h = hash21(id + seed * 13.1);
  return 0.5 + pow(h, 2.0) * maxHeight;
}
float map(vec3 p, out vec2 cellId) {
  vec2 id = floor(p.xz / CELL);
  cellId = id;
  vec2 q = mod(p.xz, CELL) - CELL * 0.5;
  float h = bHeight(id);
  float w = CELL * 0.5 * fill * (0.8 + 0.2 * hash21(id * 1.7 + seed));
  float d = h < 0.0 ? 1e3 : sdBox(vec3(q.x, p.y - h * 0.5, q.y), vec3(w, h * 0.5, w));
  // never step past the cell edge (neighbours may be taller)
  vec2 edge = (CELL * 0.5 - abs(q)) + 0.05;
  d = min(d, max(min(edge.x, edge.y), 0.05));
  return min(d, p.y);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  float z = iTime * speed;
  vec3 ro = vec3(sin(z * 0.15) * weave * CELL * 0.3, height, z);
  vec3 rd = normalize(vec3(uv, 1.0 / tan(radians(fov) * 0.5)));
  rd.yz *= rot(radians(lookPitch));
  rd.xz *= rot(radians(lookYaw) + cos(z * 0.15) * weave * 0.15);
  float t = 0.0;
  vec2 id = vec2(0.0);
  bool hit = false;
  for (int i = 0; i < 200; i++) {
    vec3 p = ro + rd * t;
    float d = map(p, id);
    if (d < 0.002 * t + 0.001) { hit = true; break; }
    t += d;
    if (t > 120.0) break;
  }
  vec3 col = skyColor * (1.0 + 0.6 * max(rd.y, 0.0));
  if (hit) {
    vec3 p = ro + rd * t;
    vec2 dummy;
    vec2 e = vec2(0.002, 0.0);
    vec3 n = normalize(vec3(map(p + e.xyy, dummy) - map(p - e.xyy, dummy), map(p + e.yxy, dummy) - map(p - e.yxy, dummy), map(p + e.yyx, dummy) - map(p - e.yyx, dummy)) + vec3(0.0, 1e-6, 0.0)); // +eps: far away the differences can all be 0
    if (p.y < 0.01) {
      // street: wet asphalt with neon reflections
      float lane = smoothstep(0.06, 0.0, abs(abs(p.x) - 0.1)) * step(0.5, fract(p.z * 0.25));
      col = vec3(0.02) + neonColor * 0.15 * exp(-abs(p.x) * 0.6) + vec3(0.6) * lane;
    } else {
      // facade: window grid
      vec2 wuv = abs(n.x) > 0.5 ? p.zy : p.xy;
      vec2 wg = floor(wuv * vec2(2.5, 3.0));
      vec2 wf = fract(wuv * vec2(2.5, 3.0));
      float win = step(0.2, wf.x) * step(wf.x, 0.8) * step(0.25, wf.y) * step(wf.y, 0.8);
      float lit = step(1.0 - litWindows - musicFlicker * uFFT.z * 0.3, hash21(wg + id * 7.3 + seed));
      col = vec3(0.03, 0.03, 0.04) * (0.5 + 0.5 * n.y);
      col += windowColor * win * lit * (0.7 + 0.6 * hash21(wg * 3.1 + id));
      // neon edge on the roof line
      float roof = smoothstep(0.08, 0.0, abs(p.y - bHeight(id)));
      col += neonColor * roof * 2.0;
    }
    col = mix(col, skyColor, 1.0 - exp(-fog * t));
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'lightning',
    label: 'Lightning',
    category: 'Classic',
    code: `// Electrical arcs between two points, with branches. A new bolt strikes on every beat (or hit).
${H}
[expose, header("Bolt"), range(-1, 1), default(-0.6, 0.9), label("from")]
uniform vec2 pointA;
[expose, range(-1, 1), default(0.5, -0.9), label("to")]
uniform vec2 pointB;
[expose, range(1, 5), default(3), step(1), tooltip("Number of bolts at once")]
uniform float bolts;
[expose, range(0, 0.5), default(0.18), tooltip("How far the bolt wanders")]
uniform float jag;
[expose, range(0, 1), default(0.5)]
uniform float branches;
[expose, range(0.0005, 0.02), default(0.004)]
uniform float thickness;
[expose, header("Timing"), options("Every beat", "Every 2 beats", "Every bar", "On hits", "Continuous crackle")]
uniform int strike;
[expose, range(1, 30), default(6), tooltip("How fast a bolt fades after striking")]
uniform float decay;
[expose, range(0, 30), default(12), tooltip("Crackle: re-shapes per second")]
uniform float crackle;
[expose, header("Look"), color, default(0.55, 0.7, 1.0)]
uniform vec3 color;
[expose, range(0, 4), default(1.5)]
uniform float glow;
[expose, range(0, 1), default(0.25), tooltip("Whole screen flashes on a strike")]
uniform float flash;
[expose, color, default(0.0, 0.0, 0.02)]
uniform vec3 background;

float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
// distance to a jagged polyline from a to b
float bolt(vec2 p, vec2 a, vec2 b, float s, float amp) {
  vec2 dir = b - a;
  vec2 nrm = normalize(vec2(-dir.y, dir.x));
  float d = 1e9;
  vec2 prev = a;
  for (int i = 1; i <= 24; i++) {
    float f = float(i) / 24.0;
    float off = (fbm(vec2(f * 6.0, s)) - 0.5) * 2.0 * amp * sin(f * PI);
    vec2 cur = a + dir * f + nrm * off;
    d = min(d, segDist(p, prev, cur));
    prev = cur;
  }
  return d;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  float aspect = iResolution.x / iResolution.y;
  vec2 a = pointA * vec2(aspect, 1.0), b = pointB * vec2(aspect, 1.0);
  float event, age;
  if (strike == 4) { event = floor(iTime * crackle); age = 0.0; }
  else if (strike == 3) { event = floor(uHit > 0.95 ? iTime * 8.0 : iTime * 0.5); age = -log(max(uHit, 1e-4)) / 4.0; }
  else {
    float per = strike == 0 ? 1.0 : strike == 1 ? 2.0 : 4.0;
    event = floor(uBeat / per);
    age = fract(uBeat / per) * per * 0.5;
  }
  float energy = exp(-age * decay);
  float L = length(b - a);
  float d = 1e9;
  for (int k = 0; k < 5; k++) {
    if (float(k) >= bolts) break;
    float s = event * 7.31 + float(k) * 3.17;
    d = min(d, bolt(p, a, b, s, jag * L));
    // a branch leaves the main bolt part way along
    if (hash11(s + 1.3) < branches) {
      float f = 0.2 + 0.5 * hash11(s + 2.9);
      vec2 dir = b - a;
      vec2 nrm = normalize(vec2(-dir.y, dir.x));
      vec2 from = a + dir * f + nrm * (fbm(vec2(f * 6.0, s)) - 0.5) * 2.0 * jag * L * sin(f * PI);
      vec2 to = from + (rot((hash11(s + 4.1) - 0.5) * 2.2) * dir) * (0.25 + 0.3 * hash11(s + 5.3));
      d = min(d, bolt(p, from, to, s + 9.1, jag * L * 0.5) * 1.6);
    }
  }
  float core = smoothstep(thickness, 0.0, d);
  float halo = thickness * 6.0 / (d + thickness * 2.0);
  vec3 col = background + (vec3(1.0) * core + color * halo * glow) * energy;
  col += color * flash * energy * 0.3;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'flame',
    label: 'Fractal flame',
    category: 'Classic',
    code: `// Fractal-flame style swirls: each pixel is pushed through a chain of flame "variations"
// (sinusoidal, swirl, spherical, horseshoe) and coloured by where it lands. Pixel-iterated, so it is
// smooth and fast rather than a true point-splatting flame.
${H}
[expose, header("Flame"), range(2, 16), default(9), step(1)]
uniform float iterations;
[expose, range(0, 1), default(0.6)]
uniform float swirl;
[expose, range(0, 1), default(0.5)]
uniform float spherical;
[expose, range(0, 1), default(0.4)]
uniform float sinusoidal;
[expose, range(0, 1), default(0.25)]
uniform float horseshoe;
[expose, range(0.3, 3), default(1.2), tooltip("Zoom")]
uniform float zoom;
[expose, range(-2, 2), default(0.2), tooltip("How fast the transforms drift")]
uniform float morphSpeed;
[expose, range(0, 1), default(0.3), tooltip("Transforms shift on the bass")]
uniform float bassMorph;
[expose, header("Colour"), color, default(1.0, 0.45, 0.1)]
uniform vec3 colorA;
[expose, color, default(0.3, 0.2, 1.0)]
uniform vec3 colorB;
[expose, color, default(1.0, 0.9, 0.6)]
uniform vec3 colorC;
[expose, range(0.1, 8), default(3)]
uniform float brightness;
[expose, range(0.3, 3), default(0.9), tooltip("Contrast of the glow")]
uniform float gamma;

vec2 variation(vec2 p) {
  float r2 = dot(p, p) + 1e-4;
  float r = sqrt(r2);
  vec2 v = vec2(0.0);
  v += sinusoidal * sin(p);
  v += spherical * p / r2;
  float s = sin(r2), c = cos(r2);
  v += swirl * vec2(p.x * s - p.y * c, p.x * c + p.y * s);
  v += horseshoe * vec2((p.x - p.y) * (p.x + p.y), 2.0 * p.x * p.y) / r;
  return v;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y / zoom * 2.0;
  float tm = iTime * morphSpeed + bassMorph * uFFT.x;
  vec3 col = vec3(0.0);
  float dens = 0.0;
  for (int i = 0; i < 16; i++) {
    if (float(i) >= iterations) break;
    int k = i % 3;
    float fk = float(k);
    // one of three affine transforms, slowly drifting
    mat2 m = rot(tm * (0.3 + 0.2 * fk) + fk * 2.1) * (0.8 + 0.15 * sin(tm + fk));
    vec2 off = vec2(cos(tm * 0.7 + fk * 2.0), sin(tm * 0.5 + fk * 1.3)) * 0.5;
    p = variation(m * p + off);
    // filaments: closeness to the axes of the current point, weighted towards the centre
    float w = (exp(-abs(p.x) * 6.0) + exp(-abs(p.y) * 6.0)) * exp(-dot(p, p) * 0.15);
    vec3 c = k == 0 ? colorA : k == 1 ? colorB : colorC;
    col += c * w;
    dens += w;
  }
  col /= max(dens, 1e-4); // average colour of the hits
  dens /= iterations;
  vec3 outc = col * pow(dens * brightness, gamma);
  fragColor = vec4(outc, 1.0);
}
`,
  },
  {
    key: 'tree',
    label: 'Fractal tree (L-system)',
    category: 'Classic',
    code: `// A grown tree from an L-system rule (F -> F[+F][-F], optionally with a middle branch), but every branch is
// different: its angle, length, bend and growth timing come from the seed. Branches taper and droop, wind runs
// outwards from the trunk, leaves / blossoms cluster at the tips and petals drift down.
// Animate "grow" to watch it sprout, then "bloom" to let it flower.
${H}
[expose, header("Growth"), range(0, 1), default(1), tooltip("0 = seed, 1 = fully grown. Keyframe it to watch the tree grow")]
uniform float grow;
[expose, range(0, 1), default(1), tooltip("Leaves / blossoms: 0 = bare branches, 1 = full")]
uniform float bloom;
[expose, range(0, 2), default(0.6), label("growth stagger"), tooltip("Branches sprout at different times instead of level by level")]
uniform float growStagger;
[expose, header("Shape"), range(0, 999), default(7), step(1), tooltip("A different tree")]
uniform float seed;
[expose, range(2, 11), default(9), step(1), tooltip("Branching levels (more = denser, slower)")]
uniform float depth;
[expose, options("Two (F -> F[+F][-F])", "Three (with a middle branch)")]
uniform int branching;
[expose, range(5, 70), default(26), unit("°"), label("branch angle")]
uniform float angle;
[expose, range(0, 1), default(0.45), label("angle randomness")]
uniform float angleJitter;
[expose, range(0.55, 0.85), default(0.76), tooltip("Each branch is this much shorter than its parent")]
uniform float shrink;
[expose, range(0, 0.5), default(0.25), label("length randomness")]
uniform float lengthJitter;
[expose, range(0, 45), default(14), unit("°"), tooltip("Branches bend halfway along (random direction)")]
uniform float curve;
[expose, range(-1, 2), default(0.25), tooltip("Outer branches hang down under their weight (weeping willow at 1.5+, negative reaches up)")]
uniform float droop;
[expose, range(0, 0.5), default(0.08), tooltip("Chance of a branch being missing")]
uniform float prune;
[expose, range(0.1, 0.6), default(0.36), label("trunk length")]
uniform float trunk;
[expose, range(0.005, 0.08), default(0.034), label("trunk width")]
uniform float thickness;
[expose, range(0.5, 0.9), default(0.7), tooltip("How fast branches get thinner")]
uniform float taper;
[expose, range(-30, 30), default(0), unit("°")]
uniform float lean;
[expose, header("Wind"), range(0, 20), default(3), unit("°")]
uniform float wind;
[expose, range(0, 4), default(0.9), label("wind speed")]
uniform float windSpeed;
[expose, range(0, 20), default(4), unit("°"), label("bass sway"), tooltip("Extra sway on the bass")]
uniform float bassSway;
[expose, header("Leaves"), range(0, 0.06), default(0.022), label("leaf size")]
uniform float leafSize;
[expose, range(1, 4), default(2), step(1), label("leaf levels"), tooltip("How many of the outer levels carry leaves")]
uniform float leafLevels;
[expose, color, default(1.0, 0.55, 0.75), label("leaf colour A")]
uniform vec3 leafA;
[expose, color, default(1.0, 0.85, 0.9), label("leaf colour B")]
uniform vec3 leafB;
[expose, range(0, 80), default(24), step(1), tooltip("Falling petals / leaves")]
uniform float petals;
[expose, range(0, 1), default(0.35), label("leaf glow")]
uniform float leafGlow;
[expose, header("Look"), color, default(0.16, 0.1, 0.08), label("bark dark")]
uniform vec3 barkDark;
[expose, color, default(0.55, 0.42, 0.33), label("bark light")]
uniform vec3 barkLight;
[expose, color, default(0.05, 0.06, 0.16), label("sky top")]
uniform vec3 skyTop;
[expose, color, default(0.35, 0.22, 0.35), label("sky horizon")]
uniform vec3 skyBottom;
[expose, color, default(0.06, 0.05, 0.07), label("ground")]
uniform vec3 groundColor;
[expose, toggle, default(1), label("show ground")]
uniform float showGround;
[expose, header("Placement"), range(-1.5, 1.5), default(0, -0.82), tooltip("Where the trunk stands")]
uniform vec2 position;
[expose, range(0.2, 3), default(1)]
uniform float size;

#define STACK 24
float hashf(float x) { return hash11(x * 0.6180339 + seed * 1.37 + 0.123); }

// distance to segment a-b, how far along (0..1), and which side (signed)
vec3 segInfo(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return vec3(length(pa - ba * h), h, (ba.x * pa.y - ba.y * pa.x) / length(ba));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  vec2 p = (uv - position) / size;
  float px = 2.0 / iResolution.y / size;
  float grown = grow * (depth + growStagger);
  float spread = radians(angle);
  float lenMax = 1.0 + lengthJitter;
  float kids = branching == 1 ? 3.0 : 2.0;

  // depth-first walk over the real branches; whole subtrees out of reach are skipped
  // one array (dynamic writes are costly on some GPUs): start xy, direction angle (0 = up), level * 2^18 + branch id
  vec4 S[STACK];
  int sp = 1;
  S[0] = vec4(0.0, 0.0, radians(lean), 1.0);
  float bestW = 1e9, wShade = 0.0, wLev = 0.0;
  float bestL = 1e9, leafId = 0.0;
  for (int it = 0; it < 700; it++) {
    if (sp == 0 || bestL < -px) break; // nothing left, or hidden under a leaf
    sp--;
    vec4 s = S[sp];
    float lev = floor(s.w / 262144.0), id = s.w - lev * 262144.0;
    vec2 a = s.xy;
    // length: nominal for the level, varied per branch (the trunk is exact)
    float len = lev == 0.0 ? trunk : trunk * pow(shrink, lev) * (1.0 + (hashf(id + 307.0) - 0.5) * 2.0 * lengthJitter) * (branching == 1 && mod(id, 3.0) == 2.0 ? 0.85 : 1.0);
    // reach of this branch and everything above it: the longest possible chain of branches (bends only shorten it)
    float reach = trunk * pow(shrink, lev) * lenMax * (1.0 - pow(shrink, depth - lev)) / (1.0 - shrink) + leafSize * 2.5 + thickness;
    // skip it when it can't be nearer than what we have, or can't come within glow range anyway
    if (length(p - a) - reach > min(max(bestW, bestL), 0.025)) continue;
    float h1 = hashf(id), h2 = hashf(id + 17.0), h3 = hashf(id + 41.0);
    float g = clamp(grown - lev - h1 * growStagger, 0.0, 1.0);
    if (g <= 0.0) continue;
    float lf = lev / depth;
    // wind: outer branches sway more and later (the gust runs outwards)
    float sway = radians(wind) * sin(iTime * windSpeed - lev * 0.6 + h2 * 1.3) * (0.15 + lf) + radians(bassSway) * uFFT.x * lf;
    float th1 = s.z + sway;
    float out1 = th1 == 0.0 ? 1.0 : sign(th1);
    float th2 = th1 + (h2 - 0.5) * 2.0 * radians(curve) + droop * lf * lf * out1 * 0.9;
    float hl = len * g * 0.5;
    vec2 m = a + vec2(sin(th1), cos(th1)) * hl;
    vec2 b = m + vec2(sin(th2), cos(th2)) * hl;
    // tapered wood
    float w0 = thickness * pow(taper, lev) * mix(0.35, 1.0, g);
    float wm = w0 * sqrt(taper), w1 = w0 * taper;
    vec3 r = segInfo(p, a, m);
    float dd = r.x - mix(w0, wm, r.y);
    if (dd < bestW) { bestW = dd; wShade = r.z / max(mix(w0, wm, r.y), 1e-5); wLev = lev; }
    r = segInfo(p, m, b);
    dd = r.x - mix(wm, w1, r.y);
    if (dd < bestW) { bestW = dd; wShade = r.z / max(mix(wm, w1, r.y), 1e-5); wLev = lev + r.y; }
    // leaves: a small cluster at the end of the outer branches
    if (bloom > 0.0 && lev >= depth - leafLevels - 1.0 && g >= 1.0 && length(p - b) < leafSize * 3.0 + min(bestL, 0.025)) {
      for (int k = 0; k < 3; k++) {
        float fk = float(k);
        vec2 o = (vec2(hashf(id * 3.0 + fk), hashf(id * 5.0 + fk + 9.0)) - 0.5) * leafSize * 3.0;
        float rad = leafSize * (0.55 + 0.7 * hashf(id * 7.0 + fk)) * bloom;
        float ld = length(p - b - o) - rad;
        if (ld < bestL) { bestL = ld; leafId = id * 3.0 + fk; }
      }
    }
    // children
    if (g >= 1.0 && lev + 1.0 < depth) {
      // push the child on the pixel's side last, so it is visited first (finds near branches early = more skipping)
      bool rightFirst = dot(p - b, vec2(cos(th2), -sin(th2))) > 0.0;
      for (int kk = 0; kk < 3; kk++) {
        if (float(kk) >= kids || sp >= STACK) break;
        int k = rightFirst ? kk : int(kids) - 1 - kk;
        float fk = float(k);
        float hk = hashf(id * 3.0 + fk + 101.0);
        if (lev > 0.0 && hashf(id * 3.0 + fk + 211.0) < prune) continue;
        float side = kids == 3.0 ? fk - 1.0 : fk * 2.0 - 1.0;
        float ca = th2 + side * spread * (1.0 + (hk - 0.5) * 2.0 * angleJitter) + (kids == 3.0 && k == 1 ? (hk - 0.5) * spread * 0.5 : 0.0);
        S[sp] = vec4(b, ca, (lev + 1.0) * 262144.0 + id * 3.0 + fk + 1.0);
        sp++;
      }
    }
  }

  // ---- compose ----
  vec3 col = mix(skyBottom, skyTop, smoothstep(-1.0, 1.0, uv.y));
  float groundY = position.y;
  if (showGround > 0.5) {
    float gcov = smoothstep(groundY + 0.004, groundY - 0.004, uv.y);
    vec3 gc = groundColor * (1.0 + 0.6 * smoothstep(groundY - 0.25, groundY, uv.y));
    // soft shadow under the crown
    float shadow = exp(-pow((uv.x - position.x) / (size * 0.7), 2.0) - pow((uv.y - groundY + 0.03) / 0.05, 2.0));
    gc *= 1.0 - 0.6 * shadow;
    col = mix(col, gc, gcov);
  }
  // wood: round-looking bark (lit from the upper left), lighter towards the twigs
  float wc = clamp(0.5 - bestW / px, 0.0, 1.0);
  float light = clamp(0.5 - 0.5 * wShade, 0.0, 1.0);
  vec3 bark = mix(barkDark, barkLight, light * (0.6 + 0.4 * clamp(wLev / depth, 0.0, 1.0)));
  bark *= 0.85 + 0.3 * vnoise(p * vec2(30.0, 90.0));
  col = mix(col, bark, wc);
  // leaves on top, each its own shade
  float lc = clamp(0.5 - bestL / px, 0.0, 1.0);
  vec3 leaf = mix(leafA, leafB, hash11(leafId * 0.731)) * (0.75 + 0.35 * hash11(leafId * 1.913));
  col = mix(col, leaf, lc);
  col += mix(leafA, leafB, 0.5) * leafGlow * bloom * exp(-max(bestL, 0.0) * 120.0) * 0.5;
  // falling petals: drift down from the crown, swaying
  vec2 crown = vec2(0.0, trunk * 2.4);
  for (int i = 0; i < 80; i++) {
    if (float(i) >= petals) break;
    float fi = float(i);
    float period = 5.0 + 4.0 * hashf(fi + 500.0);
    float ph = fract(iTime / period + hashf(fi + 600.0));
    vec2 start = crown + (vec2(hashf(fi + 700.0), hashf(fi + 800.0)) - 0.5) * vec2(trunk * 3.5, trunk * 1.2);
    vec2 q = start + vec2(sin(iTime * 1.3 + fi) * 0.06 + ph * 0.25 * (hashf(fi + 900.0) - 0.3), -ph * (start.y + 0.02));
    vec2 dq = rot(iTime * (1.0 + hashf(fi)) + fi) * (p - q);
    float pd = length(dq / vec2(1.0, 0.5)) - leafSize * 0.5;
    float pa = clamp(0.5 - pd / px, 0.0, 1.0) * smoothstep(0.0, 0.08, ph) * smoothstep(1.0, 0.85, ph) * bloom;
    col = mix(col, mix(leafA, leafB, hashf(fi + 1000.0)), pa);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'mandelzoom',
    label: 'Mandelbrot zoom',
    category: 'Classic',
    code: `// The classic infinite zoom. Keyframe "zoom" (or use zoom speed) to dive in; pick a target with "centre".
// Single precision: detail runs out at around zoom 15 (about 3e6 times), so the zoom bounces back there.
${H}
[expose, header("Zoom"), range(0, 15), default(0), tooltip("Zoom depth (powers of e). Keyframe it, or use zoom speed")]
uniform float zoom;
[expose, range(0, 1), default(0.25), label("zoom speed"), tooltip("Added per second; ping-pongs at the limit")]
uniform float zoomSpeed;
[expose, range(-2, 1), default(-0.743643887, 0.131825904), tooltip("Point to zoom into (a seahorse valley spiral by default)")]
uniform vec2 centre;
[expose, range(-180, 180), default(0), unit("°")]
uniform float angle;
[expose, range(0, 30), default(4), unit("°/s"), label("spin")]
uniform float spin;
[expose, range(64, 1000), default(400), step(1)]
uniform float iterations;
[expose, header("Colour"), range(0.01, 1), default(0.08), label("colour density")]
uniform float colorDensity;
[expose, range(-2, 2), default(0.3), label("colour cycle")]
uniform float colorCycle;
[expose, color, default(0.5, 0.5, 0.5)]
uniform vec3 palA;
[expose, color, default(0.5, 0.5, 0.5)]
uniform vec3 palB;
[expose, color, default(1.0, 1.0, 1.0)]
uniform vec3 palC;
[expose, color, default(0.0, 0.1, 0.2)]
uniform vec3 palD;
[expose, color, default(0, 0, 0), label("inside colour")]
uniform vec3 inside;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float z = zoom + iTime * zoomSpeed;
  z = 15.0 - abs(mod(z, 30.0) - 15.0); // ping-pong at the precision limit
  vec2 uv = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  uv = rot(radians(angle + spin * iTime)) * uv;
  vec2 c = centre + uv * 1.5 * exp(-z);
  vec2 w = vec2(0.0);
  float n = 0.0;
  bool escaped = false;
  for (int i = 0; i < 1000; i++) {
    if (float(i) >= iterations) break;
    w = vec2(w.x * w.x - w.y * w.y, 2.0 * w.x * w.y) + c;
    if (dot(w, w) > 256.0) { escaped = true; break; }
    n += 1.0;
  }
  vec3 col = inside;
  if (escaped) {
    float sn = n - log2(log2(dot(w, w))) + 4.0;
    col = palette(sn * colorDensity + iTime * colorCycle, palA, palB, palC, palD);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'chladni',
    label: 'Chladni patterns',
    category: 'Audio',
    code: `// Chladni figures: sand gathers on the still lines of a vibrating plate. The music picks the vibration mode.
${H}
[expose, header("Plate"), range(1, 12), default(3), label("mode n")]
uniform float modeN;
[expose, range(1, 12), default(5), label("mode m")]
uniform float modeM;
[expose, range(0, 6), default(2.5), tooltip("How much the bass and mids shift the mode")]
uniform float audioMorph;
[expose, range(0, 1), default(0.15), label("drift"), tooltip("Slow wander between modes")]
uniform float drift;
[expose, options("Square plate", "Round plate")]
uniform int shape;
[expose, range(0.3, 1.2), default(0.9)]
uniform float size;
[expose, header("Sand"), range(2, 60), default(18), tooltip("Higher = thinner lines")]
uniform float sharpness;
[expose, range(0, 1), default(0.5), tooltip("Grainy sand texture")]
uniform float grain;
[expose, color, default(0.95, 0.85, 0.6), label("sand colour")]
uniform vec3 sandColor;
[expose, color, default(0.08, 0.08, 0.1), label("plate colour")]
uniform vec3 plateColor;
[expose, color, default(0.0, 0.0, 0.0)]
uniform vec3 background;
[expose, range(0, 2), default(0.4)]
uniform float glow;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y / size;
  float inside = shape == 0 ? step(max(abs(p.x), abs(p.y)), 1.0) : step(length(p), 1.0);
  float n = modeN + audioMorph * uFFT.x + drift * sin(iTime * 0.3) * 2.0;
  float m = modeM + audioMorph * uFFT.y + drift * cos(iTime * 0.23) * 2.0;
  vec2 q = shape == 0 ? p * 0.5 + 0.5 : vec2(length(p), atan(p.y, p.x) / PI);
  float v;
  if (shape == 0) v = cos(n * PI * q.x) * cos(m * PI * q.y) - cos(m * PI * q.x) * cos(n * PI * q.y);
  else v = cos(n * PI * q.x * 1.5) * cos(floor(m) * PI * q.y) ; // radial x angular mode
  float sand = exp(-abs(v) * sharpness);
  float g = mix(1.0, hash21(floor(fragCoord)), grain);
  sand *= smoothstep(0.2, 0.8, g + sand * 0.5);
  vec3 col = mix(plateColor, sandColor, sand);
  col += sandColor * glow * exp(-abs(v) * sharpness * 0.25) * 0.2;
  fragColor = vec4(mix(background, col, inside), 1.0);
}
`,
  },
  {
    key: 'ribbons',
    label: 'Neon ribbons',
    category: 'Classic',
    code: `// Flowing, twisting neon ribbons. Each ribbon flips edge-on as it twists, so it narrows to a bright line.
${H}
[expose, header("Ribbons"), range(1, 12), default(5), step(1)]
uniform float count;
[expose, range(0.005, 0.2), default(0.06)]
uniform float width;
[expose, range(0, 1), default(0.35), tooltip("How far the ribbons swing up and down")]
uniform float amplitude;
[expose, range(0.2, 6), default(1.6)]
uniform float frequency;
[expose, range(-4, 4), default(0.8)]
uniform float speed;
[expose, range(0, 10), default(2.5), tooltip("Twists across the screen")]
uniform float twist;
[expose, range(0, 1), default(0.4), tooltip("Spread between the ribbons")]
uniform float spread;
[expose, range(0, 1), default(0.3), tooltip("Ribbons swell on the bass")]
uniform float bassSwell;
[expose, header("Look"), color, default(1.0, 0.2, 0.6)]
uniform vec3 colorA;
[expose, color, default(0.1, 0.8, 1.0)]
uniform vec3 colorB;
[expose, range(0, 4), default(1.2)]
uniform float glow;
[expose, range(-90, 90), default(-10), unit("°")]
uniform float angle;
[expose, color, default(0.01, 0.0, 0.03)]
uniform vec3 background;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  p = rot(radians(angle)) * p;
  vec3 col = background;
  for (int i = 0; i < 12; i++) {
    if (float(i) >= count) break;
    float fi = float(i);
    float k = count > 1.0 ? fi / (count - 1.0) : 0.5;
    float ph = fi * 1.7;
    float t = iTime * speed;
    float y = (k - 0.5) * spread * 1.6
            + amplitude * (sin(p.x * frequency + t + ph) * 0.7 + sin(p.x * frequency * 1.9 - t * 0.6 + ph * 2.0) * 0.3);
    float tw = cos(p.x * twist + t * 0.7 + ph);
    float w = width * (abs(tw) * 0.9 + 0.1) * (1.0 + bassSwell * uFFT.x);
    float d = abs(p.y - y);
    vec3 c = mix(colorA, colorB, k) * (0.6 + 0.4 * tw * tw);
    float body = smoothstep(w, w * 0.7, d) * (0.35 + 0.65 * abs(tw));
    float edge = exp(-abs(d - w) * 120.0) * 0.8;
    col += c * (body + edge) + c * glow * 0.004 / (d + 0.004) * (1.0 - abs(tw) * 0.5);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'ferrofluid',
    label: 'Ferrofluid',
    category: '3D',
    code: `// A blob of magnetic fluid: glossy black metal that grows spikes on the bass and on hits.
${H}
#include "sdf"
[expose, header("Fluid"), range(0.3, 1.5), default(0.9)]
uniform float radius;
[expose, range(0, 1), default(0.15), tooltip("Spike height at rest")]
uniform float spikes;
[expose, range(0, 1.5), default(0.6), tooltip("Spike height added by the bass")]
uniform float bassSpikes;
[expose, range(0, 1.5), default(0.4), tooltip("Spike height added on hits")]
uniform float hitSpikes;
[expose, range(2, 12), default(6), tooltip("How many spikes (density on the surface)")]
uniform float spikeDensity;
[expose, range(0.5, 4), default(1.4), tooltip("Higher = needle-sharp spikes")]
uniform float sharpness;
[expose, range(0, 1), default(0.25), tooltip("Blob wobble")]
uniform float wobble;
[expose, range(-2, 2), default(0.2)]
uniform float spin;
${ORBIT_CAMERA.replace('default(0.15), label("orbit speed")', 'default(0)').replace('default(3)]\nuniform float distance', 'default(3.6)]\nuniform float distance')}
[expose, header("Look"), color, default(0.02, 0.02, 0.025)]
uniform vec3 color;
[expose, color, default(1.0, 0.4, 0.15), label("rim colour")]
uniform vec3 rimColor;
[expose, color, default(0.3, 0.5, 1.0), label("sky colour")]
uniform vec3 skyColor;
[expose, range(0, 1), default(0.9), tooltip("Mirror-like reflections")]
uniform float gloss;
[expose, color, default(0.0, 0.0, 0.0)]
uniform vec3 background;

float spikeField(vec3 n) {
  // nearest point of a lattice of directions -> a cone-shaped spike there
  vec3 s = n * spikeDensity;
  vec3 c = floor(s) + 0.5;
  float best = 1e9;
  for (int i = 0; i < 8; i++) {
    vec3 o = vec3(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1)) - 0.5;
    vec3 cc = floor(s + o) + 0.5;
    vec3 dir = normalize(cc + (hash33(cc) - 0.5) * 0.6);
    best = min(best, 1.0 - dot(n, dir));
  }
  float a = clamp(1.0 - sqrt(2.0 * max(best, 0.0)) * spikeDensity * 0.9, 0.0, 1.0); // linear in angle = cone
  return pow(a, sharpness);
}
float map(vec3 p) {
  p.xz *= rot(iTime * spin);
  float r = length(p);
  vec3 n = p / max(r, 1e-4);
  float wob = wobble * 0.1 * (sin(p.x * 3.0 + iTime * 2.0) + sin(p.y * 4.0 - iTime * 1.7) + sin(p.z * 3.5 + iTime * 1.3));
  float h = (spikes + bassSpikes * uFFT.x + hitSpikes * uHit) * spikeField(n);
  return (r - radius - wob - h) * 0.3;
}
vec3 env(vec3 d) {
  float sky = smoothstep(-0.2, 0.8, d.y);
  float strip = smoothstep(0.92, 0.99, abs(d.x)) * step(0.0, d.y);
  return mix(vec3(0.02), skyColor, sky) + vec3(3.0) * strip;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 ro;
  vec3 rd = orbitRay(fragCoord, ro);
  float t = 0.0;
  bool hit = false;
  for (int i = 0; i < 140; i++) {
    float d = map(ro + rd * t);
    if (d < 0.0005) { hit = true; break; }
    t += d;
    if (t > 20.0) break;
  }
  vec3 col = background;
  if (hit) {
    vec3 p = ro + rd * t;
    vec2 e = vec2(0.001, 0.0);
    vec3 n = normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    vec3 refl = env(reflect(rd, n));
    col = color + refl * mix(0.04, 1.0, fres) * gloss;
    col += rimColor * fres * 0.6;
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'lissajous',
    label: 'Lissajous / XY scope',
    category: 'Audio',
    code: `// An XY oscilloscope. "Music" plots left against right channel (a mono track draws a diagonal line);
// "Figure" draws classic Lissajous curves from two frequencies, no music needed.
${H}
[expose, header("Scope"), options("Music (stereo XY)", "Figure (a:b)", "Figure, music-driven")]
uniform int source;
[expose, range(0.1, 1), default(0.7)]
uniform float amplitude;
[expose, options("XY (left = x, right = y)", "Goniometer (mid / side, rotated 45°)")]
uniform int axes;
[expose, header("Figure"), range(1, 9), default(3), label("a (x freq)")]
uniform float freqA;
[expose, range(1, 9), default(2), label("b (y freq)")]
uniform float freqB;
[expose, range(0, 2), default(0.3), label("phase speed")]
uniform float phaseSpeed;
[expose, header("Look"), range(0.001, 0.03), default(0.006)]
uniform float thickness;
[expose, color, default(0.3, 1.0, 0.5)]
uniform vec3 color;
[expose, range(0, 4), default(1.2)]
uniform float glow;
[expose, range(0, 0.98), default(0.75), tooltip("Phosphor afterglow (previous frames fade out)")]
uniform float persistence;
[expose, range(0, 1), default(0.3)]
uniform float grid;
[expose, color, default(0.0, 0.02, 0.01)]
uniform vec3 background;

vec2 samplePoint(float f) {
  vec2 v;
  if (source == 0) {
    v = vec2(texture(uStereo, vec2(f, 0.25)).x, texture(uStereo, vec2(f, 0.75)).x) * 2.0 - 1.0;
  } else {
    float ph = iTime * phaseSpeed;
    float amp = source == 2 ? 0.4 + uFFT.x * 0.8 : 1.0;
    float s = f * TAU;
    v = vec2(sin(freqA * s + ph), sin(freqB * s)) * amp;
  }
  if (axes == 1) v = vec2(v.x - v.y, v.x + v.y) * 0.7071;
  return v * amplitude;
}
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  float d = 1e9;
  const int N = 160;
  vec2 prev = samplePoint(0.0);
  for (int i = 1; i <= N; i++) {
    vec2 cur = samplePoint(float(i) / float(N));
    d = min(d, segDist(p, prev, cur));
    prev = cur;
  }
  float line = smoothstep(thickness, 0.0, d) + glow * thickness * 0.5 / (d + thickness);
  vec3 old = texture(uPrev, uv).rgb;
  vec2 g = abs(fract(p * 4.0) - 0.5);
  float gl = grid * 0.05 * step(0.47, max(g.x, g.y));
  vec3 col = max(background + gl * color, old * persistence);
  col = max(col, color * line);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'waterfall',
    label: 'Spectrum waterfall',
    category: 'Audio',
    channels: [{ kind: 'audio' }],
    code: `// Scrolling spectrogram: the newest spectrum enters at the edge and the history flows away.
// (iChannel0 = music, set automatically. It builds up while playing: after a jump the history starts empty.)
${H}
[expose, header("Spectrogram"), options("Down", "Up", "Left", "Right")]
uniform int direction;
[expose, range(1, 8), default(2), step(1), tooltip("Pixels per frame")]
uniform float scrollSpeed;
[expose, range(0.5, 4), default(1.4)]
uniform float gain;
[expose, range(0.3, 3), default(2), tooltip("Higher = more room for the bass (log-like frequency axis)")]
uniform float freqCurve;
[expose, range(0, 1), default(0.0), tooltip("Old lines fade out")]
uniform float fade;
[expose, header("Colour"), color, default(0.0, 0.0, 0.1), label("quiet")]
uniform vec3 colorLow;
[expose, color, default(0.8, 0.1, 0.5), label("medium")]
uniform vec3 colorMid;
[expose, color, default(1.0, 0.95, 0.5), label("loud")]
uniform vec3 colorHigh;

vec3 heat(float v) {
  return v < 0.5 ? mix(colorLow, colorMid, v * 2.0) : mix(colorMid, colorHigh, v * 2.0 - 2.0 * 0.5);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 px = 1.0 / iResolution.xy;
  vec2 uv = fragCoord * px;
  bool vertical = direction < 2;
  float along = vertical ? uv.y : uv.x;   // scroll axis
  float across = vertical ? uv.x : uv.y;  // frequency axis
  // the newest line sits at the start edge
  bool atStart = direction == 0 ? along > 1.0 - scrollSpeed * px.y : direction == 1 ? along < scrollSpeed * px.y : direction == 2 ? along > 1.0 - scrollSpeed * px.x : along < scrollSpeed * px.x;
  vec3 col;
  if (atStart) {
    float lvl = texture(iChannel0, vec2(pow(across, freqCurve) * 0.5, 0.25)).x;
    col = heat(clamp(lvl * gain - (gain - 1.0) * 0.3, 0.0, 1.0));
  } else {
    vec2 off = direction == 0 ? vec2(0.0, px.y) : direction == 1 ? vec2(0.0, -px.y) : direction == 2 ? vec2(px.x, 0.0) : vec2(-px.x, 0.0);
    col = texture(uPrev, uv + off * scrollSpeed).rgb;
    col = mix(col, colorLow, fade * 0.02);
  }
  fragColor = vec4(col, 1.0);
}
`,
  },
];
