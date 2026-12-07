// Effectors (Cavalry's behaviours): nodes that move, turn, scale, fade, tint and time-shift the copies of a
// Duplicator (or the shapes of a Group 2D), each copy by its own amount. An effector computes a value per copy
// (noise, an oscillator, random, a staggered ramp, steps, the music…), and the value scales the effector's
// amounts. Its weight comes from its strength, an optional Field (falloff) and a ramp over the copy index.
// Several effectors stack in wire order. Everything is a pure function of time, so seeking stays exact.
import { fieldWeight, noise3, type Field } from '../fields';
import type { ParamValues } from '../project';
import { DEG, hash01 } from './geom';

export const EFFECT_MODES = ['Add (offset)', 'Set (blend to the values)'];
export const WAVES = ['Sine', 'Triangle', 'Saw', 'Square'];
export const STAGGER_ORDERS = ['First to last', 'Last to first', 'From the middle copy out', 'From the ends in', 'Random', 'Out from a point', 'In towards a point'];
export const EASES = ['Linear', 'Ease out', 'Ease in', 'Ease in-out', 'Back (overshoot)', 'Elastic', 'Bounce'];
export const NOISE_BY = ['Position', 'Copy number'];
export const BEAT_EVERY = ['Beat', '2 beats', 'Bar', 'Half beat'];

/** Effector node types (port type "effector"). */
export const EFFECTOR_TYPES = new Set(['effNoise', 'effOscillator', 'effRandom', 'effStagger', 'effStep', 'effLookAt', 'effSpring', 'effSpectrum', 'effBeat', 'effSignal']);

/** Value channels: what each part of the value drives. */
export const CH = { x: 0, y: 1, rot: 2, scale: 3, opacity: 4, tint: 5, time: 6 } as const;

/** A copy as effectors see and change it (position in the parent's space, before its own shape transform). */
export interface CopyState {
  i: number;
  n: number;
  /** 0 for the first copy, 1 for the last */
  u: number;
  x: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
  opacity: number;
  tint: [number, number, number] | null;
  tintAmount: number;
  /** seconds added to the copy's time (its shapes are drawn as they are this much later) */
  dt: number;
  /** where the copy is in Render 2D space (for fields and noise) */
  wx: number;
  wy: number;
}

export interface Effector {
  type: string;
  mode: number;
  strength: number;
  move: [number, number];
  turn: number;
  scale: [number, number];
  fade: number;
  tint: [number, number, number];
  tintAmount: number;
  timeShift: number;
  /** weight at the copy's world position (1 without a field) */
  falloff: ((x: number, y: number) => number) | null;
  ramp: [number, number];
  /** the driving value of channel ch for this copy */
  value(c: CopyState, ch: number): number;
  /** Look At: sets the turn itself */
  aim?: { x: number; y: number; offset: number };
}

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vn = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

export function wave(kind: number, phase: number): number {
  const f = phase - Math.floor(phase);
  switch (kind) {
    case 1:
      return 1 - 4 * Math.abs(f - 0.5); // triangle, starts at -1
    case 2:
      return f * 2 - 1;
    case 3:
      return f < 0.5 ? 1 : -1;
    default:
      return Math.sin(f * Math.PI * 2);
  }
}

/** Easing curves 0..1 -> 0..1 (back and elastic overshoot). */
export function ease(kind: number, x: number): number {
  x = Math.min(1, Math.max(0, x));
  switch (kind) {
    case 1:
      return 1 - (1 - x) ** 3;
    case 2:
      return x ** 3;
    case 3:
      return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
    case 4: {
      const c1 = 1.70158, c3 = c1 + 1;
      return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
    }
    case 5:
      return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    case 6: {
      const n1 = 7.5625, d1 = 2.75;
      if (x < 1 / d1) return n1 * x * x;
      if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
      if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
      return n1 * (x -= 2.625 / d1) * x + 0.984375;
    }
    default:
      return x;
  }
}

/** Where a copy comes in a stagger order (0 = first, 1 = last). The point orders go by distance on screen. */
export function staggerRank(order: number, i: number, n: number, seed: number, spot?: { wx: number; wy: number; ox: number; oy: number; reach: number }): number {
  const u = n > 1 ? i / (n - 1) : 0;
  if ((order === 5 || order === 6) && spot) {
    const d = Math.min(1, Math.hypot(spot.wx - spot.ox, spot.wy - spot.oy) / Math.max(1, spot.reach));
    return order === 5 ? d : 1 - d;
  }
  switch (order) {
    case 1:
      return 1 - u;
    case 2:
      return Math.abs(u - 0.5) * 2;
    case 3:
      return 1 - Math.abs(u - 0.5) * 2;
    case 4:
      return hash01(i, 21, seed);
    default:
      return u;
  }
}

/** What else an effector can read: the frame, a wired field, a signal, the spectrum, an effector to smooth. */
export interface EffectorEnv {
  /** scene time (s) */
  t: number;
  beat: number;
  beatsPerBar: number;
  field?: Field | null;
  /** the wired signal's value `delay` seconds ago (0 without a signal) */
  signal?: (delay: number) => number;
  /** music level in a frequency range at this frame, 0..1 */
  spectrum?: (lo: number, hi: number) => number;
  /** the effector wired into a Spring, as it was `ago` seconds ago */
  inner?: (ago: number) => Effector | null;
}

function base(type: string, p: ParamValues, env: EffectorEnv): Omit<Effector, 'value'> {
  const field = env.field;
  const unit = Math.max(1e-3, f1(p, 'fieldScale', 100));
  const ramp = vn(p, 'ramp', [1, 1]);
  return {
    type,
    mode: Math.round(f1(p, 'mode')),
    strength: f1(p, 'strength', 1),
    move: vn(p, 'move', [0, 0]) as [number, number],
    turn: f1(p, 'turn') * DEG,
    scale: vn(p, 'scaleBy', [0, 0]) as [number, number],
    fade: f1(p, 'fade'),
    tint: vn(p, 'tint', [1, 1, 1]) as [number, number, number],
    tintAmount: f1(p, 'tintAmount'),
    timeShift: f1(p, 'timeShift'),
    // the field's own strength and invert apply too; its units are this many reference pixels
    falloff: field ? (x, y) => fieldWeight(field, x / unit, y / unit, 0) : null,
    ramp: [ramp[0], ramp[1]],
  };
}

/** An effector node's effect at one moment. */
export function makeEffector(type: string, p: ParamValues, env: EffectorEnv): Effector {
  const b = base(type, p, env);
  const t = env.t;
  const seed = Math.round(f1(p, 'seed', 1));
  switch (type) {
    case 'effNoise': {
      const size = Math.max(1, f1(p, 'noiseSize', 300));
      const speed = f1(p, 'noiseSpeed', 0.5);
      const byIndex = Math.round(f1(p, 'noiseBy')) === 1;
      const z = t * speed + seed * 7.31;
      return {
        ...b,
        value: (c, ch) => {
          const o = ch * 19.17;
          const v = byIndex ? noise3(c.i * (100 / size) + o, o * 0.71, z) : noise3(c.wx / size + o, c.wy / size - o * 0.53, z);
          return v * 2 - 1;
        },
      };
    }
    case 'effOscillator': {
      const freq = f1(p, 'frequency', 0.5);
      const step = f1(p, 'phaseStep', 0.1);
      const w = Math.round(f1(p, 'wave'));
      const circular = f1(p, 'circular') >= 0.5;
      const phase0 = t * freq + f1(p, 'phase');
      return { ...b, value: (c, ch) => wave(w, phase0 - c.i * step + (circular && ch === CH.y ? 0.25 : 0)) };
    }
    case 'effRandom': {
      const rate = f1(p, 'changeRate');
      const k = rate > 0 ? t * rate : 0;
      const k0 = Math.floor(k), f = k - k0;
      const s = f * f * (3 - 2 * f);
      const positive = f1(p, 'positive') >= 0.5;
      return {
        ...b,
        value: (c, ch) => {
          const a = hash01(c.i, ch + 40, seed + k0 * 977), bb = hash01(c.i, ch + 40, seed + (k0 + 1) * 977);
          const v = a + (bb - a) * s;
          return positive ? v : v * 2 - 1;
        },
      };
    }
    case 'effStagger': {
      const start = f1(p, 'start');
      const dur = Math.max(1e-3, f1(p, 'duration', 0.6));
      const spread = f1(p, 'spread', 1.5);
      const order = Math.round(f1(p, 'order'));
      const easing = Math.round(f1(p, 'ease', 4));
      const out = f1(p, 'outro') >= 0.5;
      const outStart = f1(p, 'outroStart', 4);
      const origin = vn(p, 'origin', [0, 0]);
      const reach = f1(p, 'reach', 600);
      return {
        ...b,
        // 1 before the copy's turn, falling to 0 as it arrives (so amounts say where copies come in from)
        value: (c) => {
          const delay = staggerRank(order, c.i, c.n, seed, { wx: c.wx, wy: c.wy, ox: origin[0], oy: origin[1], reach }) * spread;
          let v = 1 - ease(easing, (t - start - delay) / dur);
          if (out) v += ease(easing === 4 ? 2 : easing, (t - outStart - delay) / dur);
          return v;
        },
      };
    }
    case 'effStep': {
      const vals = vn(p, 'values', [0, 1, 0.5, -1]);
      const steps = Math.max(1, Math.min(4, Math.round(f1(p, 'steps', 2))));
      const every = Math.max(1, Math.round(f1(p, 'every', 1)));
      const shift = Math.round(f1(p, 'stepShift'));
      return { ...b, value: (c) => vals[(((Math.floor(c.i / every) + shift) % steps) + steps) % steps] };
    }
    case 'effLookAt': {
      const target = vn(p, 'target', [0, 0]);
      return { ...b, value: () => 1, aim: { x: target[0], y: target[1], offset: f1(p, 'aimOffset') * DEG } };
    }
    case 'effSpectrum': {
      const lo = Math.max(10, f1(p, 'lowHz', 40)), hi = Math.max(lo + 1, f1(p, 'highHz', 8000));
      const gain = f1(p, 'gain', 1.5);
      const cache = new Map<number, number>();
      return {
        ...b,
        // copies cover the range on a log scale: the first one the bass, the last one the treble
        value: (c) => {
          const n = Math.max(1, c.n);
          let v = cache.get(c.i);
          if (v === undefined) {
            const a = lo * (hi / lo) ** (c.i / n), z = lo * (hi / lo) ** ((c.i + 1) / n);
            v = Math.min(1, (env.spectrum?.(a, z) ?? 0) * gain);
            cache.set(c.i, v);
          }
          return v;
        },
      };
    }
    case 'effBeat': {
      const every = [1, 2, env.beatsPerBar || 4, 0.5][Math.round(f1(p, 'beatEvery'))] ?? 1;
      const decay = Math.max(0.1, f1(p, 'decay', 3));
      const ripple = f1(p, 'ripple', 0.5);
      return {
        ...b,
        value: (c) => {
          const ph = env.beat / every - c.u * ripple;
          const f = ph - Math.floor(ph);
          return Math.pow(1 - f, decay);
        },
      };
    }
    case 'effSignal': {
      const delay = f1(p, 'copyDelay');
      const cache = new Map<number, number>();
      return {
        ...b,
        value: (c) => {
          // delays are quantised to frames, so many copies share a few lookups
          const d = Math.round(c.i * delay * 60) / 60;
          let v = cache.get(d);
          if (v === undefined) cache.set(d, (v = env.signal?.(d) ?? 0));
          return v;
        },
      };
    }
    case 'effSpring':
      return springEffector(b, p, env);
  }
  return { ...b, value: () => 0 };
}

/** Samples of the spring's response: weights for the inner effector's value at past times (they sum to 1). */
export function springKernel(stiffness: number, damping: number, samples = 48): { ago: number; w: number }[] {
  const omega = Math.max(0.5, stiffness);
  const zeta = Math.max(0.05, damping);
  // long enough for the motion to settle: ~ 5 time constants
  const window = Math.min(4, 5 / (zeta * omega));
  const wd = omega * Math.sqrt(Math.max(1e-4, 1 - zeta * zeta));
  const out: { ago: number; w: number }[] = [];
  let sum = 0;
  for (let k = 0; k < samples; k++) {
    const tau = (k / (samples - 1)) * window;
    // impulse response of a damped spring (critically / over-damped: no sine term)
    const h = zeta < 1 ? Math.exp(-zeta * omega * tau) * Math.sin(wd * tau) : tau * Math.exp(-omega * tau);
    const w = h * (k === 0 || k === samples - 1 ? 0.5 : 1);
    out.push({ ago: tau, w });
    sum += w;
  }
  for (const o of out) o.w /= sum || 1;
  return out;
}

/** Spring: the wired effector's values, followed by a damped spring (lag, overshoot, wobble). */
function springEffector(b: Omit<Effector, 'value'>, p: ParamValues, env: EffectorEnv): Effector {
  const now = env.inner?.(0) ?? null;
  if (!now) return { ...b, value: () => 0 };
  const kernel = springKernel(f1(p, 'stiffness', 12), f1(p, 'damping', 0.35));
  const past = kernel.map((k) => ({ w: k.w, e: k.ago === 0 ? now : env.inner!(k.ago) }));
  // the inner effector's own amounts, weight and mode; the spring only smooths its value over time
  return {
    ...now,
    type: 'effSpring',
    strength: now.strength * b.strength,
    value: (c, ch) => {
      let v = 0;
      for (const s of past) if (s.e) v += s.w * s.e.value(c, ch);
      return v;
    },
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Apply effectors in order to a copy (changes it in place). */
export function applyEffectors(c: CopyState, effectors: Effector[]): void {
  for (const e of effectors) {
    let w = e.strength * (e.ramp[0] + (e.ramp[1] - e.ramp[0]) * c.u);
    if (e.falloff) w *= e.falloff(c.wx, c.wy);
    if (w === 0) continue;
    if (e.aim) {
      const want = Math.atan2(e.aim.y - c.wy, e.aim.x - c.wx) + e.aim.offset;
      let d = want - c.rot;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      c.rot += d * clamp01(w);
      continue;
    }
    const v = (ch: number) => e.value(c, ch);
    if (e.mode === 1) {
      // Set: blend towards the effector's values
      const k = clamp01(w);
      if (e.move[0] || e.move[1]) {
        c.x += (e.move[0] * v(CH.x) - c.x) * k;
        c.y += (e.move[1] * v(CH.y) - c.y) * k;
      }
      if (e.turn) c.rot += (e.turn * v(CH.rot) - c.rot) * k;
      if (e.scale[0] || e.scale[1]) {
        const s = v(CH.scale);
        c.sx += (e.scale[0] * s - c.sx) * k;
        c.sy += (e.scale[1] * s - c.sy) * k;
      }
      if (e.fade) c.opacity += (clamp01(e.fade * v(CH.opacity)) - c.opacity) * k;
      if (e.timeShift) c.dt += (e.timeShift * v(CH.time) - c.dt) * k;
    } else {
      if (e.move[0]) c.x += e.move[0] * v(CH.x) * w;
      if (e.move[1]) c.y += e.move[1] * v(CH.y) * w;
      if (e.turn) c.rot += e.turn * v(CH.rot) * w;
      if (e.scale[0] || e.scale[1]) {
        const s = v(CH.scale) * w;
        c.sx *= Math.max(0, 1 + e.scale[0] * s);
        c.sy *= Math.max(0, 1 + e.scale[1] * s);
      }
      if (e.fade) c.opacity = clamp01(c.opacity + e.fade * v(CH.opacity) * w);
      if (e.timeShift) c.dt += e.timeShift * v(CH.time) * w;
    }
    if (e.tintAmount) {
      const a = clamp01(e.tintAmount * Math.abs(v(CH.tint)) * Math.abs(w));
      if (a > 0) {
        if (!c.tint) {
          c.tint = [e.tint[0], e.tint[1], e.tint[2]];
          c.tintAmount = a;
        } else {
          // stack: the newer tint mixes over the older one
          const k = a / Math.max(1e-6, c.tintAmount + a * (1 - c.tintAmount));
          for (let j = 0; j < 3; j++) c.tint[j] += (e.tint[j] - c.tint[j]) * k;
          c.tintAmount = c.tintAmount + a * (1 - c.tintAmount);
        }
      }
    }
  }
}
