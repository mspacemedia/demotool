// Third batch of effects: blur and sharpen. Same shape as fx.ts: shader nodes with the input on iChannel0.
// Wide blurs read a mip level of the input (textureLod on iChannel0 makes the engine supply a mipmapped copy),
// so a 200 px blur costs about the same as a 5 px one.
import type { FxDef } from './fx';

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

/** Spiral (golden-angle) disc blur around uv: radius in pixels, reads the mip level that matches the tap spacing. */
const DISC_BLUR = `
const int TAPS = 32;
vec4 discBlur(vec2 uv, float radiusPx, float aspectStretch) {
  if (radiusPx < 0.5) return texture(iChannel0, uv);
  vec2 px = 1.0 / iResolution.xy;
  // taps sit about radius / 3.5 apart: average that many pixels per tap, so the result has no gaps
  float lod = max(0.0, log2(radiusPx / 3.5));
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float f = (float(i) + 0.5) / float(TAPS);
    float r = sqrt(f);
    float a = float(i) * 2.39996323;
    vec2 o = vec2(cos(a), sin(a)) * r * radiusPx;
    o.x *= aspectStretch;
    float w = exp(-r * r * 2.0); // Gaussian falloff across the disc
    acc += textureLod(iChannel0, uv + o * px, lod) * w;
    wsum += w;
  }
  return acc / wsum;
}
`;

export const GEN_FX: FxDef[] = [
  {
    key: 'blur',
    label: 'Blur (Gaussian, motion, tilt-shift, lens)',
    code: `${head}
[expose, header("Blur"), options("Gaussian", "Directional (motion)", "Tilt-shift (sharp band)", "Lens (sharp centre)")]
uniform int mode;
[expose, range(0, 200), default(12), tooltip("Blur radius in pixels at 1080p")]
uniform float radius;
[expose, range(0, 100), default(0), label("bass blur"), tooltip("Extra radius on the bass")]
uniform float bassBlur;
[expose, range(0, 1), default(1), tooltip("Mix with the sharp image")]
uniform float amount;
[expose, header("Direction"), range(-180, 180), default(0), unit("°"), tooltip("Directional: the direction of the streaks. Tilt-shift: the slant of the sharp band (0 = horizontal)")]
uniform float angle;
[expose, header("Focus"), range(0, 1), default(0.5), label("focus position"), tooltip("Tilt-shift: where the sharp band crosses the screen (0.5 = through the centre; at angle 0, 0 = bottom and 1 = top)")]
uniform float focusY;
[expose, range(0, 1), default(0.5, 0.5), label("focus centre"), tooltip("Lens: the sharp point")]
uniform vec2 focusCentre;
[expose, range(0, 1), default(0.12), label("focus size"), tooltip("Size of the sharp area")]
uniform float focusSize;
[expose, range(0.01, 1), default(0.3), tooltip("How gradually the blur sets in outside the sharp area")]
uniform float softness;
${DISC_BLUR}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float scale = iResolution.y / 1080.0;
  float r = (radius + bassBlur * uFFT.x) * scale;
  if (mode == 2) {
    // distance from a band through the screen, slanted by angle (measured in screen heights, so 45° looks 45°)
    float a = radians(angle);
    vec2 n = vec2(-sin(a), cos(a));
    vec2 q = (uv - 0.5) * vec2(iResolution.x / iResolution.y, 1.0);
    r *= smoothstep(focusSize, focusSize + softness, abs(dot(q, n) - (focusY - 0.5)));
  }
  if (mode == 3) {
    vec2 d = (uv - focusCentre) * vec2(iResolution.x / iResolution.y, 1.0);
    r *= smoothstep(focusSize, focusSize + softness, length(d));
  }
  vec4 blurred;
  if (mode == 1) {
    // line blur along the angle
    vec2 dir = vec2(cos(radians(angle)), sin(radians(angle))) / iResolution.xy;
    float lod = max(0.0, log2(r / 12.0));
    vec4 acc = vec4(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 24; i++) {
      float t = (float(i) + 0.5) / 24.0 * 2.0 - 1.0;
      float w = exp(-t * t * 2.0);
      acc += textureLod(iChannel0, uv + dir * t * r, lod) * w;
      wsum += w;
    }
    blurred = acc / wsum;
  } else {
    blurred = discBlur(uv, r, 1.0);
  }
  fragColor = mix(texture(iChannel0, uv), blurred, amount);
}
`,
  },
  {
    key: 'sharpen',
    label: 'Sharpen / clarity',
    code: `${head}
[expose, header("Sharpen"), options("Sharpen (fine detail)", "Clarity (local contrast)")]
uniform int mode;
[expose, range(0, 4), default(0.8)]
uniform float amount;
[expose, range(0.5, 8), default(1.5), tooltip("Detail size in pixels at 1080p. Clarity uses 10x this")]
uniform float radius;
[expose, range(0, 0.2), default(0.01), tooltip("Leave differences smaller than this alone (keeps noise and grain from being sharpened)")]
uniform float threshold;
[expose, range(0, 1), default(0.25), tooltip("Cap the change per pixel, so strong edges don't get bright / dark halos")]
uniform float limit;
[expose, toggle, default(1), label("luma only"), tooltip("Sharpen brightness only (no colour fringes)")]
uniform float lumaOnly;
${DISC_BLUR}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float r = radius * (mode == 1 ? 10.0 : 1.0) * iResolution.y / 1080.0;
  vec3 low = discBlur(uv, r, 1.0).rgb;
  vec3 detail = src.rgb - low;
  if (lumaOnly > 0.5) detail = vec3(dot(detail, vec3(0.2126, 0.7152, 0.0722)));
  // soft threshold, then limit
  detail = sign(detail) * max(abs(detail) - threshold, 0.0);
  detail = clamp(detail * amount, -limit, limit);
  fragColor = vec4(max(src.rgb + detail, 0.0), src.a);
}
`,
  },
];
