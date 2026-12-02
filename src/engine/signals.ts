// Signal nodes: control values (not pictures) computed in closed form from song time, the beat grid, the
// music analysis and hits, so any frame can be evaluated on its own (seeking and export match playing).
// A signal drives params through a modulator ({ source: 'signal', node }) or feeds another signal node.
// Live inputs (MIDI, OSC) come in through SignalEnv.live in the editor; the player uses their recorded keys.

import { rangeLevelAt, SPECTRUM_RATE, type AnalysisSource } from './audio';
import { hitAge, hitIndex } from './hits';
import { param, type ParamSpec } from './paramSpec';
import type { GraphNode, ParamValues } from './project';

export interface SignalEnv {
  audio: AnalysisSource | null;
  /** analysis-only stems by timeline track (audio clips marked "analysis only") */
  stems?: ReadonlyMap<number, AnalysisSource>;
  hits: readonly number[] | null;
  bpm: number;
  beatsPerBar: number;
  /** live value of a MIDI / OSC node (editor only); undefined = use its "value" param (keys) */
  live?: (node: GraphNode) => number | undefined;
}

export interface SignalTime {
  /** song time in seconds */
  t: number;
  /** song position in beats */
  beat: number;
}

// ---- shared helpers ----

const fract = (x: number) => x - Math.floor(x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Deterministic 0..1 hash of (seed, i). */
export function hash01(seed: number, i: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(i | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export const TRIGGERS = ['Every beat', 'Every bar', 'Every N beats', 'Hits (kicks)', 'Frequency band above threshold'];

/** Params for choosing a trigger (shared by Envelope and Sample & hold). */
const triggerParams = (): ParamSpec[] => [
  param('trigger', 'int', 0, { options: TRIGGERS, header: 'Trigger' }),
  param('everyBeats', 'float', 2, { min: 0.25, max: 64, label: 'every N beats', tooltip: 'For "Every N beats"' }),
  param('offset', 'float', 0, { min: -16, max: 16, unit: 'beats', tooltip: 'Shift the beat triggers (e.g. 0.5 = off-beats)' }),
  param('lo', 'float', 40, { min: 20, max: 20000, log: true, unit: 'Hz', label: 'band low', tooltip: 'For "Frequency band above threshold"' }),
  param('hi', 'float', 150, { min: 20, max: 20000, log: true, unit: 'Hz', label: 'band high' }),
  param('threshold', 'float', 0.6, { min: 0, max: 1, tooltip: 'The band level that counts as a trigger (rising through it)' }),
];

interface Trig {
  /** seconds since the last trigger (Infinity = none yet) */
  age: number;
  /** a number that changes with every trigger (for seeds) */
  index: number;
}

/** The latest trigger at or before t, looking back at most `window` seconds for band triggers. */
function lastTrigger(p: ParamValues, env: SignalEnv, at: SignalTime, window: number, audio: AnalysisSource | null): Trig {
  const mode = Math.round(p.trigger?.[0] ?? 0);
  const secPerBeat = 60 / Math.max(1, env.bpm);
  if (mode <= 2) {
    const n = mode === 0 ? 1 : mode === 1 ? Math.max(1, env.beatsPerBar) : Math.max(0.0625, p.everyBeats?.[0] ?? 2);
    const pos = at.beat - (p.offset?.[0] ?? 0);
    const index = Math.floor(pos / n);
    return { age: (pos - index * n) * secPerBeat, index };
  }
  if (mode === 3) {
    if (!env.hits) return { age: Infinity, index: -1 };
    return { age: hitAge(env.hits, at.t), index: hitIndex(env.hits, at.t) };
  }
  const lo = p.lo?.[0] ?? 40;
  const hi = p.hi?.[0] ?? 150;
  const thr = p.threshold?.[0] ?? 0.6;
  const f0 = Math.floor(at.t * SPECTRUM_RATE);
  const kMax = Math.min(1000, Math.ceil(window * SPECTRUM_RATE));
  let above = rangeLevelAt(audio, f0, lo, hi) >= thr;
  for (let k = 0; k <= kMax; k++) {
    const prevAbove = rangeLevelAt(audio, f0 - k - 1, lo, hi) >= thr;
    if (above && !prevAbove) return { age: Math.max(0, at.t - (f0 - k) / SPECTRUM_RATE), index: f0 - k };
    above = prevAbove;
  }
  return { age: Infinity, index: -1 };
}

// ---- node types ----

export const SIGNAL_SHAPES = ['Gate (on for the step)', 'Pulse (decays)', 'Hold (until the next step)'];
export const LFO_SHAPES = ['Sine', 'Triangle', 'Square', 'Saw up', 'Saw down', 'Random steps', 'Random smooth'];
export const MATH_OPS = ['Add', 'Subtract', 'Multiply', 'Max', 'Min', 'Mix (a → b)', 'Difference'];
export const MIDI_KINDS = ['Control change (CC)', 'Note (velocity while held)', 'Note (gate 0 / 1)', 'Pitch bend'];

export const SIGNAL_PARAMS: Record<string, ParamSpec[]> = {
  sigBand: [
    param('lo', 'float', 40, { min: 20, max: 20000, log: true, unit: 'Hz', header: 'Frequency band', label: 'low' }),
    param('hi', 'float', 150, { min: 20, max: 20000, log: true, unit: 'Hz', label: 'high' }),
    param('floor', 'float', 0.35, { min: 0, max: 1, tooltip: 'Levels below this count as silence (raise it to ignore quiet parts)' }),
    param('gain', 'float', 1.5, { min: 0.1, max: 8 }),
    param('power', 'float', 1, { min: 0.25, max: 4, tooltip: 'Above 1 makes the signal punchier (only peaks get through)' }),
    param('release', 'float', 0.15, { min: 0, max: 2, unit: 's', tooltip: 'How slowly it falls after a peak' }),
  ],
  sigEnvelope: [
    ...triggerParams(),
    param('attack', 'float', 0.005, { min: 0, max: 4, header: 'Envelope' }),
    param('hold', 'float', 0, { min: 0, max: 4 }),
    param('decay', 'float', 0.3, { min: 0.001, max: 8 }),
    param('shape', 'float', 1, { min: 0.2, max: 5, tooltip: 'Curve of attack and decay: 1 linear, higher = snappier' }),
    param('timeUnit', 'int', 0, { options: ['Seconds', 'Beats'], label: 'times in' }),
  ],
  sigSampleHold: [
    ...triggerParams(),
    param('min', 'float', 0, { min: -10, max: 10, header: 'Values' }),
    param('max', 'float', 1, { min: -10, max: 10 }),
    param('levels', 'int', 0, { min: 0, max: 32, step: 1, tooltip: 'Round to this many values (0 = any value)' }),
    param('glide', 'float', 0, { min: 0, max: 4, unit: 's', tooltip: 'Slide from the previous value instead of jumping' }),
    param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  ],
  sigSequencer: [
    param('length', 'int', 16, { min: 1, max: 16, step: 1, header: 'Sequencer', label: 'steps' }),
    param('stepsPerBeat', 'float', 4, { min: 0.25, max: 8, label: 'steps per beat' }),
    param('swing', 'float', 0, { min: 0, max: 0.75, tooltip: 'Delay every second step' }),
    param('shape', 'int', 1, { options: SIGNAL_SHAPES }),
    param('gate', 'float', 0.5, { min: 0.05, max: 1, tooltip: 'Gate shape: how much of the step it stays on' }),
    param('decay', 'float', 0.15, { min: 0.01, max: 2, unit: 's', tooltip: 'Pulse shape: how fast it falls' }),
    param('offset', 'float', 0, { min: -16, max: 16, unit: 'beats' }),
  ],
  sigEuclid: [
    param('steps', 'int', 16, { min: 1, max: 32, step: 1, header: 'Euclidean rhythm' }),
    param('pulses', 'int', 5, { min: 0, max: 32, step: 1, tooltip: 'Hits spread as evenly as possible over the steps' }),
    param('rotation', 'int', 0, { min: -32, max: 32, step: 1 }),
    param('stepsPerBeat', 'float', 4, { min: 0.25, max: 8, label: 'steps per beat' }),
    param('shape', 'int', 1, { options: SIGNAL_SHAPES }),
    param('gate', 'float', 0.5, { min: 0.05, max: 1 }),
    param('decay', 'float', 0.15, { min: 0.01, max: 2, unit: 's' }),
    param('offset', 'float', 0, { min: -16, max: 16, unit: 'beats' }),
  ],
  sigLfo: [
    param('shape', 'int', 0, { options: LFO_SHAPES, header: 'LFO' }),
    param('rate', 'float', 4, { min: 0.0625, max: 64, log: true, unit: 'beats', label: 'period', tooltip: 'Beats per cycle' }),
    param('phase', 'float', 0, { min: 0, max: 1 }),
    param('width', 'float', 0.5, { min: 0.01, max: 0.99, tooltip: 'Square: part of the cycle that is on' }),
    param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  ],
  sigMath: [
    param('op', 'int', 0, { options: MATH_OPS, header: 'Combine', label: 'operation' }),
    param('a', 'float', 0, { min: -4, max: 4, tooltip: 'Used when nothing is wired into a' }),
    param('b', 'float', 0, { min: -4, max: 4, tooltip: 'Used when nothing is wired into b' }),
    param('mix', 'float', 0.5, { min: 0, max: 1, tooltip: 'For "Mix"' }),
    param('scale', 'float', 1, { min: -8, max: 8, header: 'Output' }),
    param('bias', 'float', 0, { min: -4, max: 4, label: 'offset' }),
    param('clampOut', 'float', 0, { toggle: true, label: 'clamp 0..1' }),
  ],
  sigMidi: [param('value', 'float', 0, { min: 0, max: 1, header: 'MIDI', tooltip: 'The value while no controller is connected, and where recordings go' })],
  sigOsc: [
    param('value', 'float', 0, { min: 0, max: 1, header: 'OSC', tooltip: 'The value while nothing arrives, and where recordings go' }),
    param('inMin', 'float', 0, { min: -1000, max: 1000, label: 'input min', tooltip: 'Incoming value that becomes 0' }),
    param('inMax', 'float', 1, { min: -1000, max: 1000, label: 'input max', tooltip: 'Incoming value that becomes 1' }),
  ],
};

export const SIGNAL_LABELS: Record<string, string> = {
  sigBand: 'Frequency band',
  sigEnvelope: 'Envelope',
  sigSampleHold: 'Sample & hold',
  sigSequencer: 'Step sequencer',
  sigEuclid: 'Euclidean rhythm',
  sigLfo: 'LFO',
  sigMath: 'Combine (math)',
  sigMidi: 'MIDI input',
  sigOsc: 'OSC input',
};

/** The audio a node listens to: the soundtrack, or the stem on the track in data.audioSource (silent if gone). */
export function signalAudio(node: GraphNode, env: SignalEnv): AnalysisSource | null {
  const n = node.data.audioSource;
  return typeof n === 'number' ? (env.stems?.get(n) ?? null) : env.audio;
}

/** Signal types that analyse audio (they get a source picker). */
export const USES_AUDIO = new Set(['sigBand', 'sigEnvelope', 'sigSampleHold']);

export const isSignalType = (type: string) => type in SIGNAL_PARAMS;

/** How many channels a signal node outputs (the sequencer has one per lane). */
export const signalChannels = (type: string) => (type === 'sigSequencer' ? 4 : 1);

export const SEQ_LANES = 4;
export const SEQ_STEPS = 16;

/** The sequencer's pattern from node data: SEQ_LANES lanes of SEQ_STEPS step values 0..1 (0 = off). */
export function seqPattern(data: Record<string, unknown>): number[][] {
  const raw = Array.isArray(data.pattern) ? (data.pattern as unknown[]) : [];
  return Array.from({ length: SEQ_LANES }, (_, l) => {
    const lane = Array.isArray(raw[l]) ? (raw[l] as unknown[]) : [];
    return Array.from({ length: SEQ_STEPS }, (_, s) => clamp01(Number(lane[s] ?? 0) || 0));
  });
}

/** Step position on the beat grid, with swing: which step, how far into it (0..1), and its length in seconds. */
function stepAt(beat: number, stepsPerBeat: number, swing: number, bpm: number): { step: number; within: number; len: number } {
  const pos = beat * stepsPerBeat;
  const pair = Math.floor(pos / 2);
  const inPair = pos - pair * 2;
  const secPerStep = 60 / Math.max(1, bpm) / stepsPerBeat;
  if (inPair < 1 + swing) return { step: pair * 2, within: inPair / (1 + swing), len: (1 + swing) * secPerStep };
  return { step: pair * 2 + 1, within: (inPair - 1 - swing) / (1 - swing), len: (1 - swing) * secPerStep };
}

function shapeStep(shape: number, v: number, within: number, len: number, gate: number, decay: number): number {
  if (shape === 0) return within < gate ? v : 0;
  if (shape === 1) return v * Math.exp((-within * len) / Math.max(0.001, decay));
  return v;
}

function lfoValue(shape: number, x: number, width: number, seed: number): number {
  const ph = fract(x);
  switch (shape) {
    case 0:
      return 0.5 - 0.5 * Math.cos(ph * 2 * Math.PI);
    case 1:
      return 1 - Math.abs(ph * 2 - 1);
    case 2:
      return ph < width ? 1 : 0;
    case 3:
      return ph;
    case 4:
      return 1 - ph;
    case 5:
      return hash01(seed, Math.floor(x));
    default: {
      const i = Math.floor(x);
      const s = ph * ph * (3 - 2 * ph);
      return hash01(seed, i) * (1 - s) + hash01(seed, i + 1) * s;
    }
  }
}

/**
 * Evaluate a signal node. `p` are its resolved params, `input(port)` the values wired into a port (or null).
 * Returns one value per output channel.
 */
export function evalSignal(node: GraphNode, p: ParamValues, env: SignalEnv, at: SignalTime, input: (port: string) => number[] | null): number[] {
  const g = (name: string, d = 0) => p[name]?.[0] ?? d;
  const secPerBeat = 60 / Math.max(1, env.bpm);
  const audio = signalAudio(node, env);
  switch (node.type) {
    case 'sigBand': {
      const lo = g('lo', 40), hi = g('hi', 150), floor = g('floor', 0.35), gain = g('gain', 1.5), power = g('power', 1), release = g('release', 0.15);
      const value = (f: number) => Math.pow(clamp01(((rangeLevelAt(audio, f, lo, hi) - floor) / Math.max(0.01, 1 - floor)) * gain), power);
      // peak hold with exponential fall: the largest past value, faded by its age
      const held = (f: number) => {
        let v = value(f);
        if (release >= 0.01) {
          const kMax = Math.min(300, Math.ceil(release * 4 * SPECTRUM_RATE));
          for (let k = 1; k <= kMax; k++) v = Math.max(v, value(f - k) * Math.exp(-k / SPECTRUM_RATE / release));
        }
        return v;
      };
      const x = at.t * SPECTRUM_RATE;
      const f = Math.floor(x);
      return [held(f) * (1 - (x - f)) + held(f + 1) * (x - f)];
    }
    case 'sigEnvelope': {
      const k = Math.round(g('timeUnit')) === 1 ? secPerBeat : 1;
      const a = g('attack', 0.005) * k, h = g('hold') * k, d = Math.max(0.001, g('decay', 0.3) * k), shape = g('shape', 1);
      const tr = lastTrigger(p, env, at, a + h + d + 0.05, audio);
      const age = tr.age;
      if (!Number.isFinite(age)) return [0];
      let v: number;
      if (age < a) v = Math.pow(age / a, 1 / shape);
      else if (age < a + h) v = 1;
      else v = Math.pow(clamp01(1 - (age - a - h) / d), shape);
      return [v];
    }
    case 'sigSampleHold': {
      const seed = Math.round(g('seed', 1)), levels = Math.round(g('levels')), lo = g('min'), hi = g('max', 1), glide = g('glide');
      const tr = lastTrigger(p, env, at, 10, audio);
      if (tr.index < 0 && !Number.isFinite(tr.age)) return [lo];
      const val = (i: number) => {
        let r = hash01(seed, i);
        if (levels > 1) r = Math.round(r * (levels - 1)) / (levels - 1);
        return lo + (hi - lo) * r;
      };
      const cur = val(tr.index);
      if (glide <= 0 || tr.age >= glide) return [cur];
      const s = tr.age / glide;
      return [val(tr.index - 1) + (cur - val(tr.index - 1)) * s * s * (3 - 2 * s)];
    }
    case 'sigSequencer': {
      const pat = seqPattern(node.data);
      const len = Math.max(1, Math.round(g('length', 16)));
      const st = stepAt(at.beat - g('offset'), Math.max(0.0625, g('stepsPerBeat', 4)), Math.min(0.75, Math.max(0, g('swing'))), env.bpm);
      const step = mod(st.step, len);
      const shape = Math.round(g('shape', 1)), gate = g('gate', 0.5), decay = g('decay', 0.15);
      return pat.map((lane) => shapeStep(shape, lane[step], st.within, st.len, gate, decay));
    }
    case 'sigEuclid': {
      const n = Math.max(1, Math.round(g('steps', 16)));
      const k = Math.max(0, Math.min(n, Math.round(g('pulses', 5))));
      const rot = Math.round(g('rotation'));
      const on = (i: number) => k > 0 && mod((mod(i - rot, n) * k), n) < k;
      const sp = Math.max(0.0625, g('stepsPerBeat', 4));
      const st = stepAt(at.beat - g('offset'), sp, 0, env.bpm);
      const shape = Math.round(g('shape', 1)), gate = g('gate', 0.5), decay = g('decay', 0.15);
      if (shape === 1) {
        // a pulse rings on past the steps after it, until the next one
        for (let back = 0; back < n; back++) {
          if (on(mod(st.step - back, n))) return [Math.exp(-((back + st.within) * st.len) / Math.max(0.001, decay))];
        }
        return [0];
      }
      if (shape === 2) {
        for (let back = 0; back < n; back++) if (on(mod(st.step - back, n))) return [1];
        return [0];
      }
      return [on(mod(st.step, n)) && st.within < gate ? 1 : 0];
    }
    case 'sigLfo': {
      const x = at.beat / Math.max(0.0625, g('rate', 4)) + g('phase');
      return [lfoValue(Math.round(g('shape')), x, g('width', 0.5), Math.round(g('seed', 1)))];
    }
    case 'sigMath': {
      const A = input('a') ?? [g('a')];
      const B = input('b') ?? [g('b')];
      const n = Math.max(A.length, B.length);
      const op = Math.round(g('op'));
      const mixK = g('mix', 0.5), scale = g('scale', 1), bias = g('bias'), clampOut = g('clampOut') >= 0.5;
      const out: number[] = [];
      for (let c = 0; c < n; c++) {
        const a = A[Math.min(c, A.length - 1)], b = B[Math.min(c, B.length - 1)];
        let v = op === 0 ? a + b : op === 1 ? a - b : op === 2 ? a * b : op === 3 ? Math.max(a, b) : op === 4 ? Math.min(a, b) : op === 5 ? a + (b - a) * mixK : Math.abs(a - b);
        v = v * scale + bias;
        out.push(clampOut ? clamp01(v) : v);
      }
      return out;
    }
    case 'sigMidi': {
      // live: 0..1 from the controller
      return [env.live?.(node) ?? g('value')];
    }
    case 'sigOsc': {
      // live: the raw OSC number, mapped through input min / max
      const raw = env.live?.(node);
      if (raw === undefined) return [g('value')];
      const lo = g('inMin'), hi = g('inMax', 1);
      return [clamp01((raw - lo) / (hi - lo || 1))];
    }
  }
  return [0];
}
