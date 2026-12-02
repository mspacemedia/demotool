// Vertex deform presets for meshes, text and models. Each is `vec3 deform(vec3 p, vec3 n)` in object space;
// every [expose] uniform becomes an animatable / modulatable param.
import { DEFAULT_DEFORM } from './deformCode';

export interface DeformPreset {
  key: string;
  label: string;
  code: string;
}

const head = (title: string) => `// Vertex deform: ${title}. p = object-space position, n = normal. Return the new position.
// Available: uTime, uLocalTime, uBeat, uFFT (bass, low-mid, high-mid, treble).
#include "common"
#include "noise"
`;

export const DEFORM_PRESETS: DeformPreset[] = [
  { key: 'twistnoise', label: 'Twist + noise (default)', code: DEFAULT_DEFORM },
  {
    key: 'wave',
    label: 'Sine wave / flag',
    code: `${head('travelling sine wave')}
[expose, header("Wave"), range(0, 1), default(0.15)]
uniform float amplitude;
[expose, range(0, 20), default(4)]
uniform float frequency;
[expose, range(-10, 10), default(3)]
uniform float speed;
[expose, options("Along X", "Along Y", "Along Z"), tooltip("The axis the wave travels along")]
uniform int axis;
[expose, options("Push Y", "Push Z", "Along normal")]
uniform int direction;
[expose, range(0, 2), default(0.5), tooltip("Bass adds amplitude")]
uniform float bass;

vec3 deform(vec3 p, vec3 n) {
  float s = axis == 0 ? p.x : axis == 1 ? p.y : p.z;
  float w = sin(s * frequency - uTime * speed) * amplitude * (1.0 + uFFT.x * bass);
  if (direction == 0) p.y += w;
  else if (direction == 1) p.z += w;
  else p += n * w;
  return p;
}
`,
  },
  {
    key: 'ripple',
    label: 'Ripple (radial)',
    code: `${head('rings spreading from the centre')}
[expose, header("Ripple"), range(0, 1), default(0.12)]
uniform float amplitude;
[expose, range(0, 40), default(10)]
uniform float frequency;
[expose, range(-20, 20), default(6)]
uniform float speed;
[expose, range(0, 5), default(1), tooltip("Ripples fade with distance")]
uniform float falloff;
[expose, range(-2, 2), default(0, 0), tooltip("Ripple centre (x, z)")]
uniform vec2 center;
[expose, toggle, default(0), tooltip("Start a new ripple on every beat")]
uniform float onBeat;

vec3 deform(vec3 p, vec3 n) {
  float r = length(p.xz - center);
  float phase = onBeat > 0.5 ? r * frequency - fract(uBeat) * abs(speed) * 2.0 : r * frequency - uTime * speed;
  float env = exp(-r * falloff);
  if (onBeat > 0.5) env *= 1.0 - fract(uBeat);
  p.y += sin(phase) * amplitude * env;
  return p;
}
`,
  },
  {
    key: 'explode',
    label: 'Beat explode',
    code: `${head('vertices burst out along their normals on every beat')}
[expose, header("Explode"), options("Every beat (grid)", "Hits (detected kicks)", "Bass level", "Off (hold only)"), tooltip("What makes it burst: the beat grid, the detected hits (Timeline > Hits threshold), the bass level, or nothing")]
uniform int trigger;
[expose, range(0, 2), default(0.4)]
uniform float amount;
[expose, range(1, 12), default(4), tooltip("How fast the burst snaps back")]
uniform float decay;
[expose, range(0, 1), default(0.6), tooltip("Per-vertex randomness")]
uniform float jitter;
[expose, range(0, 2), default(0.5), tooltip("Bass adds to the burst")]
uniform float bass;
[expose, range(0, 1), default(0), tooltip("Constant explosion (0 = beat only)")]
uniform float hold;

vec3 deform(vec3 p, vec3 n) {
  float k = trigger == 0 ? pow(1.0 - fract(uBeat), decay) : trigger == 1 ? pow(uHit, decay * 0.25) : trigger == 2 ? uFFT.x : 0.0;
  float rnd = mix(1.0, hash11(dot(floor(p * 20.0), vec3(1.0, 57.0, 113.0))) * 2.0, jitter);
  return p + n * (k + hold + uFFT.x * bass) * amount * rnd;
}
`,
  },
  {
    key: 'spherize',
    label: 'Spherize / morph',
    code: `${head('morph any shape towards a sphere')}
[expose, header("Spherize"), range(0, 1), default(0.5), tooltip("0 = original shape, 1 = sphere")]
uniform float amount;
[expose, range(0.1, 3), default(0.7)]
uniform float radius;
[expose, range(0, 1), default(0), tooltip("Morph back and forth on the beat")]
uniform float beatMorph;

vec3 deform(vec3 p, vec3 n) {
  float a = clamp(amount + beatMorph * (0.5 + 0.5 * sin(uBeat * 3.14159)), 0.0, 1.0);
  vec3 s = length(p) > 1e-5 ? normalize(p) * radius : p;
  return mix(p, s, a);
}
`,
  },
  {
    key: 'bend',
    label: 'Bend',
    code: `${head('bend around the Z axis')}
[expose, header("Bend"), range(-360, 360), default(90), tooltip("Total bend in degrees over the bend length")]
uniform float angle;
[expose, range(0.2, 5), default(2), tooltip("Length of the bent part along X")]
uniform float bendLength;
[expose, range(0, 4), default(0), tooltip("Swing the bend back and forth")]
uniform float swing;

vec3 deform(vec3 p, vec3 n) {
  float a = radians(angle) * (1.0 + swing * sin(uTime * 2.0) * 0.5);
  if (abs(a) < 1e-4) return p;
  float r = bendLength / a;            // radius of the bend circle
  float th = p.x / bendLength * a;
  float c = cos(th), s = sin(th);
  return vec3(s * (r - p.y), r - c * (r - p.y), p.z);
}
`,
  },
  {
    key: 'bounce',
    label: 'Squash & stretch bounce',
    code: `${head('cartoon squash and stretch on the beat')}
[expose, header("Bounce"), range(0, 1), default(0.35)]
uniform float squash;
[expose, range(0, 2), default(0.5), tooltip("Hop height")]
uniform float hop;
[expose, range(0.25, 4), default(1), tooltip("Bounces per beat")]
uniform float rate;
[expose, range(-1, 1), default(0), tooltip("Taper: narrower at the top (+) or bottom (-)")]
uniform float taper;

vec3 deform(vec3 p, vec3 n) {
  float f = fract(uBeat * rate);
  float up = 4.0 * f * (1.0 - f);                 // 0 at the beat, 1 mid-air
  float sq = 1.0 - squash * (1.0 - up) * 0.6;     // squash at the impact
  float st = 1.0 / sqrt(max(sq, 0.05));           // keep volume
  p.y *= sq;
  p.xz *= st * (1.0 - taper * p.y * 0.5);
  p.y += up * hop;
  return p;
}
`,
  },
  {
    key: 'melt',
    label: 'Melt',
    code: `${head('drips and sags downwards')}
[expose, header("Melt"), range(0, 1), default(0.5)]
uniform float amount;
[expose, range(-2, 2), default(-0.5), tooltip("Floor height the shape melts onto")]
uniform float floorY;
[expose, range(0.5, 10), default(3)]
uniform float dripScale;
[expose, range(0, 2), default(0.6)]
uniform float spread;

vec3 deform(vec3 p, vec3 n) {
  float drip = vnoise3(vec3(p.xz * dripScale, 0.0) + uTime * 0.2);
  float sag = amount * (0.4 + drip);
  float y = mix(p.y, floorY, clamp(sag * (p.y - floorY) * 0.6, 0.0, 1.0));
  float puddle = smoothstep(0.3, 0.0, y - floorY) * amount;
  p.xz *= 1.0 + puddle * spread;
  p.y = max(y, floorY);
  return p;
}
`,
  },
  {
    key: 'slices',
    label: 'Glitch slices',
    code: `${head('horizontal slices jump sideways')}
[expose, header("Glitch"), range(0, 1), default(0.25)]
uniform float amount;
[expose, range(2, 60), default(14)]
uniform float slices;
[expose, range(1, 30), default(8), tooltip("Glitch changes per second")]
uniform float rate;
[expose, range(0, 1), default(0.5), tooltip("Share of slices that move")]
uniform float density;
[expose, range(0, 2), default(1), tooltip("Treble triggers more glitches")]
uniform float treble;

vec3 deform(vec3 p, vec3 n) {
  float band = floor(p.y * slices);
  float step_ = floor(uTime * rate);
  float h = hash21(vec2(band, step_));
  float on = step(1.0 - clamp(density + uFFT.w * treble * 0.5, 0.0, 1.0), h);
  p.x += (hash21(vec2(band, step_ + 7.0)) - 0.5) * 2.0 * amount * on;
  return p;
}
`,
  },
  {
    key: 'spikes',
    label: 'Audio spikes',
    code: `${head('spikes along the normals driven by the music')}
[expose, header("Spikes"), range(0, 1), default(0.25)]
uniform float height;
[expose, range(1, 30), default(10)]
uniform float density;
[expose, range(1, 16), default(6), tooltip("Sharper spikes")]
uniform float sharpness;
[expose, range(0, 4), default(1.5)]
uniform float audio;
[expose, range(0, 3), default(0.3)]
uniform float speed;

vec3 deform(vec3 p, vec3 n) {
  float s = pow(vnoise3(p * density + uTime * speed), sharpness);
  float a = height * (0.3 + dot(uFFT, vec4(0.4, 0.3, 0.2, 0.1)) * audio);
  return p + n * s * a * 4.0;
}
`,
  },
  {
    key: 'equalizer',
    label: 'Audio terrain (use a Plane)',
    code: `${head('a plane becomes a spectrum terrain')}
[expose, header("Terrain"), range(0, 2), default(0.6)]
uniform float height;
[expose, range(0.5, 10), default(3)]
uniform float scale;
[expose, range(-5, 5), default(1), tooltip("Scroll speed")]
uniform float scroll;
[expose, range(0, 1), default(0.3), tooltip("Base noise when the music is quiet")]
uniform float base;

vec3 deform(vec3 p, vec3 n) {
  vec2 q = p.xy * scale + vec2(0.0, uTime * scroll);
  float h = fbm(q) * base;
  h += uFFT.x * smoothstep(0.6, 0.0, abs(p.x + 0.6)) + uFFT.y * smoothstep(0.6, 0.0, abs(p.x + 0.2));
  h += uFFT.z * smoothstep(0.6, 0.0, abs(p.x - 0.2)) + uFFT.w * smoothstep(0.6, 0.0, abs(p.x - 0.6));
  p.z += h * height * (0.5 + vnoise(q * 2.0));
  return p;
}
`,
  },
  {
    key: 'jelly',
    label: 'Jelly wobble',
    code: `${head('soft wobble that reacts to the bass')}
[expose, header("Jelly"), range(0, 0.5), default(0.08)]
uniform float wobble;
[expose, range(0, 20), default(5)]
uniform float frequency;
[expose, range(0, 20), default(6)]
uniform float speed;
[expose, range(0, 3), default(1)]
uniform float bass;

vec3 deform(vec3 p, vec3 n) {
  float k = wobble * (1.0 + uFFT.x * bass * 2.0);
  p.x += sin(p.y * frequency + uTime * speed) * k;
  p.z += cos(p.y * frequency * 0.9 + uTime * speed * 1.1) * k;
  p.y += sin(p.x * frequency * 0.7 + uTime * speed * 0.8) * k * 0.5;
  return p;
}
`,
  },
  {
    key: 'voxel',
    label: 'Voxelize / low-res',
    code: `${head('snap vertices to a grid')}
[expose, header("Voxel"), range(0.01, 0.5), default(0.1), label("grid size")]
uniform float grid;
[expose, range(0, 1), default(1)]
uniform float amount;
[expose, range(0, 1), default(0), tooltip("Grid gets coarser on the beat")]
uniform float beatPulse;

vec3 deform(vec3 p, vec3 n) {
  float g = grid * (1.0 + beatPulse * pow(1.0 - fract(uBeat), 3.0) * 2.0);
  return mix(p, floor(p / g + 0.5) * g, amount);
}
`,
  },
  {
    key: 'spiral',
    label: 'Tornado spiral',
    code: `${head('spins faster towards the top and flares out')}
[expose, header("Tornado"), range(-20, 20), default(4), tooltip("Spin speed")]
uniform float spin;
[expose, range(0, 1440), default(180), tooltip("Extra twist per unit of height (degrees)")]
uniform float twist;
[expose, range(0, 2), default(0.4), tooltip("Widen towards the top")]
uniform float flare;

vec3 deform(vec3 p, vec3 n) {
  float a = uTime * spin * (0.5 + max(p.y, 0.0)) + radians(twist) * p.y;
  p.xz = rot(a) * p.xz * (1.0 + flare * max(p.y, 0.0));
  return p;
}
`,
  },
];

export const deformPresetByKey = (key: string) => DEFORM_PRESETS.find((p) => p.key === key);
