// Time effects (Phase 3): they read past frames of their input through historyAt(uv, framesAgo) (60 frames a
// second; the engine keeps and, after a jump, redraws them), and Datamosh is also a seek-safe simulation.
import type { FxDef } from './fx';

const head = `// Effect: input image on iChannel0. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

const LUM = `float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

/** Lucas-Kanade optical flow between the newest two history frames, in history pixels per frame. */
const FLOW = `
float L0(vec2 uv) { return lum(historyAt(uv, 0.0).rgb); }
float L1(vec2 uv) { return lum(historyAt(uv, 1.0).rgb); }
vec2 flowAt(vec2 uv, float win) {
  vec2 px = 1.0 / vec2(textureSize(uHistory, 0).xy);
  float h = max(1.0, win * 0.5); // derivative step in pixels: wider = stronger signal on smooth pictures
  float a = 0.0, b = 0.0, c = 0.0, bx = 0.0, by = 0.0;
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      vec2 p = uv + vec2(i, j) * win * px;
      float ix = (L0(p + vec2(px.x * h, 0.0)) - L0(p - vec2(px.x * h, 0.0))) / (2.0 * h);
      float iy = (L0(p + vec2(0.0, px.y * h)) - L0(p - vec2(0.0, px.y * h))) / (2.0 * h);
      float it = L0(p) - L1(p);
      a += ix * ix; b += ix * iy; c += iy * iy;
      bx -= ix * it; by -= iy * it;
    }
  float det = a * c - b * b;
  // flat or one-directional detail (the aperture problem) says nothing reliable
  if (det <= 1e-3 * (a + c) * (a + c) + 1e-16) return vec2(0.0);
  return vec2(c * bx - b * by, a * by - b * bx) / det;
}
`;

export const TIME_FX: FxDef[] = [
  {
    key: 'slitscan',
    label: 'Slit scan',
    code: `${head}// Each slice of the screen shows the picture from a different moment: moving things stretch and bend.
#pragma history frames(60) scale(0.5)
[expose, header("Slit scan"), options("Bottom to top", "Left to right", "From the centre (rings)", "At an angle"), label("direction")]
uniform int direction;
[expose, range(1, 59), default(40), label("delay"), tooltip("Frames between the newest and the oldest slice (60 = one second)")]
uniform float span;
[expose, range(-180, 180), default(30), unit("°"), tooltip("For the 'at an angle' direction")]
uniform float angle;
[expose, range(1, 32), default(1), tooltip("Repeat the delay ramp across the screen")]
uniform float bands;
[expose, toggle, default(0)]
uniform float reverse;
[expose, range(0, 1), default(1), tooltip("Mix with the live picture")]
uniform float amount;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float d = direction == 0 ? uv.y : direction == 1 ? uv.x : direction == 2 ? length(p) * 1.6 : dot(p, vec2(cos(radians(angle)), sin(radians(angle)))) + 0.5;
  d = clamp(d, 0.0, 1.0);
  if (reverse > 0.5) d = 1.0 - d;
  d = bands > 1.0 ? fract(d * bands) : d;
  vec4 src = texture(iChannel0, uv);
  fragColor = mix(src, historyAt(uv, d * span), amount);
}
`,
  },
  {
    key: 'timedisplace',
    label: 'Time displacement',
    code: `${head}// Every pixel is delayed by a map: bright = later. Use a picture or gradient on iChannel1, or the built-in
// noise, rings or gradient.
#pragma history frames(60) scale(0.5)
[expose, header("Delay map"), options("Map on iChannel1", "Noise (moving)", "Rings", "Vertical gradient"), label("map")]
uniform int mapMode;
[expose, range(0, 59), default(30), label("max delay"), tooltip("Frames of delay where the map is white (60 = one second)")]
uniform float maxDelay;
[expose, range(0.5, 20), default(3), label("map scale")]
uniform float mapScale;
[expose, range(0, 2), default(0.3), label("map speed")]
uniform float mapSpeed;
[expose, toggle, default(0)]
uniform float invert;
[expose, header("Music"), range(0, 59), default(0), label("bass delay"), tooltip("Extra delay on the bass")]
uniform float bassDelay;
[expose, toggle, default(0), label("show map")]
uniform float showMap;
${LUM}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float m;
  if (mapMode == 0) m = lum(texture(iChannel1, uv).rgb);
  else if (mapMode == 1) m = fbm(p * mapScale + vec2(0.0, iTime * mapSpeed));
  else if (mapMode == 2) m = 0.5 + 0.5 * sin(length(p) * mapScale * 6.0 - iTime * mapSpeed * 6.0);
  else m = fract(uv.y * max(1.0, mapScale * 0.5) + iTime * mapSpeed * 0.2);
  m = clamp(m, 0.0, 1.0);
  if (invert > 0.5) m = 1.0 - m;
  if (showMap > 0.5) { fragColor = vec4(vec3(m), 1.0); return; }
  fragColor = historyAt(uv, m * (maxDelay + bassDelay * uFFT.x));
}
`,
  },
  {
    key: 'echo',
    label: 'Motion blur / echo',
    code: `${head}// Smears movement over the last frames (motion blur), or leaves fading copies behind (echoes).
#pragma history frames(32) scale(0.5)
[expose, header("Echo"), options("Motion blur (smear)", "Echoes (copies)"), label("mode")]
uniform int mode;
[expose, range(1, 31), default(6), label("length"), tooltip("Frames to smear over, or the delay of the oldest echo")]
uniform float lengthFrames;
[expose, range(1, 8), default(4), tooltip("Echoes mode: how many copies")]
uniform float echoes;
[expose, range(0, 1), default(0.6), tooltip("How much fainter each older frame or copy is")]
uniform float decay;
[expose, options("Average", "Lighten", "Add"), label("blend")]
uniform int blendMode;
[expose, header("Music"), range(0, 31), default(0), label("bass length")]
uniform float bassLength;
[expose, range(0, 1), default(1), tooltip("Mix with the live picture")]
uniform float amount;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float L = clamp(lengthFrames + bassLength * uFFT.x, 1.0, 31.0);
  int n = mode == 0 ? int(L) : int(echoes);
  vec4 acc = src;
  float wsum = 1.0;
  vec4 mx = src;
  for (int i = 1; i <= 31; i++) {
    if (i > n) break;
    float k = mode == 0 ? float(i) : float(i) * L / float(n);
    float w = pow(1.0 - decay * 0.9, k / max(1.0, L / 4.0));
    vec4 h = historyAt(uv, k);
    acc += h * w;
    wsum += w;
    mx = max(mx, h * w);
  }
  vec4 res = blendMode == 0 ? acc / wsum : blendMode == 1 ? mx : min(acc, vec4(4.0));
  fragColor = mix(src, vec4(res.rgb, src.a), amount);
}
`,
  },
  {
    key: 'opticalflow',
    label: 'Optical flow',
    code: `${head}// Shows how the picture moves from frame to frame: as colours (direction = hue), or as a displacement map
// to wire into Displace by map.
#pragma history frames(3) scale(0.5)
[expose, header("Flow"), options("Colours (direction = hue)", "Displacement map (grey = still)", "Over the picture"), label("show")]
uniform int show;
[expose, range(1, 8), default(3), label("window"), tooltip("Area each estimate looks at: bigger = smoother, finds larger motion")]
uniform float win;
[expose, range(0.1, 10), default(2), tooltip("Brightness of the colours / strength of the map")]
uniform float gain;
${LUM}${FLOW}
vec3 hsv(float h, float s, float v) { return v * mix(vec3(1.0), clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0), s); }
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 f = flowAt(uv, win);
  float m = length(f);
  vec3 col = hsv(atan(f.y, f.x) / TAU, 1.0, clamp(m * gain * 0.25, 0.0, 1.0));
  if (show == 1) col = vec3(clamp(0.5 + f * gain * 0.05, 0.0, 1.0), 0.5);
  else if (show == 2) col = texture(iChannel0, uv).rgb * 0.5 + col;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    key: 'datamosh',
    label: 'Datamosh',
    code: `${head}// The broken-video look: while "mosh" is on, the picture freezes and its pixels are dragged along the motion
// of the live picture in blocks, like a video codec that lost its keyframes. Keyframe "mosh", or let kicks
// restart it. A simulation: seeking shows the same frames as playing.
#pragma simulate rate(60) scale(0.5)
#pragma history frames(4) scale(0.5)
[expose, header("Datamosh"), toggle, default(1), tooltip("On: freeze and drag. Off: the clean picture (a fresh keyframe)")]
uniform float mosh;
[expose, range(1, 64), default(16), label("block size"), tooltip("Motion moves in blocks this big (pixels at 1080p)")]
uniform float blockSize;
[expose, range(0, 4), default(1.5), tooltip("How far the motion drags the frozen picture")]
uniform float strength;
[expose, range(0, 0.3), default(0.03), tooltip("How much of the live picture bleeds through each frame")]
uniform float bleed;
[expose, range(1, 8), default(3), label("window"), tooltip("Area each motion estimate looks at")]
uniform float win;
[expose, header("Music"), toggle, default(0), label("restart on hits"), tooltip("Every kick shows a clean frame, and the moshing starts again from it")]
uniform float restartOnHits;
${LUM}${FLOW}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 cur = historyAt(uv, 0.0);
  if (iFrame == 0 || mosh < 0.5 || (restartOnHits > 0.5 && uHit > 0.97)) { fragColor = vec4(cur.rgb, 1.0); return; }
  float block = max(1.0, blockSize * iResolution.y / 1080.0);
  vec2 bc = (floor(fragCoord / block) + 0.5) * block / iResolution.xy;
  vec2 f = flowAt(bc, win);
  vec2 hpx = 1.0 / vec2(textureSize(uHistory, 0).xy);
  vec4 moved = texture(uPrev, uv - f * hpx * strength);
  fragColor = vec4(mix(moved.rgb, cur.rgb, bleed), 1.0);
}
`,
  },
];
