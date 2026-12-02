// Param modulation: drive any param from the music or the beat grid.
// value = base (constant or keyframe curve) + amount * source(t). Deterministic: depends only on song time.

import { hitPulse } from './hits';
import type { SyncFilter } from './tracker';

export type ModSource = 'bass' | 'lowmid' | 'highmid' | 'treble' | 'beat' | 'bar' | 'hit' | 'lfo' | 'saw' | 'note' | 'pattern' | 'signal';

export const MOD_SOURCES: { value: ModSource; label: string }[] = [
  { value: 'bass', label: 'Bass (FFT)' },
  { value: 'lowmid', label: 'Low-mid (FFT)' },
  { value: 'highmid', label: 'High-mid (FFT)' },
  { value: 'treble', label: 'Treble (FFT)' },
  { value: 'beat', label: 'Beat pulse' },
  { value: 'bar', label: 'Bar pulse' },
  { value: 'hit', label: 'Hits (kicks above the threshold)' },
  { value: 'lfo', label: 'LFO (sine, beat-synced)' },
  { value: 'saw', label: 'Saw ramp (beat-synced)' },
  { value: 'note', label: 'Tracker notes (module)' },
  { value: 'pattern', label: 'Tracker pattern start (module)' },
  { value: 'signal', label: 'Signal node (this scene)' },
];

export interface Modulator {
  source: ModSource;
  amount: number;
  /** pulse decay exponent for beat/bar (higher = snappier) */
  sharpness?: number;
  /** period in beats for lfo/saw */
  rate?: number;
  /** tracker notes: only this channel / instrument (1-based, 0 or missing = any) */
  channel?: number;
  instrument?: number;
  /** signal: the signal node's id, and which of its outputs (0-based; the sequencer has 4 lanes) */
  node?: string;
  lane?: number;
}

export interface ModContext {
  fft: readonly number[];
  beat: number;
  beatsPerBar: number;
  /** seconds since the last detected hit (Infinity = none) */
  hitAge?: number;
  /** seconds since the last tracker event matching the filter (missing = no module) */
  trackerAge?: (f: SyncFilter) => number;
  /** value of a signal node of the current scene (missing = no signals, 0) */
  signal?: (nodeId: string, lane: number) => number;
}

const fract = (x: number) => x - Math.floor(x);

/** Source signal, 0..1. */
export function modSignal(m: Modulator, ctx: ModContext): number {
  switch (m.source) {
    case 'bass':
      return ctx.fft[0] ?? 0;
    case 'lowmid':
      return ctx.fft[1] ?? 0;
    case 'highmid':
      return ctx.fft[2] ?? 0;
    case 'treble':
      return ctx.fft[3] ?? 0;
    case 'beat':
      return Math.pow(1 - fract(ctx.beat), m.sharpness ?? 4);
    case 'bar':
      return Math.pow(1 - fract(ctx.beat / Math.max(1, ctx.beatsPerBar)), m.sharpness ?? 4);
    case 'hit':
      return hitPulse(ctx.hitAge ?? Infinity, m.sharpness ?? 4);
    case 'lfo':
      return 0.5 + 0.5 * Math.sin((2 * Math.PI * ctx.beat) / Math.max(0.01, m.rate ?? 4));
    case 'note':
      return hitPulse(ctx.trackerAge?.({ kind: 'note', channel: m.channel, instrument: m.instrument }) ?? Infinity, m.sharpness ?? 4);
    case 'pattern':
      return hitPulse(ctx.trackerAge?.({ kind: 'pattern' }) ?? Infinity, m.sharpness ?? 4);
    case 'saw':
      return fract(ctx.beat / Math.max(0.01, m.rate ?? 1));
    case 'signal':
      return m.node && ctx.signal ? ctx.signal(m.node, m.lane ?? 0) : 0;
  }
}

export function modValue(m: Modulator, ctx: ModContext): number {
  return m.amount * modSignal(m, ctx);
}
