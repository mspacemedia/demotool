// Colour tools: levels, curves, invert, hue / saturation, colour balance, channel mixer, gradient map,
// posterise, threshold, brightness / contrast. All stateless; helpers come from #include "colour".
import type { FxDef } from './fx';

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "colour"
// alpha passes through, so a keyed or 3D layer can be corrected before it is merged
#define KEEP_ALPHA
`;

const AMOUNT = `[expose, header("Mix"), range(0, 1), default(1), tooltip("Mix with the original picture")]
uniform float amount;
`;

/** Five draggable points per curve; the Inspector draws all points of one header as a single curve widget. */
function curveUniforms(id: string, name: string, header?: string): string {
  let s = '';
  for (let i = 0; i < 5; i++) {
    const v = i / 4;
    s += `[expose${i === 0 && header ? `, header("${header}")` : ''}, curve("${name}"), range(0, 1), default(${v}, ${v}), label("${name.toLowerCase()} point ${i + 1}")]\nuniform vec2 ${id}${i};\n`;
  }
  return s;
}
const curveCall = (id: string, x: string) => `curve5(${id}0, ${id}1, ${id}2, ${id}3, ${id}4, ${x})`;

export const COLOUR_FX: FxDef[] = [
  {
    key: 'levels',
    label: 'Levels',
    code: `${head}// Black point, white point and midtones (gamma), for all channels and for each one.
[expose, header("Levels"), range(0, 1), default(0), label("input black"), tooltip("This brightness and below becomes black")]
uniform float inBlack;
[expose, range(0, 1), default(1), label("input white"), tooltip("This brightness and above becomes white")]
uniform float inWhite;
[expose, range(0.1, 4), default(1), label("midtones"), tooltip("Gamma: above 1 brightens the midtones, below 1 darkens them")]
uniform float gamma;
[expose, range(0, 1), default(0), label("output black")]
uniform float outBlack;
[expose, range(0, 1), default(1), label("output white")]
uniform float outWhite;
[expose, header("Per channel"), range(-0.5, 0.5), default(0), label("black RGB"), tooltip("Added to the input black of red, green and blue")]
uniform vec3 chBlack;
[expose, range(-0.5, 0.5), default(0), label("white RGB"), tooltip("Added to the input white of red, green and blue")]
uniform vec3 chWhite;
[expose, range(0.1, 4), default(1), label("midtones RGB"), tooltip("Multiplies the midtones of red, green and blue")]
uniform vec3 chGamma;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec3 ib = inBlack + chBlack, iw = max(inWhite + chWhite, ib + 1e-3);
  vec3 c = clamp((src.rgb - ib) / (iw - ib), 0.0, 1.0);
  c = pow(c, 1.0 / max(gamma * chGamma, vec3(0.01)));
  c = mix(vec3(outBlack), vec3(outWhite), c);
  fragColor = vec4(mix(src.rgb, c, amount), src.a);
}
`,
  },
  {
    key: 'curves',
    label: 'Curves',
    code: `${head}// Tone curves: drag the points in the Inspector. The RGB curve acts on all channels, then red, green and blue.
${curveUniforms('cM', 'RGB', 'Curves')}${curveUniforms('cR', 'Red')}${curveUniforms('cG', 'Green')}${curveUniforms('cB', 'Blue')}[expose, header("Options"), options("Colour", "Brightness only (keep colours)"), label("RGB curve on")]
uniform int masterMode;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec3 c = clamp(src.rgb, 0.0, 1.0);
  if (masterMode == 0) {
    c = vec3(${curveCall('cM', 'c.r')}, ${curveCall('cM', 'c.g')}, ${curveCall('cM', 'c.b')});
  } else {
    float l = luma709(c);
    c *= ${curveCall('cM', 'l')} / max(l, 1e-4);
  }
  c = vec3(${curveCall('cR', 'c.r')}, ${curveCall('cG', 'c.g')}, ${curveCall('cB', 'c.b')});
  fragColor = vec4(mix(src.rgb, c, amount), src.a);
}
`,
  },
  {
    key: 'invert',
    label: 'Invert',
    code: `${head}// Negative image: all colours, brightness only (keeps the colours), the opposite hues, or one channel.
[expose, header("Invert"), options("RGB (negative)", "Brightness only", "Hue (opposite colours)", "Red", "Green", "Blue", "Alpha"), label("invert")]
uniform int mode;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec4 c = src;
  if (mode == 0) c.rgb = 1.0 - src.rgb;
  else if (mode == 1) { vec3 h = rgbToHsl(clamp(src.rgb, 0.0, 1.0)); c.rgb = hslToRgb(vec3(h.xy, 1.0 - h.z)); }
  else if (mode == 2) { vec3 h = rgbToHsl(clamp(src.rgb, 0.0, 1.0)); c.rgb = hslToRgb(vec3(fract(h.x + 0.5), h.yz)); }
  else if (mode == 3) c.r = 1.0 - src.r;
  else if (mode == 4) c.g = 1.0 - src.g;
  else if (mode == 5) c.b = 1.0 - src.b;
  else c.a = 1.0 - src.a;
  fragColor = mix(src, c, amount);
}
`,
  },
  {
    key: 'huesat',
    label: 'Hue / saturation',
    code: `${head}// Shift hues, saturation and lightness, everywhere or only in one range of colours; or colourise.
[expose, header("Hue / saturation"), range(-180, 180), default(0), unit("°")]
uniform float hue;
[expose, range(-1, 1), default(0), tooltip("-1 = grey, 1 = twice as saturated")]
uniform float saturation;
[expose, range(-1, 1), default(0), tooltip("Towards black (-1) or white (1)")]
uniform float lightness;
[expose, header("Only these colours"), toggle, default(0), label("limit range"), tooltip("Change only the colours near the centre hue")]
uniform float limitRange;
[expose, range(0, 360), default(0), unit("°"), label("centre hue"), tooltip("0 red, 60 yellow, 120 green, 180 cyan, 240 blue, 300 magenta")]
uniform float centreHue;
[expose, range(5, 180), default(60), unit("°"), label("range width")]
uniform float rangeWidth;
[expose, range(0, 90), default(20), unit("°")]
uniform float softness;
[expose, toggle, default(0), label("show range"), tooltip("Show which pixels are changed (white)")]
uniform float showRange;
[expose, header("Colourise"), toggle, default(0), tooltip("Paint the whole picture in one hue, keeping its lightness")]
uniform float colourise;
[expose, color, default(1, 0.55, 0.25), label("colour")]
uniform vec3 tintColour;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec3 hsl = rgbToHsl(clamp(src.rgb, 0.0, 1.0));
  float w = 1.0;
  if (limitRange > 0.5) {
    float d = abs(fract(hsl.x - centreHue / 360.0 + 0.5) - 0.5) * 360.0;
    w = (1.0 - smoothstep(rangeWidth * 0.5, rangeWidth * 0.5 + softness + 1e-3, d)) * smoothstep(0.0, 0.08, hsl.y);
  }
  if (showRange > 0.5) { fragColor = vec4(vec3(w), 1.0); return; }
  if (colourise > 0.5) { vec3 t = rgbToHsl(tintColour); hsl.xy = t.xy; }
  hsl.x = fract(hsl.x + hue / 360.0);
  hsl.y = clamp(saturation < 0.0 ? hsl.y * (1.0 + saturation) : hsl.y + (1.0 - hsl.y) * saturation * hsl.y, 0.0, 1.0);
  vec3 c = hslToRgb(hsl);
  c = lightness < 0.0 ? c * (1.0 + lightness) : mix(c, vec3(1.0), lightness);
  fragColor = vec4(mix(src.rgb, c, w * amount), src.a);
}
`,
  },
  {
    key: 'colourbalance',
    label: 'Colour balance',
    code: `${head}// Tint the shadows, midtones and highlights separately (grey = no change), plus white balance.
[expose, header("Colour balance"), color, default(0.5, 0.5, 0.5), tooltip("Grey = no change; pick a colour to tint the dark parts")]
uniform vec3 shadows;
[expose, color, default(0.5, 0.5, 0.5)]
uniform vec3 midtones;
[expose, color, default(0.5, 0.5, 0.5)]
uniform vec3 highlights;
[expose, range(0, 2), default(1), tooltip("How strongly the three colours tint")]
uniform float strength;
[expose, header("White balance"), range(-1, 1), default(0), tooltip("Cooler (blue) to warmer (orange)")]
uniform float temperature;
[expose, range(-1, 1), default(0), tooltip("Green to magenta")]
uniform float tint;
[expose, header("Options"), toggle, default(1), label("keep brightness"), tooltip("Change only the colour, not how bright each pixel is")]
uniform float keepLuma;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec3 c = src.rgb;
  float l = clamp(luma709(c), 0.0, 1.0);
  float ws = 1.0 - smoothstep(0.0, 0.55, l);
  float wh = smoothstep(0.45, 1.0, l);
  float wm = clamp(1.0 - ws - wh, 0.0, 1.0);
  c += ((shadows - 0.5) * ws + (midtones - 0.5) * wm + (highlights - 0.5) * wh) * strength * 0.6;
  c *= vec3(1.0 + 0.25 * temperature, 1.0 - 0.15 * tint, 1.0 - 0.25 * temperature);
  c = max(c, 0.0);
  if (keepLuma > 0.5) c *= luma709(src.rgb) / max(luma709(c), 1e-4);
  fragColor = vec4(mix(src.rgb, c, amount), src.a);
}
`,
  },
  {
    key: 'channelmixer',
    label: 'Channel mixer',
    code: `${head}// Build each output channel from the input's red, green and blue: swap channels, false colour, custom
// black & white.
[expose, header("Channel mixer"), range(-2, 2), default(1, 0, 0), label("red from RGB")]
uniform vec3 mixR;
[expose, range(-2, 2), default(0, 1, 0), label("green from RGB")]
uniform vec3 mixG;
[expose, range(-2, 2), default(0, 0, 1), label("blue from RGB")]
uniform vec3 mixB;
[expose, range(-1, 1), default(0), label("offset RGB"), tooltip("Added to each output channel")]
uniform vec3 offset;
[expose, toggle, default(0), tooltip("Black & white, using 'red from RGB' as the mix")]
uniform float monochrome;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec3 c = monochrome > 0.5 ? vec3(dot(src.rgb, mixR)) : vec3(dot(src.rgb, mixR), dot(src.rgb, mixG), dot(src.rgb, mixB));
  c += offset;
  fragColor = vec4(mix(src.rgb, max(c, 0.0), amount), src.a);
}
`,
  },
  {
    key: 'gradientmap',
    label: 'Gradient map',
    code: `${head}// Brightness becomes a colour from a gradient of up to five stops: duotone, tritone, heat maps, neon.
[expose, header("Gradient"), range(2, 5), step(1), default(5), label("stops")]
uniform int stops;
[expose, color, default(0.02, 0.0, 0.08), label("colour 1")]
uniform vec3 g1;
[expose, color, default(0.2, 0.05, 0.5), label("colour 2")]
uniform vec3 g2;
[expose, color, default(0.85, 0.1, 0.5), label("colour 3")]
uniform vec3 g3;
[expose, color, default(1.0, 0.6, 0.15), label("colour 4")]
uniform vec3 g4;
[expose, color, default(1.0, 1.0, 0.85), label("colour 5")]
uniform vec3 g5;
[expose, range(0, 1), default(0.25), label("position 2")]
uniform float p2;
[expose, range(0, 1), default(0.5), label("position 3")]
uniform float p3;
[expose, range(0, 1), default(0.75), label("position 4")]
uniform float p4;
[expose, header("Options"), toggle, default(0), label("hard steps"), tooltip("Flat bands instead of a smooth blend")]
uniform float hard;
[expose, toggle, default(0)]
uniform float reverse;
[expose, range(-1, 1), default(0), tooltip("Slide the gradient (animate it to cycle colours)")]
uniform float shift;
[expose, toggle, default(0), tooltip("Wrap the gradient around when shifting")]
uniform float cycle;
${AMOUNT}
vec3 seg(vec3 a, vec3 b, float x0, float x1, float x) {
  float t = clamp((x - x0) / max(x1 - x0, 1e-4), 0.0, 1.0);
  return mix(a, b, hard > 0.5 ? step(0.5, t) : t);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float x = clamp(luma709(src.rgb), 0.0, 1.0);
  if (reverse > 0.5) x = 1.0 - x;
  x += shift;
  x = cycle > 0.5 ? fract(x) : clamp(x, 0.0, 1.0);
  vec3 c;
  if (stops == 2) c = seg(g1, g5, 0.0, 1.0, x);
  else if (stops == 3) c = x < p3 ? seg(g1, g3, 0.0, p3, x) : seg(g3, g5, p3, 1.0, x);
  else if (stops == 4) c = x < p2 ? seg(g1, g2, 0.0, p2, x) : x < p4 ? seg(g2, g4, p2, p4, x) : seg(g4, g5, p4, 1.0, x);
  else c = x < p2 ? seg(g1, g2, 0.0, p2, x) : x < p3 ? seg(g2, g3, p2, p3, x) : x < p4 ? seg(g3, g4, p3, p4, x) : seg(g4, g5, p4, 1.0, x);
  fragColor = vec4(mix(src.rgb, c, amount), src.a);
}
`,
  },
  {
    key: 'posterise',
    label: 'Posterise',
    code: `${head}// Fewer colour levels: flat poster bands, optionally dithered.
[expose, header("Posterise"), range(2, 32), step(1), default(5), label("levels")]
uniform float levels;
[expose, options("Per channel", "Brightness only (keep colours)"), label("mode")]
uniform int mode;
[expose, range(0.25, 4), default(1), tooltip("Above 1 gives more bands in the shadows, below 1 more in the highlights")]
uniform float gamma;
[expose, range(0, 1), default(0), tooltip("Ordered (Bayer) dither between the bands")]
uniform float dither;
${AMOUNT}
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[q.y * 4 + q.x]) + 0.5) / 16.0 - 0.5;
}
vec3 post(vec3 x, float d) {
  float n = levels - 1.0;
  x = pow(clamp(x, 0.0, 1.0), vec3(1.0 / gamma));
  return pow(floor(x * n + 0.5 + d) / n, vec3(gamma));
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float d = bayer4(fragCoord) * dither;
  vec3 c;
  if (mode == 0) c = post(src.rgb, d);
  else { float l = luma709(src.rgb); c = src.rgb * post(vec3(l), d).x / max(l, 1e-4); }
  fragColor = vec4(mix(src.rgb, clamp(c, 0.0, 1.0), amount), src.a);
}
`,
  },
  {
    key: 'threshold',
    label: 'Threshold',
    code: `${head}// Two colours only: pixels brighter than the level get the light colour, the rest the dark one.
[expose, header("Threshold"), range(0, 1), default(0.5)]
uniform float level;
[expose, range(0, 0.5), default(0.02), tooltip("Soft edge between the two colours")]
uniform float softness;
[expose, options("Brightness", "Per channel"), label("mode")]
uniform int mode;
[expose, color, default(0, 0, 0), label("dark")]
uniform vec3 darkColour;
[expose, color, default(1, 1, 1), label("light")]
uniform vec3 lightColour;
[expose, header("Music"), range(0, 0.5), default(0), label("bass level"), tooltip("The bass lowers the level, so more turns light")]
uniform float bassLevel;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float lv = level - bassLevel * uFFT.x;
  vec3 x = mode == 0 ? vec3(luma709(src.rgb)) : src.rgb;
  vec3 t = smoothstep(vec3(lv - softness - 1e-4), vec3(lv + softness + 1e-4), x);
  vec3 c = mode == 0 ? mix(darkColour, lightColour, t.x) : mix(darkColour, lightColour, t);
  fragColor = vec4(mix(src.rgb, c, amount), src.a);
}
`,
  },
  {
    key: 'silhouette',
    label: 'Silhouette (shape only)',
    code: `${head}// Keeps only the shape of the input (its alpha: the objects of a Render 3D, a keyed layer; or its brightness)
// and fills it with one colour, a picture on iChannel1, or white for a mask. Its alpha is the shape, so Merge layers
// can put it over anything.
[expose, header("Shape"), options("Alpha (3D objects, keyed layers)", "Brightness"), label("shape from")]
uniform int source;
[expose, range(0, 1), default(0.5), tooltip("Where the shape starts")]
uniform float threshold;
[expose, range(0, 0.5), default(0.02), tooltip("Soft edge")]
uniform float softness;
[expose, range(-20, 20), default(0), unit("px"), tooltip("Grow (+) or shrink (-) the shape, in pixels at 1080p")]
uniform float grow;
[expose, toggle, default(0), tooltip("Swap shape and background")]
uniform float invert;
[expose, header("Fill"), options("Colour", "Picture on iChannel1", "Original picture (cut out)", "Mask (white on black)"), label("fill with")]
uniform int fillMode;
[expose, color, default(1, 0.3, 0.7), label("colour")]
uniform vec3 fillColour;
[expose, range(0, 1), default(1), label("fill opacity")]
uniform float fillOpacity;
[expose, header("Outline"), range(0, 20), default(0), unit("px"), label("width"), tooltip("A line along the edge, in pixels at 1080p")]
uniform float outlineWidth;
[expose, color, default(1, 1, 1), label("colour")]
uniform vec3 outlineColour;
[expose, header("Background"), options("Transparent", "Colour", "Original picture"), label("background")]
uniform int bgMode;
[expose, color, default(0, 0, 0), label("colour")]
uniform vec3 bgColour;

float rawShape(vec2 uv) {
  vec4 c = texture(iChannel0, uv);
  return source == 0 ? c.a : luma709(c.rgb);
}
// grow / shrink: max / min over two rings of 8 taps
float shapeAt(vec2 uv, float r) {
  float m = rawShape(uv);
  if (abs(r) > 0.01) {
    vec2 px = vec2(abs(r)) / iResolution.xy * iResolution.y / 1080.0;
    for (int ring = 1; ring <= 2; ring++)
      for (int i = 0; i < 8; i++) {
        float a = (float(i) + 0.5 * float(ring)) * 0.785398;
        float s = rawShape(uv + vec2(cos(a), sin(a)) * px * float(ring) * 0.5);
        m = r > 0.0 ? max(m, s) : min(m, s);
      }
  }
  return m;
}
float maskOf(float m) {
  float k = smoothstep(threshold - softness - 1e-4, threshold + softness + 1e-4, m);
  return invert > 0.5 ? 1.0 - k : k;
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float m = maskOf(shapeAt(uv, grow));
  if (fillMode == 3) { fragColor = vec4(vec3(m), 1.0); return; }
  vec3 fill = fillMode == 0 ? fillColour : fillMode == 1 ? texture(iChannel1, uv).rgb : src.rgb;
  float fa = m * fillOpacity;
  // outline: the band between the grown shape and the shape
  float line = 0.0;
  if (outlineWidth > 0.0) line = clamp(maskOf(shapeAt(uv, grow + outlineWidth)) - m, 0.0, 1.0);
  vec3 bg = bgMode == 1 ? bgColour : src.rgb;
  float ba = bgMode == 0 ? 0.0 : 1.0;
  vec3 col = mix(bg * ba, fill, fa);
  float a = max(ba, fa);
  col = mix(col, outlineColour, line);
  a = max(a, line);
  // transparent background: colour is premultiplied-free (straight), so un-darken the soft edge
  if (bgMode == 0 && a > 0.0) col /= a;
  fragColor = vec4(col, a);
}
`,
  },
  {
    key: 'brightcontrast',
    label: 'Brightness / contrast',
    code: `${head}// The simple controls: brightness, contrast, saturation, and vibrance (boosts dull colours more than bright ones).
[expose, header("Brightness / contrast"), range(-1, 1), default(0)]
uniform float brightness;
[expose, range(-1, 1), default(0)]
uniform float contrast;
[expose, range(-1, 1), default(0), tooltip("-1 = grey")]
uniform float saturation;
[expose, range(-1, 1), default(0), tooltip("Like saturation, but leaves already colourful areas (and skin) mostly alone")]
uniform float vibrance;
${AMOUNT}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec3 c = src.rgb + brightness * 0.5;
  float k = contrast < 0.0 ? 1.0 + contrast : 1.0 / max(1.0 - contrast, 0.05);
  c = (c - 0.5) * k + 0.5;
  float l = luma709(c);
  c = mix(vec3(l), c, 1.0 + saturation);
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = mix(vec3(luma709(c)), c, 1.0 + vibrance * (1.0 - clamp(sat, 0.0, 1.0)));
  fragColor = vec4(mix(src.rgb, max(c, 0.0), amount), src.a);
}
`,
  },
];
