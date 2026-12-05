// Basics: plain generators to build with. Solid colour, 2 / 3 / 4-point and radial gradients, tiles, patterns,
// noise, shapes and a test card. Every value is an [expose] param, so all of it can be keyframed.
import type { ShaderPreset } from './shaderLibrary';

const H = `#include "common"\n#include "noise"\n`;

/** Screen point in aspect-corrected space (x scaled by width / height), so circles stay round. */
const SPACE = `
vec2 aspectSpace(vec2 uv) { return vec2(uv.x * iResolution.x / iResolution.y, uv.y); }
`;

/** Gradient helpers: wrap the position, blend in linear light, dither against banding. */
const GRADIENT = `
float wrapT(float t, int wrap) {
  if (wrap == 1) return fract(t);
  if (wrap == 2) return 1.0 - abs(mod(t, 2.0) - 1.0);
  return clamp(t, 0.0, 1.0);
}
float shapeT(float t, int interp, float steps) {
  if (steps >= 2.0) t = min(floor(t * steps) / (steps - 1.0), 1.0);
  if (interp == 1) t = t * t * (3.0 - 2.0 * t);
  return t;
}
vec3 toBlend(vec3 c, int space) { return space == 1 ? pow(max(c, 0.0), vec3(2.2)) : c; }
vec3 fromBlend(vec3 c, int space) { return space == 1 ? pow(max(c, 0.0), vec3(1.0 / 2.2)) : c; }
vec3 ditherGrad(vec3 c, vec2 fragCoord, float on) { return c + on * (hash21(fragCoord) - 0.5) / 255.0; }
`;

const BLEND_PARAMS = `[expose, header("Blend"), options("sRGB (punchy)", "Linear light (smooth, like real light)"), default(0), label("blend in"), tooltip("Linear light mixes colours as light does, so the middle of a red-green blend is yellow, not brown")]
uniform int space;
[expose, toggle, default(1), tooltip("Adds invisible noise so smooth gradients don't show bands")]
uniform float dither;
`;

export const BASIC_PRESETS: ShaderPreset[] = [
  {
    key: 'solid',
    label: 'Solid colour',
    category: 'Basics',
    code: `// One flat colour over the whole screen. Key the colour to fade between colours.
#define KEEP_ALPHA
[expose, color, default(0.1, 0.6, 0.9)]
uniform vec3 color;
[expose, range(0, 1), default(1), tooltip("0 = see-through (for merging over other layers)")]
uniform float alpha;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = vec4(color, alpha);
}
`,
  },
  {
    key: 'gradient2',
    label: 'Gradient – 2 point',
    category: 'Basics',
    code: `// Linear gradient between two coloured points. Move the points to change its angle and length.
${H}${SPACE}${GRADIENT}
[expose, header("Points"), color, default(0.05, 0.1, 0.35), label("colour A")]
uniform vec3 colorA;
[expose, range(-0.5, 1.5), default(0.0, 0.0), label("point A"), tooltip("Screen position: 0,0 = bottom left, 1,1 = top right")]
uniform vec2 pointA;
[expose, color, default(0.95, 0.4, 0.55), label("colour B")]
uniform vec3 colorB;
[expose, range(-0.5, 1.5), default(1.0, 1.0), label("point B")]
uniform vec2 pointB;
[expose, header("Shape"), options("Linear", "Smooth", "Hard edge"), default(0), label("interpolation")]
uniform int interp;
[expose, range(0, 32), default(0), step(1), tooltip("Split into this many flat bands (0 = smooth)")]
uniform float steps;
[expose, options("Clamp", "Repeat", "Mirror"), default(0), label("beyond the points")]
uniform int wrap;
[expose, range(-2, 2), default(0), tooltip("Slides the colours along the gradient, per second (use Repeat or Mirror)")]
uniform float scroll;
${BLEND_PARAMS}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = aspectSpace(fragCoord / iResolution.xy);
  vec2 a = aspectSpace(pointA), b = aspectSpace(pointB);
  vec2 ab = b - a;
  float t = dot(p - a, ab) / max(dot(ab, ab), 1e-6) - scroll * iTime;
  t = shapeT(wrapT(t, wrap), interp, steps);
  if (interp == 2) t = step(0.5, t);
  vec3 c = fromBlend(mix(toBlend(colorA, space), toBlend(colorB, space), t), space);
  fragColor = vec4(ditherGrad(c, fragCoord, dither), 1.0);
}
`,
  },
  {
    key: 'gradient3',
    label: 'Gradient – 3 point',
    category: 'Basics',
    code: `// Three coloured points blended across the screen: a soft mesh-style gradient. Animate the points for flowing colour.
${H}${SPACE}${GRADIENT}
[expose, header("Points"), color, default(1.0, 0.35, 0.3), label("colour 1")]
uniform vec3 color1;
[expose, range(-0.5, 1.5), default(0.15, 0.2), label("point 1")]
uniform vec2 point1;
[expose, color, default(0.25, 0.85, 0.55), label("colour 2")]
uniform vec3 color2;
[expose, range(-0.5, 1.5), default(0.85, 0.25), label("point 2")]
uniform vec2 point2;
[expose, color, default(0.25, 0.4, 1.0), label("colour 3")]
uniform vec3 color3;
[expose, range(-0.5, 1.5), default(0.5, 0.9), label("point 3")]
uniform vec2 point3;
[expose, header("Shape"), options("Soft (inverse distance)", "Triangle (barycentric)"), default(0), label("blend")]
uniform int mode;
[expose, range(0.5, 8), default(2), tooltip("Soft blend: higher keeps each colour around its point, lower mixes more")]
uniform float falloff;
[expose, range(0, 1), default(0), tooltip("Points drift in small circles (0 = still)")]
uniform float drift;
${BLEND_PARAMS}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = aspectSpace(fragCoord / iResolution.xy);
  float t = iTime * 0.5;
  vec2 q1 = aspectSpace(point1 + drift * 0.15 * vec2(cos(t), sin(t * 1.3)));
  vec2 q2 = aspectSpace(point2 + drift * 0.15 * vec2(cos(t * 0.8 + 2.0), sin(t * 1.1 + 1.0)));
  vec2 q3 = aspectSpace(point3 + drift * 0.15 * vec2(cos(t * 1.2 + 4.0), sin(t * 0.9 + 3.0)));
  vec3 w;
  if (mode == 1) {
    vec2 v0 = q2 - q1, v1 = q3 - q1, v2 = p - q1;
    float d = v0.x * v1.y - v1.x * v0.y;
    float b2 = (v0.x * v2.y - v2.x * v0.y) / (abs(d) < 1e-6 ? 1e-6 : d);
    float b1 = (v2.x * v1.y - v1.x * v2.y) / (abs(d) < 1e-6 ? 1e-6 : d);
    w = max(vec3(1.0 - b1 - b2, b1, b2), 0.0);
  } else {
    w = 1.0 / pow(max(vec3(distance(p, q1), distance(p, q2), distance(p, q3)), 1e-4), vec3(falloff));
  }
  w /= max(w.x + w.y + w.z, 1e-6);
  vec3 c = fromBlend(toBlend(color1, space) * w.x + toBlend(color2, space) * w.y + toBlend(color3, space) * w.z, space);
  fragColor = vec4(ditherGrad(c, fragCoord, dither), 1.0);
}
`,
  },
  {
    key: 'gradient4',
    label: 'Gradient – 4 point',
    category: 'Basics',
    code: `// Four coloured points, one per corner by default: the classic four-colour gradient. Move the corners to warp it.
${H}${SPACE}${GRADIENT}
[expose, header("Points"), color, default(0.1, 0.1, 0.45), label("colour 1")]
uniform vec3 color1;
[expose, range(-0.5, 1.5), default(0.0, 0.0), label("point 1"), tooltip("Bottom left corner of the warped square")]
uniform vec2 point1;
[expose, color, default(0.9, 0.2, 0.45), label("colour 2")]
uniform vec3 color2;
[expose, range(-0.5, 1.5), default(1.0, 0.0), label("point 2"), tooltip("Bottom right")]
uniform vec2 point2;
[expose, color, default(0.15, 0.75, 0.85), label("colour 3")]
uniform vec3 color3;
[expose, range(-0.5, 1.5), default(0.0, 1.0), label("point 3"), tooltip("Top left")]
uniform vec2 point3;
[expose, color, default(1.0, 0.85, 0.3), label("colour 4")]
uniform vec3 color4;
[expose, range(-0.5, 1.5), default(1.0, 1.0), label("point 4"), tooltip("Top right")]
uniform vec2 point4;
[expose, header("Shape"), options("Corners (bilinear)", "Soft (inverse distance)"), default(0), label("blend")]
uniform int mode;
[expose, range(0.5, 8), default(2), tooltip("Soft blend: higher keeps each colour around its point")]
uniform float falloff;
[expose, range(0, 1), default(0), label("hue spin"), tooltip("Rotates the four colours around the corners, per second")]
uniform float spin;
${BLEND_PARAMS}
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
// Where p lies inside the quad a (0,0), b (1,0), c (1,1), d (0,1): inverse bilinear interpolation.
vec2 invBilinear(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  vec2 e = b - a, f = d - a, g = a - b + c - d, h = p - a;
  float k2 = cross2(g, f), k1 = cross2(e, f) + cross2(h, g), k0 = cross2(h, e);
  float v;
  if (abs(k2) < 1e-4) v = -k0 / (abs(k1) < 1e-6 ? 1e-6 : k1);
  else {
    float w = sqrt(max(k1 * k1 - 4.0 * k0 * k2, 0.0));
    v = (-k1 - w) / (2.0 * k2);
    if (v < 0.0 || v > 1.0) v = (-k1 + w) / (2.0 * k2);
  }
  vec2 den = e + g * v;
  float u = abs(den.x) > abs(den.y) ? (h.x - f.x * v) / den.x : (h.y - f.y * v) / den.y;
  return clamp(vec2(u, v), 0.0, 1.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 c1 = toBlend(color1, space), c2 = toBlend(color2, space), c3 = toBlend(color3, space), c4 = toBlend(color4, space);
  // hue spin: the colours travel around the corners 1 -> 2 -> 4 -> 3
  float s = fract(spin * iTime) * 4.0;
  int k = int(floor(s));
  float f = smoothstep(0.0, 1.0, fract(s));
  vec3 ring[4] = vec3[4](c1, c2, c4, c3);
  vec3 r0 = mix(ring[k % 4], ring[(k + 1) % 4], f), r1 = mix(ring[(k + 1) % 4], ring[(k + 2) % 4], f);
  vec3 r2 = mix(ring[(k + 2) % 4], ring[(k + 3) % 4], f), r3 = mix(ring[(k + 3) % 4], ring[k % 4], f);
  if (spin != 0.0) { c1 = r0; c2 = r1; c4 = r2; c3 = r3; }
  vec3 c;
  if (mode == 0) {
    vec2 w = invBilinear(uv, point1, point2, point4, point3);
    c = mix(mix(c1, c2, w.x), mix(c3, c4, w.x), w.y);
  } else {
    vec2 p = aspectSpace(uv);
    vec4 d = vec4(distance(p, aspectSpace(point1)), distance(p, aspectSpace(point2)), distance(p, aspectSpace(point3)), distance(p, aspectSpace(point4)));
    vec4 w = 1.0 / pow(max(d, 1e-4), vec4(falloff));
    w /= max(dot(w, vec4(1.0)), 1e-6);
    c = c1 * w.x + c2 * w.y + c3 * w.z + c4 * w.w;
  }
  fragColor = vec4(ditherGrad(fromBlend(c, space), fragCoord, dither), 1.0);
}
`,
  },
  {
    key: 'gradientradial',
    label: 'Gradient – radial / angular',
    category: 'Basics',
    code: `// Radial, angular (conic), diamond or square gradient with 2 to 4 colour stops.
${H}${SPACE}${GRADIENT}
[expose, header("Shape"), options("Radial", "Angular (conic)", "Diamond", "Square"), default(0)]
uniform int shape;
[expose, range(-0.5, 1.5), default(0.5, 0.5)]
uniform vec2 center;
[expose, range(0.01, 2), default(0.6), tooltip("Distance to the last stop (Radial, Diamond, Square)")]
uniform float radius;
[expose, range(-180, 180), default(0), unit("°")]
uniform float angle;
[expose, range(-2, 2), default(0), tooltip("Turns per second (Angular), rings outward per second (others, with Repeat or Mirror)")]
uniform float speed;
[expose, options("Clamp", "Repeat", "Mirror"), default(0), label("beyond the last stop")]
uniform int wrap;
[expose, options("Linear", "Smooth", "Hard edges"), default(1), label("interpolation")]
uniform int interp;
[expose, header("Stops"), options("2 colours", "3 colours", "4 colours"), default(1), label("colours")]
uniform int count;
[expose, color, default(1.0, 0.95, 0.75), label("colour 1")]
uniform vec3 color1;
[expose, color, default(0.95, 0.45, 0.2), label("colour 2")]
uniform vec3 color2;
[expose, color, default(0.2, 0.05, 0.25), label("colour 3")]
uniform vec3 color3;
[expose, color, default(0.02, 0.02, 0.06), label("colour 4")]
uniform vec3 color4;
[expose, range(0, 1), default(0.0, 0.35, 0.7, 1.0), label("stop positions"), tooltip("Where each colour sits, 0 = centre, 1 = edge (keep them in order)")]
uniform vec4 stops;
${BLEND_PARAMS}
vec3 ramp(float t) {
  int n = count + 2;
  vec3 cs[4] = vec3[4](toBlend(color1, space), toBlend(color2, space), toBlend(color3, space), toBlend(color4, space));
  float ps[4] = float[4](stops.x, stops.y, stops.z, stops.w);
  if (t <= ps[0]) return cs[0];
  for (int i = 0; i < 3; i++) {
    if (i + 1 >= n) break;
    if (t <= ps[i + 1]) {
      float f = clamp((t - ps[i]) / max(ps[i + 1] - ps[i], 1e-5), 0.0, 1.0);
      if (interp == 1) f = f * f * (3.0 - 2.0 * f);
      else if (interp == 2) f = step(0.5, f);
      return mix(cs[i], cs[i + 1], f);
    }
  }
  return cs[n - 1];
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = rot(radians(angle)) * (aspectSpace(fragCoord / iResolution.xy) - aspectSpace(center));
  float t;
  if (shape == 1) t = fract(atan(p.y, p.x) / TAU + 0.5 - speed * iTime);
  else {
    float d = shape == 0 ? length(p) : shape == 2 ? abs(p.x) + abs(p.y) : max(abs(p.x), abs(p.y));
    t = wrapT(d / radius - speed * iTime, wrap);
  }
  fragColor = vec4(ditherGrad(fromBlend(ramp(t), space), fragCoord, dither), 1.0);
}
`,
  },
  {
    key: 'tiles',
    label: 'Tiles',
    category: 'Basics',
    code: `// Square, brick, hexagon or triangle tiles with grout, bevel and random colours. Can tile an input image as a mosaic.
${H}${SPACE}
[expose, header("Layout"), options("Square", "Brick", "Hexagon", "Triangle"), default(0), label("tile shape")]
uniform int tileShape;
[expose, range(1, 60), default(8), tooltip("Tiles across the screen height")]
uniform float count;
[expose, range(0, 0.4), default(0.06), tooltip("Width of the gaps between tiles, as a fraction of a tile")]
uniform float grout;
[expose, range(-180, 180), default(0), unit("°")]
uniform float rotation;
[expose, range(-2, 2), default(0, 0), tooltip("Tiles per second")]
uniform vec2 scroll;
[expose, header("Colour"), color, default(0.85, 0.82, 0.75), label("tile colour A")]
uniform vec3 tileA;
[expose, color, default(0.3, 0.55, 0.75), label("tile colour B")]
uniform vec3 tileB;
[expose, range(0, 1), default(0.25), label("B share"), tooltip("How many tiles are colour B, picked at random")]
uniform float mixB;
[expose, range(0, 1), default(0.15), tooltip("Random brightness difference between tiles")]
uniform float variation;
[expose, color, default(0.12, 0.12, 0.13), label("grout colour")]
uniform vec3 groutColor;
[expose, range(0, 100), default(1), step(1), tooltip("Pick a different random layout")]
uniform float seed;
[expose, header("Look"), range(0, 1), default(0.5), tooltip("Raised edges lit from the top left")]
uniform float bevel;
[expose, range(0.01, 0.5), default(0.12), label("bevel width")]
uniform float bevelWidth;
[expose, range(0, 1), default(0), label("beat flash"), tooltip("Random tiles light up on every beat")]
uniform float beatFlash;
[expose, toggle, default(0), label("mosaic of input"), tooltip("Colour each tile from the image on iChannel0 (wire one in)")]
uniform float useInput;

// returns the tile's centre (in tile space) in xy and the distance to its edge in z (tile units)
vec3 tileCell(vec2 q) {
  if (tileShape == 1) {
    float row = floor(q.y);
    vec2 b = vec2(q.x * 0.5 + 0.5 * mod(row, 2.0), q.y);
    vec2 f = fract(b) - 0.5;
    vec2 c = floor(b) + 0.5;
    return vec3((c.x - 0.5 * mod(row, 2.0)) * 2.0, c.y, min((0.5 - abs(f.x)) * 2.0, 0.5 - abs(f.y)));
  }
  if (tileShape == 2) {
    vec2 r = vec2(1.0, 1.7320508), h = r * 0.5;
    vec2 a = mod(q, r) - h, b = mod(q - h, r) - h;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    float hd = max(dot(abs(g), vec2(0.5, 0.8660254)), abs(g.x));
    return vec3(q - g, 0.5 - hd);
  }
  if (tileShape == 3) {
    vec2 f = fract(q), i = floor(q);
    bool lower = f.x > f.y;
    float e = lower ? min(min(f.y, 1.0 - f.x), (f.x - f.y) * 0.7071) : min(min(f.x, 1.0 - f.y), (f.y - f.x) * 0.7071);
    return vec3(i + (lower ? vec2(2.0, 1.0) : vec2(1.0, 2.0)) / 3.0, e);
  }
  vec2 f = fract(q) - 0.5;
  return vec3(floor(q) + 0.5, 0.5 - max(abs(f.x), abs(f.y)));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = aspectSpace(fragCoord / iResolution.xy) - aspectSpace(vec2(0.5));
  mat2 R = rot(radians(rotation));
  vec2 q = R * p * count + scroll * iTime;
  vec3 cell = tileCell(q);
  vec2 id = cell.xy;
  float edge = cell.z - grout * 0.5;
  float aa = fwidth(cell.z) * 1.5;
  float inside = smoothstep(0.0, aa, edge);
  float r1 = hash21(floor(id * 3.0) + seed * 17.31), r2 = hash21(floor(id * 3.0) + seed * 5.17 + 41.0);
  vec3 col = r1 < mixB ? tileB : tileA;
  if (useInput > 0.5) {
    vec2 pc = transpose(R) * ((id - scroll * iTime) / count);
    pc.x /= iResolution.x / iResolution.y;
    col = texture(iChannel0, pc + 0.5).rgb;
  }
  col *= 1.0 + (r2 - 0.5) * variation;
  // bevel: light from the top left on the slopes near the edge
  float b = 1.0 - smoothstep(0.0, bevelWidth, edge);
  vec2 g = vec2(dFdx(cell.z), dFdy(cell.z));
  float lit = dot(g / max(length(g), 1e-6), normalize(vec2(1.0, -1.0)));
  col *= 1.0 + bevel * b * lit * 0.6 - bevel * b * 0.15;
  float r3 = hash21(id + floor(uBeat) * 7.13 + seed);
  col += beatFlash * step(0.85, r3) * (1.0 - fract(uBeat)) * 0.8;
  fragColor = vec4(mix(groutColor, col, inside), 1.0);
}
`,
  },
  {
    key: 'pattern',
    label: 'Pattern (checker, grid, stripes, dots)',
    category: 'Basics',
    code: `// Checkerboard, grid lines, stripes or polka dots in two colours. Rotate and scroll for motion.
${H}${SPACE}
[expose, header("Pattern"), options("Checker", "Grid lines", "Stripes", "Dots"), default(0)]
uniform int pattern;
[expose, range(1, 80), default(8), tooltip("Repeats across the screen height")]
uniform float count;
[expose, range(0.01, 1), default(0.5), tooltip("Lines, stripes and dots: their width as a fraction of one repeat")]
uniform float width;
[expose, range(-180, 180), default(0), unit("°")]
uniform float rotation;
[expose, range(-4, 4), default(0, 0), tooltip("Repeats per second")]
uniform vec2 scroll;
[expose, range(0, 1), default(0), tooltip("Blur the edges (0 = crisp, still anti-aliased)")]
uniform float softness;
[expose, header("Colour"), color, default(0.95, 0.95, 0.95), label("colour A")]
uniform vec3 colorA;
[expose, color, default(0.08, 0.08, 0.1), label("colour B")]
uniform vec3 colorB;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = aspectSpace(fragCoord / iResolution.xy) - aspectSpace(vec2(0.5));
  vec2 q = rot(radians(rotation)) * p * count + scroll * iTime;
  float d; // signed distance to the edge of colour A, in repeats (negative = inside A)
  if (pattern == 0) {
    vec2 f = abs(fract(q) - 0.5);
    float s = mod(floor(q.x) + floor(q.y), 2.0) * 2.0 - 1.0;
    d = s * min(0.5 - f.x, 0.5 - f.y);
  } else if (pattern == 1) {
    vec2 f = abs(fract(q + 0.5) - 0.5);
    d = min(f.x, f.y) - width * 0.25;
  } else if (pattern == 2) {
    d = abs(fract(q.x) - 0.5) - (1.0 - width) * 0.5;
    d = -d;
  } else {
    d = length(fract(q) - 0.5) - width * 0.5;
  }
  float aa = fwidth(q.y) + softness * 0.5;
  float a = smoothstep(aa, -aa, d);
  fragColor = vec4(mix(colorB, colorA, a), 1.0);
}
`,
  },
  {
    key: 'noise',
    label: 'Noise',
    category: 'Basics',
    code: `// Value, Perlin, fractal (fBm), ridged, turbulence or cellular (Worley) noise in two colours. Evolves over time.
${H}${SPACE}
[expose, header("Noise"), options("Value", "Perlin", "Fractal (fBm)", "Ridged", "Turbulence", "Cells (Worley)"), default(2), label("type")]
uniform int type;
[expose, range(0.2, 40), default(4), tooltip("Features across the screen height")]
uniform float scale;
[expose, range(1, 8), default(5), step(1), tooltip("Layers of finer detail (fractal types)")]
uniform float octaves;
[expose, range(1.5, 3.5), default(2), tooltip("How much finer each layer is")]
uniform float lacunarity;
[expose, range(0.2, 0.8), default(0.5), tooltip("How strong each finer layer is")]
uniform float gain;
[expose, range(0, 2), default(0.2), label("evolve speed"), tooltip("How fast the pattern changes")]
uniform float evolve;
[expose, range(-2, 2), default(0, 0), tooltip("Screen heights per second")]
uniform vec2 scroll;
[expose, range(0, 100), default(0), step(1)]
uniform float seed;
[expose, header("Colour"), color, default(0.02, 0.03, 0.08), label("colour A")]
uniform vec3 colorA;
[expose, color, default(0.85, 0.9, 1.0), label("colour B")]
uniform vec3 colorB;
[expose, range(0.1, 5), default(1)]
uniform float contrast;
[expose, range(-1, 1), default(0)]
uniform float brightness;
[expose, range(0, 1), default(0), label("bass boost"), tooltip("The bass brightens the noise")]
uniform float bassBoost;

float gnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    vec3 g = normalize(hash33(i + o) * 2.0 - 1.0);
    float w = mix(1.0 - u.x, u.x, o.x) * mix(1.0 - u.y, u.y, o.y) * mix(1.0 - u.z, u.z, o.z);
    n += w * dot(g, f - o);
  }
  return n * 0.5 + 0.5;
}
float base(vec3 p) { return type == 0 ? vnoise3(p) : gnoise3(p); }
float worley(vec3 p) {
  vec2 i = floor(p.xy), f = fract(p.xy);
  float d = 8.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y);
      vec2 h = hash22(i + o + seed);
      vec2 pt = o + 0.5 + 0.45 * sin(p.z * 2.0 + TAU * h);
      d = min(d, length(pt - f));
    }
  return d;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (aspectSpace(fragCoord / iResolution.xy) + scroll * iTime) * scale;
  vec3 q = vec3(p + seed * 13.7, iTime * evolve);
  float n;
  if (type == 5) n = worley(q);
  else if (type <= 1) n = base(q);
  else {
    float a = 0.5, sum = 0.0, norm = 0.0;
    for (int i = 0; i < 8; i++) {
      if (float(i) >= octaves) break;
      float v = base(q);
      if (type == 3) { v = 1.0 - abs(v * 2.0 - 1.0); v *= v; }
      else if (type == 4) v = abs(v * 2.0 - 1.0);
      sum += a * v;
      norm += a;
      a *= gain;
      q = vec3(q.xy * lacunarity, q.z * 1.3) + vec3(17.1, 9.3, 0.0);
    }
    n = sum / max(norm, 1e-4);
  }
  n = saturate((n - 0.5) * contrast + 0.5 + brightness + bassBoost * uFFT.x);
  fragColor = vec4(mix(colorA, colorB, n), 1.0);
}
`,
  },
  {
    key: 'shape',
    label: 'Shape',
    category: 'Basics',
    code: `// One crisp shape: circle, rectangle, polygon, star, ring or cross, with fill, stroke and glow. Transparent background option.
#define KEEP_ALPHA
${H}${SPACE}
[expose, header("Shape"), options("Circle", "Rectangle", "Polygon", "Star", "Ring", "Cross"), default(0)]
uniform int shape;
[expose, range(-0.5, 1.5), default(0.5, 0.5)]
uniform vec2 position;
[expose, range(0, 1.5), default(0.3), tooltip("Radius, in screen heights")]
uniform float size;
[expose, range(0.1, 4), default(1.6, 1.0), label("rectangle size"), tooltip("Rectangle and cross: width and height relative to the size")]
uniform vec2 aspect;
[expose, range(3, 16), default(6), step(1), tooltip("Polygon sides / star points")]
uniform float sides;
[expose, range(0.05, 0.95), default(0.45), tooltip("Star: inner radius. Ring and cross: thickness")]
uniform float inner;
[expose, range(0, 0.5), default(0), tooltip("Rounds the corners")]
uniform float roundness;
[expose, range(-180, 180), default(0), unit("°")]
uniform float rotation;
[expose, range(-2, 2), default(0), tooltip("Turns per second")]
uniform float spin;
[expose, range(0, 1), default(0), tooltip("Grows with the bass")]
uniform float pulse;
[expose, header("Look"), color, default(1.0, 0.55, 0.2), label("fill colour")]
uniform vec3 fillColor;
[expose, range(0, 1), default(1), label("fill opacity")]
uniform float fillOpacity;
[expose, color, default(1.0, 1.0, 1.0), label("stroke colour")]
uniform vec3 strokeColor;
[expose, range(0, 0.1), default(0), label("stroke width")]
uniform float strokeWidth;
[expose, range(0, 1), default(0), tooltip("Soft light around the shape")]
uniform float glow;
[expose, range(0, 0.2), default(0), tooltip("Blurs the edge")]
uniform float softness;
[expose, color, default(0.04, 0.04, 0.06), label("background")]
uniform vec3 background;
[expose, toggle, default(0), label("transparent background"), tooltip("Only the shape is drawn; merge it over other layers")]
uniform float transparent;

float sdPoly(vec2 p, float r, float n) {
  float a = TAU / n;
  float an = atan(p.x, p.y);
  float b = floor(an / a + 0.5) * a;
  return length(p) * cos(an - b) - r * cos(a * 0.5);
}
float sdStar(vec2 p, float r, float n, float m) {
  float an = PI / n;
  float bn = mod(atan(p.x, p.y), 2.0 * an) - an;
  p = length(p) * vec2(cos(bn), abs(sin(bn)));
  vec2 a = r * vec2(cos(an), sin(an));
  vec2 b = vec2(r * m, 0.0);
  vec2 ba = a - b, pb = p - b;
  float h = clamp(dot(pb, ba) / dot(ba, ba), 0.0, 1.0);
  vec2 q = pb - ba * h;
  return length(q) * sign(cross(vec3(ba, 0.0), vec3(pb, 0.0)).z);
}
float sdBox2(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = aspectSpace(fragCoord / iResolution.xy) - aspectSpace(position);
  p = rot(radians(rotation) + spin * TAU * iTime) * p;
  float s = size * (1.0 + pulse * uFFT.x);
  float rr = roundness * s;
  float d;
  if (shape == 0) d = length(p) - s;
  else if (shape == 1) d = sdBox2(p, s * aspect * 0.5 - rr) - rr;
  else if (shape == 2) d = sdPoly(p, s - rr, sides) - rr;
  else if (shape == 3) d = sdStar(p, s, sides, inner) - rr;
  else if (shape == 4) d = abs(length(p) - s * (1.0 - inner * 0.5)) - s * inner * 0.5;
  else {
    vec2 a = s * aspect * 0.5, t = vec2(s * inner * 0.5);
    d = min(sdBox2(p, vec2(a.x, t.y) - rr), sdBox2(p, vec2(t.x, a.y) - rr)) - rr;
  }
  float aa = fwidth(d) + softness;
  float fill = smoothstep(aa, -aa, d) * fillOpacity;
  float stroke = strokeWidth > 0.0 ? smoothstep(aa, -aa, abs(d) - strokeWidth * 0.5) : 0.0;
  float halo = glow * exp(-max(d, 0.0) * 12.0 / max(s, 0.05)) * step(0.0, d);
  vec3 col = background * (1.0 - transparent);
  col = mix(col, fillColor, fill);
  col += fillColor * halo;
  col = mix(col, strokeColor, stroke);
  float alpha = transparent > 0.5 ? saturate(max(max(fill, stroke), halo)) : 1.0;
  fragColor = vec4(col, alpha);
}
`,
  },
  {
    key: 'testcard',
    label: 'Test card',
    category: 'Basics',
    code: `// Colour bars, grey ramp, grid, circle and safe areas: check aspect ratio, framing and colour on a screen or projector.
${H}${SPACE}
[expose, range(4, 32), default(12), step(1), label("grid rows")]
uniform float gridRows;
[expose, toggle, default(1), label("circle")]
uniform float showCircle;
[expose, toggle, default(1), label("safe areas"), tooltip("Action safe (93%) and title safe (90%) frames")]
uniform float showSafe;
[expose, toggle, default(0), label("moving bar"), tooltip("A bar sweeps across once a second to spot dropped frames or tearing")]
uniform float movingBar;

float lineAt(float x, float w) { return smoothstep(w, 0.0, abs(x)); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col;
  if (uv.y > 0.33) {
    int i = int(floor(uv.x * 7.0));
    vec3 bars[7] = vec3[7](vec3(0.75), vec3(0.75, 0.75, 0.0), vec3(0.0, 0.75, 0.75), vec3(0.0, 0.75, 0.0), vec3(0.75, 0.0, 0.75), vec3(0.75, 0.0, 0.0), vec3(0.0, 0.0, 0.75));
    col = bars[clamp(i, 0, 6)];
  } else if (uv.y > 0.2) {
    col = vec3(floor(uv.x * 11.0) / 10.0);
  } else {
    col = vec3(uv.x);
  }
  // grid
  float px = 1.0 / iResolution.y;
  vec2 g = aspectSpace(uv) * gridRows;
  vec2 gf = abs(fract(g + 0.5) - 0.5) / gridRows;
  col = mix(col, vec3(1.0), 0.6 * max(lineAt(gf.x, px), lineAt(gf.y, px)));
  // centre cross and circle
  vec2 c = aspectSpace(uv) - aspectSpace(vec2(0.5));
  col = mix(col, vec3(1.0), max(lineAt(c.x, px * 1.5), lineAt(c.y, px * 1.5)) * step(max(abs(c.x), abs(c.y)), 0.05));
  col = mix(col, vec3(1.0), showCircle * lineAt(length(c) - 0.45, px * 1.5));
  // safe areas
  vec2 e = abs(uv - 0.5);
  float a93 = max(lineAt(e.x - 0.465, px), lineAt(e.y - 0.465, px)) * step(e.x, 0.466) * step(e.y, 0.466);
  float a90 = max(lineAt(e.x - 0.45, px), lineAt(e.y - 0.45, px)) * step(e.x, 0.451) * step(e.y, 0.451);
  col = mix(col, vec3(1.0, 0.2, 0.2), showSafe * max(a93, a90));
  col = mix(col, vec3(1.0), movingBar * step(abs(uv.x - fract(iTime)), 0.01));
  fragColor = vec4(col, 1.0);
}
`,
  },
];
