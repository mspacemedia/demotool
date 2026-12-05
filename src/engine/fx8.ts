// Shape and compositing effects: 2D transform, lens distortion, swirl, polar, luma key, emboss, sketch edges,
// god rays and two-input transitions. Stateless; every [expose] value can be keyframed.
import type { FxDef } from './fx';

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

/** Out-of-range lookups: transparent black, repeat or mirror. */
const EDGE = `[expose, header("Edges"), options("Transparent", "Repeat", "Mirror", "Stretch edge pixels"), default(0), label("outside the picture")]
uniform int edgeMode;
vec4 sampleEdge(vec2 uv) {
  if (edgeMode == 1) uv = fract(uv);
  else if (edgeMode == 2) uv = 1.0 - abs(mod(uv, 2.0) - 1.0);
  else if (edgeMode == 3) uv = clamp(uv, 0.0, 1.0);
  else if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec4(0.0);
  return texture(iChannel0, uv);
}
`;

const AMOUNT = `[expose, header("Mix"), range(0, 1), default(1), tooltip("Mix with the original picture")]
uniform float amount;
`;

export const SHAPE_FX: FxDef[] = [
  {
    key: 'transform2d',
    label: 'Transform 2D',
    code: `${head}// Move, zoom, rotate and tile the picture. Key it for camera moves on a flat layer.
#define KEEP_ALPHA
[expose, header("Transform"), range(-2, 2), default(0, 0), tooltip("In screen heights")]
uniform vec2 offset;
[expose, range(0.05, 8), default(1)]
uniform float zoom;
[expose, range(0.1, 4), default(1, 1), label("scale XY")]
uniform vec2 scaleXY;
[expose, range(-180, 180), default(0), unit("°")]
uniform float rotation;
[expose, range(-1, 1), default(0), tooltip("Turns per second")]
uniform float spin;
[expose, range(-2, 2), default(0, 0), tooltip("Screen heights per second")]
uniform vec2 scroll;
[expose, range(-1, 1), default(0, 0), label("pivot"), tooltip("Point that rotation and zoom turn around, from the centre")]
uniform vec2 pivot;
${EDGE}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float asp = iResolution.x / iResolution.y;
  vec2 p = (fragCoord / iResolution.xy - 0.5) * vec2(asp, 1.0) - pivot * 0.5;
  p = rot(-(radians(rotation) + spin * TAU * iTime)) * p;
  p /= zoom * scaleXY;
  p += pivot * 0.5 - offset - scroll * iTime;
  fragColor = sampleEdge(p / vec2(asp, 1.0) + 0.5);
}
`,
  },
  {
    key: 'lens',
    label: 'Lens distortion',
    code: `${head}// Barrel, pincushion or fisheye lens, with colour fringing at the edges.
#define KEEP_ALPHA
[expose, header("Lens"), range(-1, 1), default(0.25), tooltip("Above 0 bulges out (barrel / fisheye), below 0 pinches in (pincushion)")]
uniform float distortion;
[expose, options("Barrel / pincushion", "Fisheye"), default(0)]
uniform int model;
[expose, range(0.5, 2), default(1), tooltip("Zoom to hide or show the curved edges")]
uniform float zoom;
[expose, toggle, default(1), label("fill the frame"), tooltip("Zoom in automatically so a barrel lens leaves no empty corners")]
uniform float autoFit;
[expose, range(0, 0.05), default(0.004), label("colour fringe"), tooltip("Red and blue split apart towards the edges (chromatic aberration)")]
uniform float fringe;
[expose, range(0, 1), default(0), tooltip("Darkens the corners")]
uniform float vignette;
${EDGE}
vec2 distort(vec2 p, float k) {
  float r = length(p);
  if (model == 1) {
    float a = k * 1.6;
    float rr = abs(a) < 1e-3 ? r : (a > 0.0 ? tan(r * a) / tan(a) : atan(r * -a * 2.0) / atan(-a * 2.0));
    return p / max(r, 1e-5) * rr;
  }
  return p * (1.0 + k * r * r);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float asp = iResolution.x / iResolution.y;
  vec2 p = (fragCoord / iResolution.xy - 0.5) * vec2(asp, 1.0) / zoom;
  vec2 corner = vec2(asp, 1.0) * 0.5;
  if (autoFit > 0.5 && distortion > 0.0) p *= length(corner) / length(distort(corner, distortion));
  vec2 q = distort(p, distortion);
  vec2 d = q * fringe * 10.0 * length(p);
  vec2 s = vec2(asp, 1.0);
  vec4 g = sampleEdge(q / s + 0.5);
  float r = sampleEdge((q + d) / s + 0.5).r;
  float b = sampleEdge((q - d) / s + 0.5).b;
  vec4 col = vec4(r, g.g, b, g.a);
  col.rgb *= 1.0 - vignette * smoothstep(0.3, 1.0, length(p));
  fragColor = col;
}
`,
  },
  {
    key: 'swirl',
    label: 'Swirl',
    code: `${head}// Twists the picture around a point, strongest in the middle. Key the angle for a whirlpool.
#define KEEP_ALPHA
[expose, header("Swirl"), range(-1080, 1080), default(180), unit("°"), tooltip("Turn at the centre")]
uniform float angle;
[expose, range(0.05, 2), default(0.5), tooltip("Size of the twisted area, in screen heights")]
uniform float radius;
[expose, range(-0.5, 1.5), default(0.5, 0.5)]
uniform vec2 center;
[expose, range(-2, 2), default(0), tooltip("Turns per second added to the angle")]
uniform float speed;
[expose, range(0, 1), default(0), label("bass twist"), tooltip("The bass adds to the twist")]
uniform float bassTwist;
${EDGE}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 s = vec2(iResolution.x / iResolution.y, 1.0);
  vec2 p = (fragCoord / iResolution.xy - center) * s;
  float f = max(0.0, 1.0 - length(p) / radius);
  float a = (radians(angle) + speed * TAU * iTime + bassTwist * PI * uFFT.x) * f * f;
  p = rot(a) * p;
  fragColor = sampleEdge(p / s + center);
}
`,
  },
  {
    key: 'polar',
    label: 'Polar coordinates',
    code: `${head}// Wraps the picture into a circle (rectangular to polar), or unrolls a circle into a strip (polar to rectangular).
#define KEEP_ALPHA
[expose, header("Polar"), options("Rectangular to polar (wrap into a circle)", "Polar to rectangular (unroll)"), default(0), label("direction")]
uniform int direction;
[expose, range(0, 1), default(1), tooltip("Blend from the plain picture (0) to the full effect (1)")]
uniform float morph;
[expose, range(-1, 1), default(0), tooltip("Turns per second")]
uniform float spin;
[expose, range(0.1, 4), default(1), tooltip("Repeats around the circle")]
uniform float repeats;
[expose, toggle, default(1), label("flip"), tooltip("Top of the picture at the centre instead of the rim")]
uniform float flip;
${EDGE}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 s = vec2(iResolution.x / iResolution.y, 1.0);
  vec2 target;
  if (direction == 0) {
    vec2 p = (uv - 0.5) * s;
    float a = fract((atan(p.y, p.x) / TAU + 0.5) * repeats + spin * iTime);
    float r = length(p) * 2.0;
    target = vec2(a, flip > 0.5 ? 1.0 - r : r);
  } else {
    float a = (uv.x - spin * iTime) * TAU / repeats;
    float r = (flip > 0.5 ? 1.0 - uv.y : uv.y) * 0.5;
    target = vec2(cos(a), sin(a)) * r / s + 0.5;
  }
  fragColor = sampleEdge(mix(uv, target, morph));
}
`,
  },
  {
    key: 'lumakey',
    label: 'Luma key',
    code: `${head}// Makes dark (or bright) parts see-through, so the layer can be merged over others with "use alpha".
#include "colour"
#define KEEP_ALPHA
[expose, header("Key"), range(0, 1), default(0.1), tooltip("Brightness where the picture starts to show")]
uniform float threshold;
[expose, range(0, 1), default(0.1), tooltip("Width of the soft edge between see-through and solid")]
uniform float softness;
[expose, toggle, default(0), tooltip("Key out the bright parts instead of the dark ones")]
uniform float invert;
[expose, toggle, default(1), label("premultiply"), tooltip("Darken see-through edges so they don't leave a fringe when added")]
uniform float premultiply;
[expose, toggle, default(0), label("show matte"), tooltip("Show the key as black and white, to tune it")]
uniform float showMatte;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture(iChannel0, fragCoord / iResolution.xy);
  float l = luma709(c.rgb);
  float a = smoothstep(threshold, threshold + softness + 1e-4, l);
  if (invert > 0.5) a = 1.0 - a;
  a *= c.a;
  if (showMatte > 0.5) { fragColor = vec4(vec3(a), 1.0); return; }
  fragColor = vec4(premultiply > 0.5 ? c.rgb * a : c.rgb, a);
}
`,
  },
  {
    key: 'emboss',
    label: 'Emboss',
    code: `${head}// Raised relief: edges catch light from one side and shadow on the other, like stamped metal.
#include "colour"
#define KEEP_ALPHA
[expose, header("Emboss"), range(0, 10), default(3)]
uniform float strength;
[expose, range(0.5, 8), default(1.5), unit("px"), tooltip("Distance between the samples: thicker edges")]
uniform float width;
[expose, range(-180, 180), default(135), unit("°"), label("light angle")]
uniform float lightAngle;
[expose, range(0, 1), default(0.2), label("keep colour"), tooltip("0 = grey relief, 1 = relief over the original colours")]
uniform float keepColour;
[expose, color, default(1.0, 1.0, 1.0), label("tint")]
uniform vec3 tint;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 d = vec2(cos(radians(lightAngle)), sin(radians(lightAngle))) * width / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float a = luma709(texture(iChannel0, uv - d).rgb), b = luma709(texture(iChannel0, uv + d).rgb);
  float r = 0.5 + (b - a) * strength;
  vec3 relief = vec3(r) * tint;
  vec3 col = mix(relief, src.rgb * r * 2.0, keepColour);
  fragColor = vec4(mix(src.rgb, col, amount), src.a);
}
`,
  },
  {
    key: 'sketch',
    label: 'Sketch (line art)',
    code: `${head}// Pencil or ink drawing: Sobel edges as dark lines on paper, with optional hatching in the shadows.
#include "colour"
[expose, header("Lines"), range(0.5, 4), default(1), unit("px"), tooltip("Line thickness")]
uniform float width;
[expose, range(0, 1), default(0.15), tooltip("Edges weaker than this are left out")]
uniform float threshold;
[expose, range(0.5, 8), default(2.5), tooltip("How dark the lines get")]
uniform float strength;
[expose, color, default(0.08, 0.07, 0.1), label("ink colour")]
uniform vec3 ink;
[expose, header("Paper"), color, default(0.96, 0.94, 0.88), label("paper colour")]
uniform vec3 paper;
[expose, range(0, 1), default(0), label("keep colour"), tooltip("Paint the original colours under the lines (0 = plain paper)")]
uniform float keepColour;
[expose, range(0, 1), default(0.4), tooltip("Cross-hatching in the dark areas")]
uniform float hatching;
[expose, range(2, 20), default(6), unit("px"), label("hatch spacing")]
uniform float hatchSpacing;
[expose, range(0, 1), default(0.25), label("paper grain")]
uniform float grain;
[expose, range(0, 30), default(0), label("boil"), tooltip("Redraws per second: the wobbly hand-drawn look")]
uniform float boil;
${AMOUNT}
float lum(vec2 uv) { return luma709(texture(iChannel0, uv).rgb); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float frame = boil > 0.0 ? floor(iTime * boil) : 0.0;
  vec2 jit = (hash22(floor(fragCoord / 6.0) + frame) - 0.5) * (boil > 0.0 ? 1.5 : 0.0);
  vec2 e = width / iResolution.xy;
  vec2 u = uv + jit / iResolution.xy;
  float tl = lum(u + e * vec2(-1, 1)), t = lum(u + e * vec2(0, 1)), tr = lum(u + e * vec2(1, 1));
  float l = lum(u + e * vec2(-1, 0)), r = lum(u + e * vec2(1, 0));
  float bl = lum(u + e * vec2(-1, -1)), b = lum(u + e * vec2(0, -1)), br = lum(u + e * vec2(1, -1));
  float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  float gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  float edge = saturate((length(vec2(gx, gy)) - threshold) * strength);
  vec4 src = texture(iChannel0, uv);
  float shade = luma709(src.rgb);
  // hatching: diagonal lines in the shadows, crossed ones in the darkest parts
  vec2 fc = fragCoord + jit * 3.0;
  float h1 = step(0.5, fract((fc.x + fc.y) / hatchSpacing)) * (1.0 - smoothstep(0.25, 0.55, shade));
  float h2 = step(0.5, fract((fc.x - fc.y) / hatchSpacing)) * (1.0 - smoothstep(0.05, 0.3, shade));
  float hatch = hatching * max(h1, h2) * 0.6;
  vec3 base = mix(paper, src.rgb * paper, keepColour);
  base *= 1.0 - grain * 0.12 * hash21(floor(fragCoord) + frame);
  vec3 col = mix(base, ink, saturate(edge + hatch));
  fragColor = vec4(mix(src.rgb, col, amount), 1.0);
}
`,
  },
  {
    key: 'godrays',
    label: 'God rays (light shafts)',
    code: `${head}// Light shafts streaming from a point: the bright parts of the picture are smeared outward and added on top.
#include "colour"
[expose, header("Rays"), range(-0.5, 1.5), default(0.5, 0.7), label("light position")]
uniform vec2 lightPos;
[expose, range(0, 1), default(0.6), tooltip("Only parts brighter than this cast rays")]
uniform float threshold;
[expose, range(0, 1.5), default(0.8), label("length"), tooltip("How far the rays reach towards the light")]
uniform float length_;
[expose, range(0, 4), default(1)]
uniform float intensity;
[expose, range(0.8, 1), default(0.96), tooltip("How quickly the rays fade along their length")]
uniform float decay;
[expose, color, default(1.0, 0.9, 0.7), label("ray colour")]
uniform vec3 rayColor;
[expose, range(0, 1), default(0), label("bass boost"), tooltip("The bass makes the rays brighter")]
uniform float bassBoost;
[expose, range(16, 96), default(48), step(1), tooltip("More samples = smoother rays, slower")]
uniform float samples;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec2 dir = (uv - lightPos) * length_ / samples;
  vec2 p = uv - dir * hash21(fragCoord); // jitter hides the steps
  float w = 1.0, acc = 0.0, norm = 0.0;
  for (int i = 0; i < 96; i++) {
    if (float(i) >= samples) break;
    p -= dir;
    float l = luma709(texture(iChannel0, p).rgb);
    acc += smoothstep(threshold, threshold + 0.15, l) * w;
    norm += w;
    w *= decay;
  }
  float rays = acc / max(norm, 1e-4) * intensity * (1.0 + bassBoost * uFFT.x * 2.0);
  fragColor = vec4(src.rgb + rayColor * rays, 1.0);
}
`,
  },
  {
    key: 'transition',
    label: 'Transition (wipe, iris, blinds, dissolve)',
    code: `// Transition: iChannel0 = from, iChannel1 = to. Key "progress" from 0 to 1 to switch from one picture to the other.
#include "common"
#include "noise"
#define KEEP_ALPHA
[expose, header("Transition"), range(0, 1), default(0.5), tooltip("0 = all 'from' (iChannel0), 1 = all 'to' (iChannel1). Keyframe it")]
uniform float progress;
[expose, options("Crossfade", "Wipe", "Iris (circle)", "Blinds", "Noise dissolve", "Pixelate", "Slide (push)", "Diamonds", "Clock"), default(1)]
uniform int style;
[expose, range(-180, 180), default(0), unit("°"), tooltip("Wipe, blinds and slide: direction")]
uniform float angle;
[expose, range(0, 0.5), default(0.05), tooltip("Soft edge width")]
uniform float softness;
[expose, range(2, 40), default(10), step(1), tooltip("Blinds, diamonds and pixelate: number of pieces")]
uniform float pieces;
[expose, range(-0.5, 1.5), default(0.5, 0.5), tooltip("Iris and clock: centre")]
uniform vec2 center;
[expose, color, default(1.0, 1.0, 1.0), label("edge colour")]
uniform vec3 edgeColor;
[expose, range(0, 0.1), default(0), label("edge width"), tooltip("A coloured line along the moving edge")]
uniform float edgeWidth;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 s = vec2(iResolution.x / iResolution.y, 1.0);
  vec2 dir = vec2(cos(radians(angle)), sin(radians(angle)));
  float pr = clamp(progress, 0.0, 1.0);
  vec4 a = texture(iChannel0, uv), b = texture(iChannel1, uv);
  float v; // > 0 where 'to' shows; edge where v crosses 0
  if (style == 0) { fragColor = mix(a, b, pr); return; }
  if (style == 1) {
    float x = dot(uv - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5;
    v = pr * (1.0 + 2.0 * softness) - softness - x;
  } else if (style == 2) {
    float r = length((uv - center) * s);
    v = pr * (1.0 + softness) * 1.2 - r;
  } else if (style == 3) {
    float x = fract(dot(uv * s, dir) * pieces / s.x);
    v = pr * (1.0 + softness) - x;
  } else if (style == 4) {
    float n = fbm(uv * s * 6.0);
    v = pr * (1.0 + 2.0 * softness) - softness - n;
  } else if (style == 5) {
    float cells = mix(iResolution.y, pieces, sin(pr * PI));
    vec2 q = (floor(uv * s * cells) + 0.5) / (s * cells);
    fragColor = mix(texture(iChannel0, q), texture(iChannel1, q), smoothstep(0.4, 0.6, pr));
    return;
  } else if (style == 6) {
    vec2 off = dir * pr;
    vec2 ua = uv + off, ub = uv + off - dir;
    bool inB = all(greaterThanEqual(ub, vec2(0.0))) && all(lessThanEqual(ub, vec2(1.0)));
    fragColor = inB ? texture(iChannel1, ub) : texture(iChannel0, ua);
    return;
  } else if (style == 7) {
    vec2 q = uv * s * pieces / s.x;
    vec2 f = abs(fract(q) - 0.5);
    v = pr * (1.0 + 2.0 * softness) * 1.5 - (f.x + f.y) - softness;
  } else {
    vec2 p = (uv - center) * s;
    float ang = fract(atan(p.x, p.y) / TAU + 1.0);
    v = pr * (1.0 + softness) - ang;
  }
  float w = max(softness, fwidth(v));
  float m = smoothstep(-w, w, v);
  vec4 col = mix(a, b, m);
  if (edgeWidth > 0.0) col.rgb = mix(col.rgb, edgeColor, smoothstep(edgeWidth, 0.0, abs(v)) * step(0.001, pr) * step(pr, 0.999));
  fragColor = col;
}
`,
  },
];
