// Fourth batch of effects (Phase 2): painterly, heat haze, anamorphic flare, film emulation, riso print,
// morphology and chroma key. All stateless shader nodes with the input on iChannel0, so they seek and export
// exactly like any other shader. Effects that read textureLod(iChannel0, …) get a mipmapped copy of the input.
import type { FxDef } from './fx';
import { RISO_SCREEN_ANGLES } from './fx2';

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

const LUM = `float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

export const POST_FX: FxDef[] = [
  {
    key: 'kuwahara',
    label: 'Painterly (Kuwahara)',
    code: `${head}// Each pixel takes the average of the calmest of 8 sectors around it, so flat areas
// turn into brush strokes and edges stay sharp. Anisotropic: strokes stretch along edges.
[expose, header("Painterly"), range(1, 24), default(6), tooltip("Brush size in pixels at 1080p")]
uniform float radius;
[expose, range(1, 16), default(8), tooltip("How strongly each pixel picks the calmest sector: higher = crisper strokes")]
uniform float sharpness;
[expose, range(0, 1), default(0.7), tooltip("Stretch strokes along edges and flowing lines")]
uniform float anisotropy;
[expose, range(0, 12), default(0), label("bass size"), tooltip("Extra brush size on the bass")]
uniform float bassSize;
[expose, range(0, 1), default(1), tooltip("Mix with the original")]
uniform float amount;
${LUM}
const int N = 4; // taps from -N to N on each axis (a disc of 49)
const vec2 DIRS[8] = vec2[8](vec2(1, 0), vec2(0.7071, 0.7071), vec2(0, 1), vec2(-0.7071, 0.7071), vec2(-1, 0), vec2(-0.7071, -0.7071), vec2(0, -1), vec2(0.7071, -0.7071));

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 px = 1.0 / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float r = max(1.0, (radius + bassSize * uFFT.x) * iResolution.y / 1080.0);

  // local orientation: structure tensor from a smoothed 3x3 brightness grid
  float h = max(1.0, r * 0.5);
  float glod = max(0.0, log2(h));
  float L[9];
  for (int j = 0; j < 3; j++)
    for (int i = 0; i < 3; i++) L[j * 3 + i] = lum(textureLod(iChannel0, uv + vec2(i - 1, j - 1) * h * px, glod).rgb);
  vec3 T = vec3(0.0); // (gx², gy², gx·gy)
  for (int j = 0; j < 2; j++)
    for (int i = 0; i < 2; i++) {
      float gx = (L[j * 3 + i + 1] - L[j * 3 + i] + L[(j + 1) * 3 + i + 1] - L[(j + 1) * 3 + i]) * 0.5;
      float gy = (L[(j + 1) * 3 + i] - L[j * 3 + i] + L[(j + 1) * 3 + i + 1] - L[j * 3 + i + 1]) * 0.5;
      T += vec3(gx * gx, gy * gy, gx * gy);
    }
  float disc = sqrt(max(0.0, (T.x - T.y) * (T.x - T.y) + 4.0 * T.z * T.z));
  float l1 = 0.5 * (T.x + T.y + disc), l2 = 0.5 * (T.x + T.y - disc);
  vec2 t = vec2(l1 - T.x, -T.z); // along the edge
  t = dot(t, t) > 1e-12 ? normalize(t) : vec2(1.0, 0.0);
  float A = (l1 + l2) > 1e-8 ? (l1 - l2) / (l1 + l2) : 0.0;
  A *= anisotropy;
  float ea = r * clamp(1.0 + A, 0.1, 2.0); // along the edge
  float eb = r * clamp(1.0 / (1.0 + A), 0.1, 2.0); // across
  mat2 frame = mat2(t, vec2(-t.y, t.x));
  float lod = max(0.0, log2(sqrt(ea * eb) / float(N)) - 0.5);

  vec3 m[8], s[8];
  float w[8];
  for (int k = 0; k < 8; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); w[k] = 0.0; }
  for (int j = -N; j <= N; j++)
    for (int i = -N; i <= N; i++) {
      vec2 v = vec2(i, j) / float(N);
      float rr = dot(v, v);
      if (rr > 1.0) continue;
      vec3 c = textureLod(iChannel0, uv + frame * (v * vec2(ea, eb)) * px, lod).rgb;
      float g = exp(-rr * 2.0);
      vec2 vn = rr > 1e-6 ? v * inversesqrt(rr) : vec2(0.0);
      for (int k = 0; k < 8; k++) {
        float d = rr > 1e-6 ? max(0.0, dot(vn, DIRS[k])) : 0.35;
        d *= d;
        float wk = d * d * g;
        m[k] += c * wk;
        s[k] += c * c * wk;
        w[k] += wk;
      }
    }
  vec3 outc = vec3(0.0);
  float wsum = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 mean = m[k] / w[k];
    vec3 var = abs(s[k] / w[k] - mean * mean);
    float a = 1.0 / (1.0 + pow(min(255.0 * dot(var, vec3(1.0)), 50.0), 0.5 * sharpness));
    outc += mean * a;
    wsum += a;
  }
  outc /= max(wsum, 1e-20);
  fragColor = vec4(mix(src.rgb, outc, amount), src.a);
}
`,
  },
  {
    key: 'heathaze',
    label: 'Heat haze',
    code: `${head}// Rising, shimmering refraction, everywhere, from the bottom up, or above bright (hot) areas.
[expose, header("Haze"), options("Everywhere", "Rising from the bottom", "Above bright areas"), label("area")]
uniform int area;
[expose, range(0, 40), default(6), tooltip("Distortion in pixels at 1080p")]
uniform float strength;
[expose, range(1, 40), default(10), tooltip("Size of the ripples (ripples per screen height)")]
uniform float scale;
[expose, range(0, 3), default(0.6), tooltip("How fast the heat rises")]
uniform float rise;
[expose, range(0, 3), default(1), label("churn"), tooltip("How fast the ripples change shape")]
uniform float churn;
[expose, range(-180, 180), default(90), unit("°"), label("direction"), tooltip("Which way the heat moves (90 = up)")]
uniform float direction;
[expose, range(0, 1), default(0.45), tooltip("Rising: how high the haze reaches. Bright areas: the brightness that counts as hot")]
uniform float reach;
[expose, range(0.01, 1), default(0.3)]
uniform float softness;
[expose, range(0, 1), default(0.3), tooltip("Colour fringes in the distortion")]
uniform float shimmer;
[expose, range(0, 1), default(0), label("haze blur"), tooltip("Soften the hazy areas")]
uniform float hazeBlur;
[expose, header("Music"), range(0, 40), default(0), label("bass strength")]
uniform float bassStrength;
[expose, toggle, default(0), label("show area"), tooltip("Tint the area the haze affects")]
uniform float showArea;
${LUM}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = fragCoord / iResolution.y;
  float a = radians(direction);
  vec2 d = vec2(cos(a), sin(a));
  vec2 perp = vec2(-d.y, d.x);
  // ripples stretched across the direction of travel, moving with the heat
  vec2 q = vec2(dot(p, perp), dot(p, d)) * scale * vec2(1.0, 0.6) - vec2(0.0, iTime * rise * scale * 0.25);
  float z = iTime * churn;
  float n1 = vnoise3(vec3(q, z)) + 0.5 * vnoise3(vec3(q * 2.1 + 7.3, z * 1.7));
  float n2 = vnoise3(vec3(q + 19.1, z)) + 0.5 * vnoise3(vec3(q * 2.1 + 3.7, z * 1.7));
  vec2 off = (perp * (n1 / 1.5 - 0.5) * 2.0 + d * (n2 / 1.5 - 0.5)) ;

  float mask = 1.0;
  if (area == 1) {
    float h = dot(uv - 0.5, d) + 0.5;
    mask = 1.0 - smoothstep(reach, reach + softness, h);
  } else if (area == 2) {
    // heat rises from what is upstream (below, for direction 90)
    float hot = 0.0;
    for (int i = 0; i < 4; i++) {
      float dist = 0.02 + float(i) * float(i) * 0.03;
      hot = max(hot, lum(textureLod(iChannel0, uv - d * dist * vec2(iResolution.y / iResolution.x, 1.0), 4.5).rgb) * (1.0 - float(i) * 0.15));
    }
    mask = smoothstep(reach, reach + softness, hot);
  }
  vec2 o = off * (strength + bassStrength * uFFT.x) * mask * (iResolution.y / 1080.0) / iResolution.xy;
  float lod = hazeBlur * mask * 3.0;
  vec4 c = textureLod(iChannel0, uv + o, lod);
  c.r = textureLod(iChannel0, uv + o * (1.0 + shimmer * 0.6), lod).r;
  c.b = textureLod(iChannel0, uv + o * (1.0 - shimmer * 0.6), lod).b;
  if (showArea > 0.5) c.rgb = mix(c.rgb, vec3(1.0, 0.3, 0.1), mask * 0.4);
  fragColor = c;
}
`,
  },
  {
    key: 'anamorphic',
    label: 'Anamorphic flare',
    code: `${head}// Long horizontal streaks from bright lights, like a widescreen lens, with optional ghosts.
[expose, header("Streaks"), range(0, 1.5), default(0.7), tooltip("Brightness where streaks start")]
uniform float threshold;
[expose, range(0, 4), default(1.2)]
uniform float intensity;
[expose, range(0.02, 1.5), default(0.6), label("length"), tooltip("Streak length as a fraction of the screen width")]
uniform float streakLength;
[expose, range(0, 4), default(1), tooltip("Thickness of the streaks")]
uniform float thickness;
[expose, color, default(0.35, 0.55, 1.0)]
uniform vec3 tint;
[expose, range(0, 1), default(0.3), label("keep colour"), tooltip("0 = streaks in the tint colour, 1 = streaks take the light's colour")]
uniform float keepColour;
[expose, range(-45, 45), default(0), unit("°")]
uniform float angle;
[expose, header("Ghosts"), range(0, 2), default(0.25), tooltip("Lens reflections mirrored through the centre")]
uniform float ghosts;
[expose, color, default(1.0, 0.6, 0.3), label("ghost tint")]
uniform vec3 ghostTint;
[expose, header("Music"), range(0, 4), default(0), label("bass boost")]
uniform float bassBoost;
${LUM}
vec3 bright(vec2 uv, float lod) {
  vec3 c = textureLod(iChannel0, uv, lod).rgb;
  float l = lum(c);
  return c * max(0.0, l - threshold) / max(l, 1e-4);
}
const int TAPS = 48;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float a = radians(angle);
  vec2 dir = vec2(cos(a), sin(a)) / iResolution.xy;
  float halfLen = streakLength * iResolution.x * 0.5;
  float spacing = halfLen / float(TAPS);
  float lod = max(log2(max(spacing, 1.0)), thickness);
  vec3 acc = bright(uv, thickness);
  for (int i = 0; i < TAPS; i++) {
    float x = (float(i) + 0.5) / float(TAPS);
    float w = exp(-x * 5.0);
    vec2 o = dir * x * halfLen;
    acc += (bright(uv + o, lod) + bright(uv - o, lod)) * w;
  }
  acc *= 5.0 / float(TAPS); // ≈ 1 / integral of the falloff, both sides
  vec3 mono = vec3(lum(acc)) * tint * 1.6;
  vec3 streak = mix(mono, acc * mix(vec3(1.0), tint, 0.5), keepColour);
  vec3 gh = vec3(0.0);
  if (ghosts > 0.0) {
    for (int k = 0; k < 4; k++) {
      float sc = k == 0 ? -0.55 : k == 1 ? -1.25 : k == 2 ? 0.45 : -2.1;
      vec2 g = 0.5 + (uv - 0.5) * sc;
      float edge = smoothstep(0.75, 0.3, length(g - 0.5));
      gh += bright(g, 4.5 + float(k) * 0.4) * edge * (k == 3 ? 0.5 : 1.0);
    }
    gh *= ghosts * ghostTint;
  }
  float boost = intensity * (1.0 + bassBoost * uFFT.x);
  fragColor = vec4(src.rgb + (streak + gh) * boost, src.a);
}
`,
  },
  {
    key: 'film',
    label: 'Film emulation',
    code: `${head}// Stock colour curves, halation (red glow around highlights), gate weave, flicker, grain, dust.
[expose, header("Film stock"), options("Neutral", "Warm negative", "Cool slide (punchy)", "Bleach bypass", "Cross-processed", "Black & white"), label("stock")]
uniform int stock;
[expose, range(0, 1), default(1), label("stock strength")]
uniform float stockAmount;
[expose, range(-2, 2), default(0), unit(" EV")]
uniform float exposure;
[expose, range(0, 2), default(1)]
uniform float contrast;
[expose, range(0, 2), default(1)]
uniform float saturation;
[expose, header("Halation"), range(0, 2), default(0.4), label("halation"), tooltip("Red glow bleeding around bright highlights")]
uniform float halation;
[expose, range(0, 1), default(0.65), label("halation threshold")]
uniform float halThreshold;
[expose, range(1, 7), default(4.5), label("halation size")]
uniform float halSize;
[expose, color, default(1.0, 0.28, 0.08), label("halation colour")]
uniform vec3 halColour;
[expose, header("Projector"), range(0, 6), default(1), label("gate weave"), tooltip("Frame wobble in pixels at 1080p")]
uniform float weave;
[expose, range(0, 0.3), default(0.04), tooltip("Brightness flicker between frames")]
uniform float flicker;
[expose, range(1, 60), default(24), label("film fps"), tooltip("Grain, weave, flicker and dust change this many times a second")]
uniform float fps;
[expose, range(0, 1), default(0.3), tooltip("Darken the corners")]
uniform float vignette;
[expose, header("Grain"), range(0, 1), default(0.35), label("grain")]
uniform float grainAmount;
[expose, range(0.5, 4), default(1.4), label("grain size")]
uniform float grainSize;
[expose, range(0, 1), default(0.3), label("colour grain"), tooltip("0 = mono grain, 1 = separate grain per colour layer")]
uniform float grainColour;
[expose, range(0, 1), default(0), label("dust & scratches")]
uniform float dust;
${LUM}
float sCurve(float x, float c) {
  x = clamp(x, 0.0, 1.0);
  return x < 0.5 ? 0.5 * pow(2.0 * x, c) : 1.0 - 0.5 * pow(2.0 - 2.0 * x, c);
}
vec3 curve3(vec3 x, vec3 c) { return vec3(sCurve(x.r, c.r), sCurve(x.g, c.g), sCurve(x.b, c.b)); }
vec3 applyStock(vec3 c) {
  vec3 lift = vec3(0.0), gain = vec3(1.0), k = vec3(1.0);
  float sat = 1.0;
  if (stock == 1) { lift = vec3(0.035, 0.025, 0.01); gain = vec3(1.04, 0.99, 0.88); k = vec3(0.95, 1.0, 1.05); sat = 0.88; }
  else if (stock == 2) { lift = vec3(0.0, 0.005, 0.025); gain = vec3(0.97, 1.0, 1.06); k = vec3(1.45); sat = 1.3; }
  else if (stock == 3) { k = vec3(1.55); sat = 0.35; gain = vec3(1.02); }
  else if (stock == 4) { lift = vec3(0.0, 0.03, 0.12); gain = vec3(1.06, 1.08, 0.78); k = vec3(1.35, 1.3, 0.95); sat = 1.25; }
  else if (stock == 5) { float l = dot(c, vec3(0.35, 0.55, 0.10)); c = vec3(l); k = vec3(1.3); sat = 0.0; }
  c = lift + (gain - lift) * curve3(c, k);
  return mix(vec3(lum(c)), c, sat);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float scale = iResolution.y / 1080.0;
  float fr = floor(iTime * fps);
  vec2 wv = ((hash22(vec2(fr, 1.7)) - 0.5) * 0.6 + 0.4 * vec2(sin(iTime * 1.3), sin(iTime * 0.9 + 1.0))) * weave * scale * 2.0 / iResolution.xy;
  vec4 src = texture(iChannel0, uv + wv);
  vec3 c = src.rgb;
  // halation: highlights bleed a red-orange glow into the emulsion
  vec3 hb = textureLod(iChannel0, uv + wv, halSize).rgb + textureLod(iChannel0, uv + wv, halSize + 1.0).rgb;
  c += halColour * max(0.0, lum(hb) * 0.5 - halThreshold) * halation * 2.0;
  c *= exp2(exposure) * (1.0 + flicker * (hash11(fr * 1.37 + 0.5) - 0.5) * 2.0);
  c = mix(c, applyStock(c), stockAmount);
  c = mix(vec3(0.5), c, contrast);
  c = mix(vec3(lum(c)), c, saturation);
  // grain, strongest in the midtones
  vec2 gp = fragCoord / (grainSize * scale) + hash22(vec2(fr, 9.1)) * 400.0;
  float gm = vnoise(gp) - 0.5;
  vec3 g = vec3(gm) + grainColour * (vec3(vnoise(gp + 31.7), vnoise(gp + 71.3), vnoise(gp + 113.9)) - 0.5 - gm);
  float l = clamp(lum(c), 0.0, 1.0);
  c += g * grainAmount * (0.12 + 0.6 * l * (1.0 - l));
  // dust specks and a scratch now and then
  if (dust > 0.0) {
    vec2 cell = floor(fragCoord / (6.0 * scale));
    float hsh = hash21(cell + fr * 17.31);
    if (hsh > 1.0 - dust * 0.004) c = mix(c, vec3(hash11(hsh * 91.0) > 0.5 ? 0.9 : 0.05), 0.8);
    float sx = hash11(fr * 0.71 + 3.0);
    if (hash11(fr * 1.91) < dust * 0.4) c *= 1.0 - 0.5 * smoothstep(1.5 * scale, 0.0, abs(fragCoord.x - sx * iResolution.x));
  }
  vec2 v = uv - 0.5;
  c *= 1.0 - vignette * smoothstep(0.2, 0.75, length(v * vec2(iResolution.x / iResolution.y, 1.0)));
  fragColor = vec4(max(c, 0.0), src.a);
}
`,
  },
  {
    key: 'riso',
    label: 'Riso print',
    code: `${head}// The picture separated into two or three spot inks, screened as dots or grain, slightly out
// of register, on textured paper.
[expose, header("Inks"), options("Two inks", "Three inks"), label("inks")]
uniform int inkCount;
[expose, color, default(1.0, 0.28, 0.55), label("ink 1")]
uniform vec3 ink1;
[expose, color, default(0.0, 0.45, 0.72), label("ink 2")]
uniform vec3 ink2;
[expose, color, default(1.0, 0.88, 0.0), label("ink 3")]
uniform vec3 ink3;
[expose, range(0, 2), default(1), label("ink 1 amount")]
uniform float amount1;
[expose, range(0, 2), default(1), label("ink 2 amount")]
uniform float amount2;
[expose, range(0, 2), default(1), label("ink 3 amount")]
uniform float amount3;
[expose, range(0, 2), default(1.15)]
uniform float contrast;
[expose, header("Screen"), options("Dots", "Grain", "Solid"), label("screen")]
uniform int screen;
[expose, range(2, 40), default(6), label("dot size"), tooltip("Pixels at 1080p")]
uniform float dotSize;
${RISO_SCREEN_ANGLES}
[expose, range(0, 1), default(0.35), tooltip("Patchy, uneven ink")]
uniform float unevenness;
[expose, header("Registration"), range(0, 20), default(4), label("offset"), tooltip("How far the ink layers sit out of line (pixels at 1080p)")]
uniform float misreg;
[expose, range(0, 1), default(0), tooltip("The layers shift every frame, like flipping through prints")]
uniform float jitter;
[expose, range(1, 30), default(8), label("jitter fps")]
uniform float jitterFps;
[expose, range(0, 100), default(0)]
uniform float seed;
[expose, header("Paper"), color, default(0.96, 0.94, 0.88), label("paper")]
uniform vec3 paper;
[expose, range(0, 1), default(0.5), label("paper texture")]
uniform float paperTexture;
${LUM}
// how much of each ink (0..1) reproduces colour c, as subtractive layers on white
vec3 separate(vec3 c) {
  c = clamp(mix(vec3(0.5), c, contrast), 0.0, 1.0);
  vec3 D = 1.0 - c;
  vec3 A1 = 1.0 - ink1, A2 = 1.0 - ink2, A3 = 1.0 - ink3;
  if (inkCount == 1) {
    mat3 M = mat3(A1, A2, A3);
    if (abs(determinant(M)) > 1e-3) return clamp(inverse(M) * D, 0.0, 1.0);
  }
  // two inks: least squares
  float a = dot(A1, A1), b = dot(A1, A2), d = dot(A2, A2);
  float det = a * d - b * b;
  vec2 r = vec2(dot(A1, D), dot(A2, D));
  vec2 k = abs(det) > 1e-5 ? vec2(d * r.x - b * r.y, a * r.y - b * r.x) / det : vec2(lum(D) / max(lum(A1), 1e-3), 0.0);
  return vec3(clamp(k, 0.0, 1.0), 0.0);
}
float screenInk(float cov, vec2 fragCoord, float angleDeg, float k, float scale) {
  if (cov <= 0.0) return 0.0;
  if (screen == 2) return cov;
  float cell = dotSize * scale;
  if (screen == 1) {
    float g = hash21(floor(fragCoord / max(1.0, cell * 0.3)) + k * 17.3 + seed * 3.1);
    return step(g, cov);
  }
  vec2 q = rot(radians(angleDeg)) * fragCoord / cell;
  float dist = length(fract(q) - 0.5);
  float rad = sqrt(cov / PI);
  float aa = 0.7 / cell;
  return cov > 0.98 ? 1.0 : 1.0 - smoothstep(rad - aa, rad + aa, dist);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float scale = iResolution.y / 1080.0;
  float fr = floor(iTime * jitterFps);
  vec3 col = paper * (1.0 - paperTexture * (0.12 * (fbm(fragCoord / (3.0 * scale)) - 0.5) + 0.05 * (vnoise(fragCoord * vec2(0.02, 0.6) / scale) - 0.5)));
  float alpha = texture(iChannel0, uv).a;
  for (int i = 0; i < 3; i++) {
    if (i == 2 && inkCount == 0) break;
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 7.1 + seed, 3.3)) - 0.5;
    vec2 j = (hash22(vec2(fi * 5.3 + fr, seed + 1.0)) - 0.5) * jitter;
    vec2 o = (normalize(h + 1e-4) * (i == 0 ? 0.0 : 1.0) + j) * misreg * scale / iResolution.xy;
    vec3 dens = separate(texture(iChannel0, uv + o).rgb);
    float cov = (i == 0 ? dens.x * amount1 : i == 1 ? dens.y * amount2 : dens.z * amount3);
    cov *= 1.0 - unevenness * 0.7 * fbm((uv + fi * 1.7 + seed) * vec2(3.0, 5.0));
    cov = clamp(cov, 0.0, 1.0);
    float ink = screenInk(cov, fragCoord, i == 0 ? screenAngle1 : i == 1 ? screenAngle2 : screenAngle3, fi, scale);
    vec3 inkCol = i == 0 ? ink1 : i == 1 ? ink2 : ink3;
    col *= mix(vec3(1.0), inkCol, ink * 0.95);
  }
  fragColor = vec4(col, alpha);
}
`,
  },
  {
    key: 'morphology',
    label: 'Grow / shrink (morphology)',
    code: `${head}// Grow bright areas (dilate), grow dark ones (erode), or outline shapes. For "open" (remove small
// bright specks) chain an Erode then a Dilate; for "close" (fill small dark holes) a Dilate then an Erode.
[expose, header("Morphology"), options("Dilate (grow bright)", "Erode (grow dark)", "Outline (dilate minus erode)", "Inner edge (image minus erode)"), label("mode")]
uniform int mode;
[expose, range(0, 20), default(3), tooltip("Pixels at 1080p")]
uniform float radius;
[expose, options("Disc", "Square", "Diamond"), label("brush")]
uniform int brush;
[expose, options("Per channel", "By brightness (keeps colours)"), label("compare")]
uniform int compare;
[expose, range(0, 20), default(0), label("bass radius")]
uniform float bassRadius;
[expose, range(0, 1), default(1), tooltip("Mix with the original")]
uniform float amount;
${LUM}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 px = 1.0 / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float r = (radius + bassRadius * uFFT.x) * iResolution.y / 1080.0;
  float stepPx = max(1.0, r / 5.0);
  int n = int(min(5.0, ceil(r / stepPx)));
  vec4 mx = src, mn = src;
  float lmx = lum(src.rgb), lmn = lmx;
  for (int j = -5; j <= 5; j++)
    for (int i = -5; i <= 5; i++) {
      if (abs(i) > n || abs(j) > n) continue;
      vec2 o = vec2(i, j) * stepPx;
      float dd = brush == 0 ? length(o) : brush == 1 ? max(abs(o.x), abs(o.y)) : abs(o.x) + abs(o.y);
      if (dd > r + 0.5) continue;
      vec4 c = texture(iChannel0, uv + o * px);
      if (compare == 0) { mx = max(mx, c); mn = min(mn, c); }
      else {
        float l = lum(c.rgb);
        if (l > lmx) { lmx = l; mx = c; }
        if (l < lmn) { lmn = l; mn = c; }
      }
    }
  vec4 res = mode == 0 ? mx : mode == 1 ? mn : mode == 2 ? vec4((mx - mn).rgb, max(mx.a, src.a)) : vec4((src - mn).rgb, src.a);
  fragColor = mix(src, res, amount);
}
`,
  },
  {
    key: 'chromakey',
    label: 'Chroma key (green / blue screen)',
    code: `${head}// Removes a green or blue screen. Output with alpha (for Merge layers), over a background on
// iChannel1, or the matte itself to check the key.
[expose, header("Key"), color, default(0.1, 0.85, 0.2), label("key colour")]
uniform vec3 keyColour;
[expose, range(0, 0.6), default(0.12), tooltip("How far a colour can be from the key colour and still be removed")]
uniform float tolerance;
[expose, range(0.001, 0.5), default(0.1), tooltip("Width of the soft edge between removed and kept")]
uniform float softness;
[expose, range(0, 1), default(0.7), label("spill"), tooltip("Remove the green / blue cast on edges and hair")]
uniform float spill;
[expose, range(0, 4), default(0), label("edge shrink"), tooltip("Eat into the edge of what is kept (pixels at 1080p)")]
uniform float shrink;
[expose, header("Output"), options("Transparent (alpha)", "Over iChannel1 (background)", "Matte (white = kept)"), label("output")]
uniform int outMode;
vec3 toYCC(vec3 c) { float y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(y, (c.b - y) * 0.565, (c.r - y) * 0.713); }
vec3 fromYCC(vec3 v) {
  float r = v.x + v.z / 0.713, b = v.x + v.y / 0.565;
  return vec3(r, (v.x - 0.299 * r - 0.114 * b) / 0.587, b);
}
float keep(vec2 uv) {
  vec3 a = toYCC(texture(iChannel0, uv).rgb), k = toYCC(keyColour);
  return smoothstep(tolerance, tolerance + softness, length(a.yz - k.yz));
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float alpha = keep(uv);
  if (shrink > 0.0) {
    vec2 o = shrink * (iResolution.y / 1080.0) / iResolution.xy;
    alpha = min(alpha, min(min(keep(uv + vec2(o.x, 0.0)), keep(uv - vec2(o.x, 0.0))), min(keep(uv + vec2(0.0, o.y)), keep(uv - vec2(0.0, o.y)))));
  }
  alpha *= src.a;
  // despill: take the key's hue out of the colour, keeping brightness
  vec3 a = toYCC(src.rgb), k = toYCC(keyColour);
  vec2 kd = length(k.yz) > 1e-4 ? normalize(k.yz) : vec2(0.0);
  a.yz -= kd * max(0.0, dot(a.yz, kd)) * spill;
  vec3 col = clamp(fromYCC(a), 0.0, 1.0);
  if (outMode == 1) fragColor = vec4(mix(texture(iChannel1, uv).rgb, col, alpha), 1.0);
  else if (outMode == 2) fragColor = vec4(vec3(alpha), 1.0);
  else fragColor = vec4(col, alpha);
}
`,
  },
];

POST_FX.push({
  key: 'lut',
  label: 'LUT (colour lookup, .cube)',
  code: `${head}// Colour grade with a lookup table. Import a .cube file (or a PNG LUT: a 512x512 grid of 8x8 tiles, or a
// 256x16 / 1024x32 strip) in Assets, then pick it for iChannel1 in the Inspector. Adding this effect picks the
// newest LUT in the project for you.
[expose, header("LUT"), range(0, 1), default(1), tooltip("Mix with the original colours")]
uniform float amount;
[expose, range(-2, 2), default(0), unit(" EV"), tooltip("Exposure before the lookup")]
uniform float exposure;
[expose, range(0.2, 3), default(1), label("input gamma"), tooltip("Gamma before the lookup, undone after. For LUTs made for linear (2.2) or log footage")]
uniform float inputGamma;
[expose, toggle, default(0), label("flip green"), tooltip("For PNG LUTs whose green runs upwards")]
uniform float flipGreen;
[expose, toggle, default(0), label("show LUT"), tooltip("Show the lookup image itself, to check it loaded")]
uniform float showLut;

vec3 slice(float b, vec2 rg, float N, float perRow, vec2 ts) {
  vec2 tile = vec2(mod(b, perRow), floor(b / perRow));
  vec2 p = tile * N + rg + 0.5; // pixels from the image's top-left
  return textureLod(iChannel1, vec2(p.x / ts.x, 1.0 - p.y / ts.y), 0.0).rgb;
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec2 ts = vec2(textureSize(iChannel1, 0));
  if (showLut > 0.5) { fragColor = vec4(textureLod(iChannel1, uv, 0.0).rgb, 1.0); return; }
  float N = floor(pow(ts.x * ts.y, 1.0 / 3.0) + 0.5);
  float perRow = floor(ts.x / N + 0.5);
  // not a LUT (nothing picked for iChannel1, or an ordinary picture): pass through
  if (N < 2.0 || abs(N * N * N - ts.x * ts.y) > 0.5 || abs(perRow * N - ts.x) > 0.5) { fragColor = src; return; }
  vec3 c = clamp(pow(max(src.rgb * exp2(exposure), 0.0), vec3(1.0 / inputGamma)), 0.0, 1.0) * (N - 1.0);
  if (flipGreen > 0.5) c.g = N - 1.0 - c.g;
  float b0 = floor(c.b);
  float b1 = min(b0 + 1.0, N - 1.0);
  vec3 graded = mix(slice(b0, c.rg, N, perRow, ts), slice(b1, c.rg, N, perRow, ts), c.b - b0);
  graded = pow(max(graded, 0.0), vec3(inputGamma));
  fragColor = vec4(mix(src.rgb, graded, amount), src.a);
}
`,
});
