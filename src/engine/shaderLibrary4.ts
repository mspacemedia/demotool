// Simulation presets (Phase 3): `#pragma simulate` shaders. mainImage() is one step reading the previous state
// from uPrev; mainDisplay() draws the state. They run from the clip start at a fixed rate and are seek-safe.
import type { ShaderPreset } from './shaderLibrary';

const H = `#include "common"\n#include "noise"\n`;

export const SIM_PRESETS: ShaderPreset[] = [
  {
    key: 'reactiondiffusion',
    label: 'Reaction-diffusion (Gray-Scott)',
    category: 'Simulation',
    code: `// Two chemicals that feed on and spread into each other grow coral, spots, worms or mazes.
// A simulation: it runs from the start of the clip, so jumping around the timeline always shows the same thing.
#pragma simulate rate(900) scale(0.5)
${H}
[expose, header("Pattern"), options("Coral", "Mitosis (dividing cells)", "Worms", "Spots", "Maze", "Custom (feed / kill)"), label("pattern")]
uniform int pattern;
[expose, range(0.01, 0.1), default(0.055), label("feed"), tooltip("Custom pattern: how fast chemical A is fed in")]
uniform float feed;
[expose, range(0.04, 0.075), default(0.062), label("kill"), tooltip("Custom pattern: how fast chemical B dies")]
uniform float kill;
[expose, range(0.1, 1), default(1), tooltip("How fast it grows")]
uniform float speed;
[expose, range(0.5, 3), default(1.2), label("feature size")]
uniform float featureSize;
[expose, header("Seeds"), range(1, 60), default(14), label("seeds"), tooltip("Starting drops")]
uniform float seeds;
[expose, range(0, 100), default(0)]
uniform float seed;
[expose, toggle, default(1), label("seed on hits"), tooltip("Every detected kick drops new seeds")]
uniform float seedOnHits;
[expose, header("Music"), range(0, 0.02), default(0.004), label("bass feed"), tooltip("The bass feeds the growth")]
uniform float bassFeed;
[expose, header("Look"), color, default(0.02, 0.03, 0.08), label("background")]
uniform vec3 colBg;
[expose, color, default(0.05, 0.55, 0.85), label("colour")]
uniform vec3 colMid;
[expose, color, default(1.0, 0.92, 0.75), label("highlight")]
uniform vec3 colHi;
[expose, range(0, 2), default(1), tooltip("Lighting from the slopes of the pattern")]
uniform float relief;

vec2 fk() {
  if (pattern == 0) return vec2(0.0545, 0.062);
  if (pattern == 1) return vec2(0.0367, 0.0649);
  if (pattern == 2) return vec2(0.078, 0.061);
  if (pattern == 3) return vec2(0.035, 0.065);
  if (pattern == 4) return vec2(0.029, 0.057);
  return vec2(feed, kill);
}
float drops(vec2 p, float n, float s) {
  float b = 0.0;
  for (int i = 0; i < 60; i++) {
    if (float(i) >= n) break;
    vec2 c = hash22(vec2(float(i) * 1.37 + s, s * 0.71 + 3.1));
    float r = 0.01 + 0.025 * hash11(float(i) * 7.7 + s);
    vec2 d = (p - c) * vec2(iResolution.x / iResolution.y, 1.0);
    b = max(b, step(length(d), r) * (0.7 + 0.3 * vnoise(p * 300.0 + float(i))));
  }
  return b;
}
vec2 at(vec2 fragCoord, vec2 o) { return texture(uPrev, (fragCoord + o * featureSize) / iResolution.xy).rg; }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  if (iFrame == 0) {
    fragColor = vec4(1.0, drops(uv, seeds, seed), 0.0, 1.0);
    return;
  }
  vec2 c = at(fragCoord, vec2(0.0));
  vec2 lap = -c
    + 0.2 * (at(fragCoord, vec2(1, 0)) + at(fragCoord, vec2(-1, 0)) + at(fragCoord, vec2(0, 1)) + at(fragCoord, vec2(0, -1)))
    + 0.05 * (at(fragCoord, vec2(1, 1)) + at(fragCoord, vec2(-1, 1)) + at(fragCoord, vec2(1, -1)) + at(fragCoord, vec2(-1, -1)));
  vec2 p = fk();
  float F = p.x + bassFeed * uFFT.x;
  float a = c.x, b = c.y;
  float abb = a * b * b;
  float dt = 0.5 * speed; // larger explicit steps overshoot into a checkerboard
  a += (1.0 * lap.x - abb + F * (1.0 - a)) * dt;
  b += (0.5 * lap.y + abb - (p.y + F) * b) * dt;
  // fresh drops on a kick (the hit pulse is near 1 for a few steps)
  if (seedOnHits > 0.5 && uHit > 0.97) b = max(b, drops(uv, 3.0, floor(iTime * 8.0) + seed * 13.0));
  fragColor = vec4(clamp(a, 0.0, 1.0), clamp(b, 0.0, 1.0), 0.0, 1.0);
}

void mainDisplay(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 px = 1.0 / vec2(textureSize(uPrev, 0));
  float b = texture(uPrev, uv).g;
  float bx = texture(uPrev, uv + vec2(px.x, 0.0)).g - texture(uPrev, uv - vec2(px.x, 0.0)).g;
  float by = texture(uPrev, uv + vec2(0.0, px.y)).g - texture(uPrev, uv - vec2(0.0, px.y)).g;
  vec3 n = normalize(vec3(-bx * relief * 6.0, -by * relief * 6.0, 1.0));
  vec3 l = normalize(vec3(-0.5, 0.6, 0.7));
  float diff = max(dot(n, l), 0.0);
  float spec = pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0) * relief;
  vec3 col = mix(colBg, colMid, smoothstep(0.08, 0.3, b));
  col = mix(col, colHi, smoothstep(0.3, 0.55, b));
  col *= 0.55 + 0.6 * diff;
  col += spec * 0.5 * colHi;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'lenia',
    label: 'Lenia (smooth life)',
    category: 'Simulation',
    code: `// Lenia: a smooth Game of Life. Every cell looks at a ring around it and grows or fades, which breeds soft,
// gliding creatures out of random soup.
#pragma simulate rate(30) scale(0.25)
${H}
[expose, header("Life"), range(5, 16), default(11), tooltip("Reach of each cell, in cells (bigger = bigger creatures, slower to compute)")]
uniform float radius;
[expose, range(0.08, 0.3), default(0.15), label("growth centre"), tooltip("Neighbourhood density where cells grow best")]
uniform float mu;
[expose, range(0.005, 0.05), default(0.017), label("growth width"), tooltip("How picky growth is: small = stable creatures, large = spreading blobs")]
uniform float sigma;
[expose, range(0.02, 0.3), default(0.1), label("step"), tooltip("Change per step")]
uniform float dt;
[expose, header("Soup"), range(0, 1), default(0.5), tooltip("How much of the world starts alive")]
uniform float density;
[expose, range(0, 100), default(0)]
uniform float seed;
[expose, toggle, default(1), label("reseed on hits"), tooltip("Every detected kick drops a patch of new soup")]
uniform float reseedOnHits;
[expose, header("Look"), color, default(0.01, 0.01, 0.04), label("background")]
uniform vec3 colBg;
[expose, color, default(0.1, 0.35, 0.9), label("colour")]
uniform vec3 colMid;
[expose, color, default(1.0, 0.85, 0.35), label("core")]
uniform vec3 colHi;
[expose, range(0, 2), default(1)]
uniform float glow;

float cell(ivec2 p, ivec2 size) { return texelFetch(uPrev, ((p % size) + size) % size, 0).r; }
// random patches of random cells
float soup(vec2 fragCoord, float s) {
  vec2 g = floor(fragCoord / 40.0);
  float on = step(1.0 - density, hash21(g + s));
  return on * hash21(floor(fragCoord / 2.0) + s * 3.1);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  if (iFrame == 0) { fragColor = vec4(soup(fragCoord, seed), 0.0, 0.0, 1.0); return; }
  ivec2 size = ivec2(iResolution.xy);
  ivec2 p = ivec2(fragCoord);
  int R = int(radius);
  float sum = 0.0, wsum = 0.0;
  for (int y = -R; y <= R; y++)
    for (int x = -R; x <= R; x++) {
      float r = length(vec2(x, y)) / radius;
      if (r >= 1.0 || r <= 0.0) continue;
      float k = exp(4.0 - 1.0 / (r * (1.0 - r))); // a soft ring
      sum += k * cell(p + ivec2(x, y), size);
      wsum += k;
    }
  float u = sum / wsum;
  float g = 2.0 * exp(-((u - mu) * (u - mu)) / (2.0 * sigma * sigma)) - 1.0;
  float a = clamp(cell(p, size) + dt * g, 0.0, 1.0);
  if (reseedOnHits > 0.5 && uHit > 0.97) {
    float h = floor(iTime * 8.0);
    vec2 c = hash22(vec2(h, seed + 5.0));
    vec2 d = (uv - c) * vec2(iResolution.x / iResolution.y, 1.0);
    if (length(d) < 0.12) a = max(a, hash21(floor(fragCoord / 2.0) + h));
  }
  fragColor = vec4(a, 0.0, 0.0, 1.0);
}

void mainDisplay(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float a = texture(uPrev, uv).r;
  // soft glow from a wider look (a few taps)
  vec2 px = 3.0 / vec2(textureSize(uPrev, 0));
  float halo = 0.0;
  for (int i = 0; i < 8; i++) {
    float an = float(i) * 0.785398;
    halo += texture(uPrev, uv + vec2(cos(an), sin(an)) * px).r;
  }
  halo /= 8.0;
  vec3 col = mix(colBg, colMid, smoothstep(0.05, 0.5, a));
  col = mix(col, colHi, smoothstep(0.5, 0.95, a));
  col += colMid * halo * glow * 0.6;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'fluid',
    label: 'Fluid (ink in water)',
    category: 'Simulation',
    code: `// Ink in water: jets stir a fluid that swirls, mixes and fades. Bass drives the jets, kicks add bursts.
// A one-pass solver (velocity, pressure and ink in one texture), stepped 120 times a second.
#pragma simulate rate(120) scale(0.5)
${H}
[expose, header("Jets"), range(0, 4), default(3), label("jets")]
uniform float jets;
[expose, range(0, 4), default(0.6), tooltip("Force of the jets")]
uniform float force;
[expose, range(0.005, 0.15), default(0.04), label("jet size")]
uniform float jetSize;
[expose, range(0, 2), default(0.4), label("orbit speed"), tooltip("How fast the jets move around")]
uniform float orbitSpeed;
[expose, header("Fluid"), range(0, 0.05), default(0.004), label("fade"), tooltip("How fast the ink fades")]
uniform float fade;
[expose, range(0, 0.05), default(0.002), label("drag"), tooltip("Slows the water down (0 = keeps swirling)")]
uniform float drag;
[expose, range(0, 1), default(0.15), tooltip("Extra curl in the eddies")]
uniform float swirl;
[expose, header("Music"), range(0, 4), default(1.5), label("bass force")]
uniform float bassForce;
[expose, range(0, 6), default(2), label("kick burst")]
uniform float kickBurst;
[expose, header("Look"), color, default(0.01, 0.01, 0.03), label("background")]
uniform vec3 colBg;
[expose, range(0, 1), default(0.0), label("hue")]
uniform float hue;
[expose, range(0, 1), default(0.6), tooltip("How much the ink colour shifts where the water flows fast")]
uniform float flowColour;
[expose, range(0.2, 3), default(1.2)]
uniform float brightness;

vec4 S(ivec2 p) { return texelFetch(uPrev, clamp(p, ivec2(0), ivec2(iResolution.xy) - 1), 0); }
float curlAt(ivec2 p) { return 0.5 * (S(p + ivec2(1, 0)).y - S(p - ivec2(1, 0)).y - S(p + ivec2(0, 1)).x + S(p - ivec2(0, 1)).x); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  if (iFrame == 0) { fragColor = vec4(0.0); return; }
  vec2 res = iResolution.xy;
  ivec2 p = ivec2(fragCoord);
  vec4 c = S(p);
  // carry everything along the flow (semi-Lagrangian)
  vec4 a = texture(uPrev, (fragCoord - c.xy) / res);
  vec4 l = S(p - ivec2(1, 0)), r = S(p + ivec2(1, 0)), b = S(p - ivec2(0, 1)), t = S(p + ivec2(0, 1));
  float div = 0.5 * (r.x - l.x + t.y - b.y);
  float pressure = 0.25 * (l.z + r.z + b.z + t.z - div);
  vec2 v = a.xy - 0.5 * vec2(r.z - l.z, t.z - b.z);
  // vorticity confinement: push along the curl's gradient to keep eddies alive
  float cl = curlAt(p);
  vec2 cg = vec2(abs(curlAt(p + ivec2(1, 0))) - abs(curlAt(p - ivec2(1, 0))), abs(curlAt(p + ivec2(0, 1))) - abs(curlAt(p - ivec2(0, 1))));
  if (dot(cg, cg) > 1e-10) v += swirl * 0.5 * normalize(cg).yx * vec2(1.0, -1.0) * cl;
  // a little viscosity: smooths the grid-scale ripples a one-pass solver leaves
  v = mix(v, 0.25 * (l.xy + r.xy + b.xy + t.xy), 0.15);
  v *= 1.0 - drag;
  float ink = a.w * (1.0 - fade);
  // jets circling the screen
  vec2 q = fragCoord / res.y;
  float aspect = res.x / res.y;
  float strength = force * (1.0 + bassForce * uFFT.x);
  for (int i = 0; i < 4; i++) {
    if (float(i) >= jets) break;
    float fi = float(i);
    float an = iTime * orbitSpeed * (0.6 + 0.25 * fi) + fi * 2.1;
    vec2 jp = vec2(aspect * 0.5, 0.5) + vec2(cos(an) * aspect * 0.32, sin(an * 1.3) * 0.32);
    vec2 jd = normalize(vec2(-sin(an * 0.7 + fi), cos(an * 0.9 + fi * 1.7)));
    float fall = exp(-dot(q - jp, q - jp) / (jetSize * jetSize));
    v += jd * strength * fall;
    ink += fall * 0.06 * (0.5 + strength);
  }
  // a burst on each kick
  if (uHit > 0.9) {
    vec2 bp = vec2(aspect, 1.0) * (0.2 + 0.6 * hash22(vec2(floor(iTime * 8.0), 7.0)));
    vec2 d = q - bp;
    float fall = exp(-dot(d, d) / (jetSize * jetSize * 4.0));
    v += normalize(d + 1e-5) * kickBurst * fall * uHit;
    ink += fall * 0.2 * uHit;
  }
  // walls
  if (p.x == 0 || p.y == 0 || p.x == int(res.x) - 1 || p.y == int(res.y) - 1) v = vec2(0.0);
  v = clamp(v, vec2(-4.0), vec2(4.0));
  fragColor = vec4(v, pressure, clamp(ink, 0.0, 4.0));
}

vec3 hsv(float h, float s, float v) { return v * mix(vec3(1.0), clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0), s); }
void mainDisplay(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 s = texture(uPrev, uv);
  float ink = 1.0 - exp(-s.w * brightness);
  float speedHue = 1.0 - exp(-length(s.xy) * 0.6);
  vec3 inkCol = hsv(hue + flowColour * speedHue, 0.75, 1.0);
  vec3 col = mix(colBg, inkCol, ink);
  col += inkCol * pow(ink, 3.0) * 0.4;
  fragColor = vec4(col, 1.0);
}
`,
  },
];
