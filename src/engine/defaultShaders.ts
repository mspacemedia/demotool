// The two starter shaders (also offered as presets). Every [expose] value is a slider that can be keyframed / modulated.

export const TUNNEL_SHADER = `// Raymarched block tunnel. Every [expose] value below is animatable.
#include "common"
#include "sdf"

[expose, header("Motion"), range(0, 8), default(2), tooltip("Forward speed")]
uniform float speed;
[expose, range(-2, 2), default(0.4), tooltip("Twist along the tunnel")]
uniform float twist;
[expose, range(-2, 2), default(0.1), tooltip("Camera roll speed")]
uniform float rollSpeed;
[expose, range(0, 1), default(0.15), tooltip("Camera wanders inside the tube")]
uniform float sway;
[expose, range(30, 140), default(75), label("field of view")]
uniform float fov;

[expose, header("Tunnel"), range(0.5, 5), default(2)]
uniform float radius;
[expose, range(0, 1.5), default(0.3), tooltip("Radius ripple along the tunnel")]
uniform float wobble;
[expose, range(0, 2), default(0.5)]
uniform float wobbleFreq;
[expose, toggle, default(1), tooltip("Show the tube wall")]
uniform float wall;

[expose, header("Blocks"), range(1, 24), default(8), step(1), tooltip("Blocks around each ring")]
uniform float segments;
[expose, range(0.3, 6), default(2), tooltip("Distance between rings")]
uniform float spacing;
[expose, range(0.02, 1.5), default(0.15, 0.15, 0.6), label("block size")]
uniform vec3 blockSize;
[expose, options("Box", "Rounded box", "Sphere", "Cross", "Torus")]
uniform int shape;
[expose, range(0, 0.3), default(0.04)]
uniform float rounding;
[expose, range(-4, 4), default(0), tooltip("Blocks rotate around their own axis")]
uniform float spin;
[expose, range(-0.5, 1.5), default(0), tooltip("Move blocks in from the wall")]
uniform float inset;

[expose, header("Render"), options("Solid", "Wireframe", "Glow only")]
uniform int style;
[expose, range(0.002, 0.1), default(0.012), label("wire thickness")]
uniform float wireThickness;
[expose, range(0, 4), default(1)]
uniform float glow;
[expose, range(0, 0.3), default(0.05)]
uniform float fog;

[expose, header("Colour"), color, default(0.2, 0.6, 1.0)]
uniform vec3 tint;
[expose, color, default(0.85, 0.85, 1.0), label("block colour")]
uniform vec3 blockColor;
[expose, color, default(0.01, 0.01, 0.03)]
uniform vec3 background;
[expose, range(0, 1), default(0.5), label("palette mix")]
uniform float paletteMix;

[expose, header("Audio"), range(0, 2), default(0.5), tooltip("Bass makes the blocks swell")]
uniform float bassPump;
[expose, range(0, 2), default(0.3), tooltip("Flash on every beat")]
uniform float beatFlash;

float sdRoundBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
float sdBoxFrame(vec3 p, vec3 b, float e) {
  p = abs(p) - b;
  vec3 q = abs(p + e) - e;
  return min(min(
    length(max(vec3(p.x, q.y, q.z), 0.0)) + min(max(p.x, max(q.y, q.z)), 0.0),
    length(max(vec3(q.x, p.y, q.z), 0.0)) + min(max(q.x, max(p.y, q.z)), 0.0)),
    length(max(vec3(q.x, q.y, p.z), 0.0)) + min(max(q.x, max(q.y, p.z)), 0.0));
}

float block(vec3 q, vec3 b) {
  if (style == 1) return sdBoxFrame(q, b, wireThickness);
  if (shape == 1) return sdRoundBox(q, b, min(rounding, min(b.x, min(b.y, b.z))));
  if (shape == 2) return length(q / b) * min(b.x, min(b.y, b.z)) - min(b.x, min(b.y, b.z));
  if (shape == 3) return min(sdBox(q, vec3(b.x, b.y * 0.3, b.z * 0.3)), min(sdBox(q, vec3(b.x * 0.3, b.y, b.z * 0.3)), sdBox(q, vec3(b.x * 0.3, b.y * 0.3, b.z))));
  if (shape == 4) return sdTorus(q.xzy, vec2(max(b.x, b.y), min(b.x, b.y) * 0.4));
  return sdBox(q, b);
}

float tubeRadius(float z) { return radius * (1.0 + wobble * 0.3 * sin(z * wobbleFreq)); }

// x = distance, y = material (0 wall, 1 block)
vec2 map(vec3 p) {
  p.xy *= rot(p.z * twist * 0.2);
  float R = tubeRadius(p.z);
  float dWall = wall > 0.5 ? R - length(p.xy) : 1e5;
  vec3 b = blockSize * (1.0 + bassPump * uFFT.x * 0.6);
  vec3 q = p;
  pModPolar(q.xy, max(1.0, floor(segments)));
  q.z = mod(q.z, spacing) - spacing * 0.5;
  q.x -= R - b.x - inset;
  q.yz *= rot(uTime * spin);
  float dBlock = block(q, b);
  return dBlock < dWall ? vec2(dBlock, 1.0) : vec2(dWall, 0.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec3 ro = vec3(sway * radius * 0.5 * vec2(sin(uTime * 0.5), cos(uTime * 0.37)), uTime * speed);
  vec3 rd = normalize(vec3(uv, 1.0 / tan(radians(fov) * 0.5)));
  rd.xy *= rot(uTime * rollSpeed);
  float t = 0.0, acc = 0.0;
  vec2 h = vec2(1.0, 0.0);
  bool hit = false;
  for (int i = 0; i < 120; i++) {
    h = map(ro + rd * t);
    acc += exp(-abs(h.x) * 8.0) * (h.y > 0.5 ? 0.02 : 0.008);
    if (style != 2 && h.x < 0.001) { hit = true; break; }
    if (t > 60.0) break;
    t += style == 2 ? max(abs(h.x) * 0.6, 0.015) : h.x * 0.8;
  }
  vec3 col = background;
  vec3 pal = palette(t * 0.05 + uBeat * 0.25, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.67));
  if (hit) {
    vec3 p = ro + rd * t;
    vec2 e = vec2(0.002, 0.0);
    vec3 n = normalize(vec3(map(p + e.xyy).x - map(p - e.xyy).x, map(p + e.yxy).x - map(p - e.yxy).x, map(p + e.yyx).x - map(p - e.yyx).x));
    float dif = max(dot(n, -rd), 0.0);
    float rim = pow(1.0 - dif, 3.0);
    vec3 base = h.y > 0.5 ? blockColor : tint * 0.25;
    base = mix(base, base * pal * 1.6, paletteMix * 0.6);
    col = base * (0.15 + 0.85 * dif) + rim * tint * 0.6;
  }
  col += tint * acc * glow * (style == 2 ? 3.0 : 1.0) * (1.0 + uFFT.x * 2.0);
  col += pal * exp(-t * 0.08) * 0.35 * paletteMix * glow;
  col = mix(background, col, exp(-t * fog));
  col += tint * pow(1.0 - fract(uBeat), 4.0) * beatFlash * 0.3;
  col *= 1.0 - 0.4 * dot(uv, uv);
  fragColor = vec4(pow(max(col, 0.0), vec3(0.4545)), 1.0);
}
`;

export const FEEDBACK_SHADER = `// Audio-reactive plasma + beat rings with feedback trails (uPrev = previous frame).
#include "common"
#include "noise"

[expose, header("Plasma"), range(0.5, 10), default(3)]
uniform float zoom;
[expose, range(0, 3), default(0.35), tooltip("How fast the noise flows")]
uniform float flow;
[expose, range(0, 1), default(0.45)]
uniform float threshold;
[expose, range(0.01, 1), default(0.3)]
uniform float softness;
[expose, range(0, 4), default(1), label("plasma brightness")]
uniform float plasmaBright;

[expose, header("Rings"), range(0, 6), default(1), step(1)]
uniform float rings;
[expose, range(0.05, 1), default(0.25), label("ring size")]
uniform float ringSize;
[expose, range(0.002, 0.1), default(0.02), label("ring width")]
uniform float ringWidth;
[expose, range(0, 4), default(1), tooltip("Ring expansions per beat")]
uniform float ringRate;
[expose, color, default(1.0, 0.4, 0.8), label("ring colour")]
uniform vec3 ringColor;

[expose, header("Feedback"), range(0, 0.99), default(0.92)]
uniform float trails;
[expose, range(0.9, 1.1), default(1.015), tooltip("Above 1 the trails flow outward")]
uniform float fbZoom;
[expose, range(-10, 10), default(0.6), tooltip("Degrees per frame")]
uniform float fbRotate;
[expose, range(-0.02, 0.02), default(0, 0)]
uniform vec2 fbDrift;

[expose, header("Palette"), color, default(0.5, 0.5, 0.5)]
uniform vec3 palA;
[expose, color, default(0.5, 0.5, 0.5)]
uniform vec3 palB;
[expose, color, default(1.0, 1.0, 0.5)]
uniform vec3 palC;
[expose, color, default(0.8, 0.9, 0.3)]
uniform vec3 palD;
[expose, range(0, 1), default(0.1)]
uniform float cycle;

[expose, header("Audio"), range(0, 4), default(1), tooltip("Audio reactivity")]
uniform float pulse;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * uResolution) / uResolution.y;
  vec2 st = fragCoord / uResolution;
  vec2 fb = (st - 0.5 - fbDrift) * rot(radians(fbRotate)) / fbZoom + 0.5;
  vec3 prev = texture(uPrev, fb).rgb;

  float n = fbm(uv * zoom + vec2(uTime * flow, -uTime * flow * 0.7));
  vec3 col = palette(n + uTime * cycle, palA, palB, palC, palD);
  col *= smoothstep(threshold, threshold + softness, n) * (0.6 + uFFT.y * pulse) * plasmaBright;

  float r = length(uv);
  for (float i = 0.0; i < 6.0; i++) {
    if (i >= rings) break;
    float rr = ringSize * (1.0 + 0.8 * fract(uBeat * ringRate + i / max(rings, 1.0)));
    float ring = smoothstep(ringWidth, 0.0, abs(r - rr));
    col += ring * ringColor * (0.5 + uFFT.x * pulse);
  }
  fragColor = vec4(max(col, prev * trails), 1.0);
}
`;
