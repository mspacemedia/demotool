// Effects that read a Render 3D's extra outputs (render/passes3d.ts): depth of field, ambient occlusion,
// depth / height fog, velocity motion blur and object mattes. Adding one wires the Render 3D's pass to
// iChannel1 (and iChannel2) by itself; the picture arrives on iChannel0 as usual.
import type { FxDef } from './fx';

const head = (inputs: string) => `// Effect: picture on iChannel0, ${inputs}. Edit freely; [expose] uniforms are animatable.
#include "common"
#include "noise"
`;

/** what a Render 3D depth texel holds: r = distance from the camera plane, g = world height, a = 1 on objects */
const DEPTH_NOTE = `// depth: r = distance from the camera (scene units), g = world height, a = 1 on objects, 0 on the background
`;

export const DEPTH_FX: FxDef[] = [
  {
    key: 'dof',
    label: 'Depth of field (bokeh)',
    passes: { iChannel1: 'depth' },
    code: `${head("the Render 3D's depth on iChannel1")}${DEPTH_NOTE}
[expose, header("Focus"), range(0, 50), default(6), unit("units"), tooltip("Distance from the camera that is sharp")]
uniform float focus;
[expose, range(0.01, 20), default(2), unit("units"), tooltip("How far in front of and behind the focus distance things stay fairly sharp")]
uniform float range;
[expose, header("Blur"), range(0, 40), default(14), unit("px"), tooltip("Largest blur (pixels at 1080p)")]
uniform float maxBlur;
[expose, range(0, 1), default(1), tooltip("Blur things nearer than the focus too (0: only the distance blurs)")]
uniform float nearBlur;
[expose, range(0.3, 2), default(1), tooltip("Smaller steps: smoother bokeh, slower")]
uniform float quality;
[expose, range(0, 3), default(0), tooltip("Make the bright bokeh discs stand out")]
uniform float highlights;

const float GOLDEN = 2.39996323;

float cocAt(vec2 uv) {
  float d = texture(iChannel1, uv).r;
  float c = (d - focus) / range;
  c = c < 0.0 ? c * nearBlur : c;
  return clamp(abs(c), 0.0, 1.0) * maxBlur * iResolution.y / 1080.0;
}

vec3 tap(vec2 uv) {
  vec3 c = texture(iChannel0, uv).rgb;
  return c * (1.0 + highlights * smoothstep(0.7, 1.5, dot(c, vec3(0.333))));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 px = 1.0 / iResolution.xy;
  float centerDepth = texture(iChannel1, uv).r;
  float centerCoc = cocAt(uv);
  float maxR = maxBlur * iResolution.y / 1080.0;
  vec3 sum = tap(uv);
  float tot = 1.0;
  // golden-angle spiral, gathering samples whose own blur reaches this pixel
  float radScale = 0.5 / quality;
  float r = radScale;
  for (float ang = 0.0; r < maxR; ang += GOLDEN) {
    vec2 suv = uv + vec2(cos(ang), sin(ang)) * px * r;
    vec3 c = tap(suv);
    float sd = texture(iChannel1, suv).r;
    float sc = cocAt(suv);
    // a sharp thing behind this pixel can't blur over it
    if (sd > centerDepth) sc = clamp(sc, 0.0, centerCoc * 2.0);
    float m = smoothstep(r - 0.5, r + 0.5, sc);
    sum += mix(sum / tot, c, m);
    tot += 1.0;
    r += radScale / r;
    if (tot > 400.0) break;
  }
  vec3 col = sum / tot;
  col /= 1.0 + highlights * smoothstep(0.7, 1.5, dot(col, vec3(0.333))) * 0.5;
  fragColor = vec4(col, texture(iChannel0, uv).a);
}
`,
  },
  {
    key: 'ssao',
    label: 'Ambient occlusion (SSAO)',
    passes: { iChannel1: 'depth', iChannel2: 'normal' },
    code: `${head("the Render 3D's depth on iChannel1 and normals on iChannel2")}${DEPTH_NOTE}
[expose, range(0.02, 3), default(0.5), unit("units"), tooltip("How far around a point is searched for things that shade it")]
uniform float radius;
[expose, range(0, 4), default(1.2)]
uniform float strength;
[expose, range(0, 0.2), default(0.02), tooltip("Ignore tiny depth steps (stops flat surfaces from shading themselves)")]
uniform float bias;
[expose, range(5, 140), default(45), unit("°"), label("camera fov"), tooltip("Set to the camera's field of view")]
uniform float fov;
[expose, header("Look"), color, default(0, 0, 0)]
uniform vec3 shadowColour;
[expose, options("Off", "On"), default(0), label("show AO only")]
uniform int showAO;

// view-space position from a depth texel (the camera looks down -z)
vec3 viewPos(vec2 uv) {
  float d = texture(iChannel1, uv).r;
  float k = tan(radians(fov) * 0.5);
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc.x * k * iResolution.x / iResolution.y * d, ndc.y * k * d, -d);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec4 dt = texture(iChannel1, uv);
  if (dt.a < 0.5) { fragColor = showAO == 1 ? vec4(1.0) : src; return; }
  vec3 p = viewPos(uv);
  vec3 n = normalize(texture(iChannel2, uv).xyz * 2.0 - 1.0);
  float k = tan(radians(fov) * 0.5);
  // the search radius on screen shrinks with distance
  float rUv = radius / (dt.r * k * 2.0);
  float occ = 0.0;
  const int N = 24;
  float rot = hash21(fragCoord) * 6.2831853;
  for (int i = 0; i < N; i++) {
    float fi = float(i) + 0.5;
    float a = fi * 2.39996323 + rot;
    float rr = sqrt(fi / float(N));
    vec2 suv = uv + vec2(cos(a) * iResolution.y / iResolution.x, sin(a)) * rUv * rr;
    if (texture(iChannel1, suv).a < 0.5) continue;
    vec3 v = viewPos(suv) - p;
    float dist = length(v);
    float facing = max(dot(n, v / max(dist, 1e-4)) - bias, 0.0);
    // full weight within the radius, fading for things much farther in front (no dark halos around far objects)
    occ += facing * smoothstep(0.0, 1.0, radius / max(dist, 1e-4) - 0.5);
  }
  float ao = clamp(1.0 - strength * occ / float(N), 0.0, 1.0);
  if (showAO == 1) { fragColor = vec4(vec3(ao), 1.0); return; }
  fragColor = vec4(mix(shadowColour, src.rgb, ao), src.a);
}
`,
  },
  {
    key: 'depthfog',
    label: 'Depth / height fog',
    passes: { iChannel1: 'depth' },
    code: `${head("the Render 3D's depth on iChannel1")}${DEPTH_NOTE}
[expose, header("Fog"), color, default(0.55, 0.6, 0.7)]
uniform vec3 fogColour;
[expose, range(0, 1), default(0.08), tooltip("How fast the fog thickens with distance")]
uniform float density;
[expose, range(0, 50), default(2), unit("units"), tooltip("No fog nearer than this")]
uniform float start;
[expose, range(0, 1), default(1), tooltip("Fog over the background (where no object is)")]
uniform float background;
[expose, header("Height"), range(0, 2), default(0), tooltip("Fog thins out above the base height (0 = the same at every height)")]
uniform float heightFalloff;
[expose, range(-20, 20), default(0), unit("units"), label("base height")]
uniform float baseHeight;
[expose, header("Drift"), range(0, 1), default(0), tooltip("Patchy fog: noise in the density")]
uniform float patchiness;
[expose, range(0, 2), default(0.2)]
uniform float driftSpeed;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  vec4 dt = texture(iChannel1, uv);
  float f;
  if (dt.a < 0.5) f = background;
  else {
    float d = max(dt.r - start, 0.0);
    float h = exp(-heightFalloff * max(dt.g - baseHeight, 0.0));
    float n = 1.0 + patchiness * (vnoise(vec2(uv.x * 4.0 + iTime * driftSpeed, uv.y * 4.0 + dt.r * 0.1)) * 2.0 - 1.0);
    f = 1.0 - exp(-density * d * h * max(n, 0.0));
  }
  fragColor = vec4(mix(src.rgb, fogColour, clamp(f, 0.0, 1.0)), src.a);
}
`,
  },
  {
    key: 'velocityblur',
    label: 'Motion blur (velocity)',
    passes: { iChannel1: 'motion' },
    code: `${head("the Render 3D's motion on iChannel1")}// motion: rg = how far each pixel moves on screen per second (in picture widths / heights)

[expose, range(0, 360), default(180), unit("°"), label("shutter angle"), tooltip("180° = the shutter is open half of each frame (film look); 360° = all of it")]
uniform float shutter;
[expose, range(24, 120), default(60), unit("fps"), tooltip("Frame rate the shutter is measured against")]
uniform float fps;
[expose, range(0, 0.2), default(0.05), tooltip("Longest streak, as a part of the picture")]
uniform float maxLength;
[expose, range(4, 32), default(12), step(1)]
uniform float samples;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float k = (shutter / 360.0) / fps;
  vec2 v = texture(iChannel1, uv).rg * k;
  // a moving thing's streak reaches past its edge: take the fastest motion close by
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    for (float r = 0.25; r <= 1.0; r += 0.375) {
      vec2 vn = texture(iChannel1, uv + vec2(cos(a), sin(a)) * maxLength * r * vec2(iResolution.y / iResolution.x, 1.0)).rg * k;
      if (dot(vn, vn) > dot(v, v) * 1.5) v = mix(v, vn, 0.5);
    }
  }
  float len = length(v);
  if (len > maxLength) v *= maxLength / len;
  vec4 src = texture(iChannel0, uv);
  if (len < 1e-5) { fragColor = src; return; }
  vec3 sum = vec3(0.0);
  int n = int(samples);
  float j = hash21(fragCoord) - 0.5;
  for (int i = 0; i < 32; i++) {
    if (i >= n) break;
    float t = (float(i) + 0.5 + j) / float(n) - 0.5;
    sum += texture(iChannel0, uv + v * t).rgb;
  }
  fragColor = vec4(sum / float(n), src.a);
}
`,
  },
  {
    key: 'objectmatte',
    label: 'Object matte',
    passes: { iChannel1: 'id' },
    code: `${head("the Render 3D's object IDs on iChannel1")}// id: r = matte ID / 255 (each 3D object's "matte ID" param; 0 = background)
#define KEEP_ALPHA

[expose, header("Pick"), range(0, 255), default(1), step(1), label("matte ID"), tooltip("Keep objects with this ID…")]
uniform int matteId;
[expose, range(0, 255), default(1), step(1), label("up to ID"), tooltip("…up to this one (set it lower than matte ID to pick just one)")]
uniform int lastId;
[expose, options("Off", "On"), default(0), tooltip("Keep everything except the picked objects")]
uniform int invert;
[expose, header("Output"), options("Cut out (alpha)", "Mask (white on black)", "Dim the rest", "Tint the picked"), label("output")]
uniform int mode;
[expose, range(0, 1), default(0.25), tooltip("Brightness of what isn't picked (Dim the rest)")]
uniform float dim;
[expose, color, default(1, 0.3, 0.2), tooltip("Tint the picked")]
uniform vec3 tint;
[expose, range(0, 4), default(1), unit("px"), tooltip("Smooth the matte's edge")]
uniform float softness;

float picked(vec2 uv) {
  int id = int(floor(texture(iChannel1, uv).r * 255.0 + 0.5));
  int hi = max(lastId, matteId);
  float k = id > 0 && id >= matteId && id <= hi ? 1.0 : 0.0;
  return invert == 1 ? 1.0 - k : k;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture(iChannel0, uv);
  float m = picked(uv);
  if (softness > 0.0) {
    vec2 px = softness / iResolution.xy;
    float s = m * 4.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      s += picked(uv + vec2(cos(a), sin(a)) * px);
    }
    m = s / 12.0;
  }
  if (mode == 0) fragColor = vec4(src.rgb * m, src.a * m);
  else if (mode == 1) fragColor = vec4(vec3(m), 1.0);
  else if (mode == 2) fragColor = vec4(src.rgb * mix(dim, 1.0, m), src.a);
  else fragColor = vec4(mix(src.rgb, src.rgb * tint, m), src.a);
}
`,
  },
  // Bloom from the Render 3D's emission only: glowing materials, particles and lines, not every bright pixel
  { key: 'bloomEmission', label: 'Selective bloom (emission)', nodeType: 'bloom', passes: { emission: 'emission' }, params: { threshold: [0] } },
];
