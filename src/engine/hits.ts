// Kick / hit detection: which moments of the music actually hit, as opposed to the regular beat grid.
// Hit strength = positive spectral change in a chosen band, normalised to the recent loudest hit (so a
// threshold 0..1 means the same thing at any volume). Hits = local peaks above the threshold.
// The offline path (whole soundtrack) is deterministic, so editor, video export and player agree; the live
// path (VJ mode) uses the same normalisation and threshold on the analyser's spectrum.
import { fft } from './audio';

export type Listen = 'kick' | 'bass' | 'full';
export const LISTEN_HZ: Record<Listen, [number, number]> = { kick: [35, 120], bass: [35, 300], full: [35, 8000] };
export const LISTEN_LABELS: Record<Listen, string> = { kick: 'Kick (35–120 Hz)', bass: 'Bass (35–300 Hz)', full: 'Full range' };

export interface HitSettings {
  listen: Listen;
  /** 0..1 of the recent loudest hit */
  threshold: number;
  /** where hits come from: the audio, or the notes of a tracker module (exact, no detection) */
  source?: 'audio' | 'tracker';
  /** tracker hits: only this channel / instrument (1-based, 0 = any) */
  channel?: number;
  instrument?: number;
}
export const DEFAULT_HITS: HitSettings = { listen: 'kick', threshold: 0.35 };

/** Strength samples per second. */
export const HIT_RATE = 100;
/** Hits closer than this merge into one. */
const REFRACTORY = 0.09;
/** The normalising reference halves over this many seconds of quiet. */
const PEAK_HALF_LIFE = 4;

/** Running-peak normaliser shared by the offline and live detectors. */
export class HitNormaliser {
  private peak = 1e-6;
  next(raw: number, dt: number): number {
    this.peak = Math.max(raw, this.peak * Math.pow(0.5, dt / PEAK_HALF_LIFE));
    return this.peak > 1e-6 ? raw / this.peak : 0;
  }
}

/** Strength from spectral flux (linear: compression would lift hats and kick tails towards the kick). */
export const fluxToRaw = (flux: number) => flux;

const N = 1024;
const win = new Float32Array(N);
for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));

/** Normalised hit strength (0..1) of a whole track at HIT_RATE per second. */
export function hitStrength(samples: Float32Array, sampleRate: number, listen: Listen): Float32Array {
  const hop = sampleRate / HIT_RATE;
  const frames = Math.max(0, Math.floor(samples.length / hop));
  const out = new Float32Array(frames);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const binHz = sampleRate / N;
  const [lo, hi] = LISTEN_HZ[listen];
  const b0 = Math.max(1, Math.floor(lo / binHz));
  const b1 = Math.min(N / 2 - 1, Math.ceil(hi / binHz));
  const prev = new Float32Array(b1 + 1);
  const norm = new HitNormaliser();
  for (let f = 0; f < frames; f++) {
    const start = Math.round(f * hop) - N / 2;
    for (let i = 0; i < N; i++) {
      const idx = start + i;
      re[i] = idx >= 0 && idx < samples.length ? samples[idx] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    for (let b = b0; b <= b1; b++) {
      const m = Math.hypot(re[b], im[b]) / (N / 4);
      const d = m - prev[b];
      if (d > 0) flux += d;
      prev[b] = m;
    }
    out[f] = norm.next(fluxToRaw(flux), 1 / HIT_RATE);
  }
  return out;
}

/** Times (s) of hits: local peaks of the strength at or above the threshold, at least REFRACTORY apart. */
export function hitTimes(strength: Float32Array, threshold: number): number[] {
  const times: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < strength.length - 1; i++) {
    const v = strength[i];
    if (v < threshold) continue;
    // a peak within +-30 ms
    let peak = true;
    for (let k = 1; k <= 3 && peak; k++) if ((strength[i - k] ?? 0) > v || (strength[i + k] ?? 0) > v) peak = false;
    if (!peak) continue;
    const t = i / HIT_RATE;
    if (t - last < REFRACTORY) continue;
    times.push(t);
    last = t;
  }
  return times;
}

/** Seconds since the last hit at or before t (Infinity if none). */
export function hitAge(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) (found = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return found < 0 ? Infinity : t - times[found];
}

/** The 0..1 pulse a hit gives (1 at the hit, decaying): what uHit and the "Hits" modulator use. */
export const hitPulse = (age: number, sharpness = 4) => (Number.isFinite(age) ? Math.exp(-age * sharpness * 2) : 0);

/** Index of the last hit at or before t (-1 if none). */
export function hitIndex(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) (found = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return found;
}
