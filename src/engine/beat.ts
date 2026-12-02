// Offline tempo + downbeat detection for the uploaded soundtrack.
//
// 1. Onset envelope: log-magnitude spectral flux at ~100 Hz, with a separate low-band (kick) envelope.
// 2. Tempo: autocorrelation of the envelope, scored as a comb over several beat multiples,
//    with a log-normal prior around 120 BPM to resolve half/double-time ambiguity.
// 3. Phase: comb filter over the whole song picks the beat offset.
// 4. Downbeat: of the beatsPerBar candidate phases, pick the one with the most low-band energy.

import { fft } from './audio';

export interface BeatAnalysis {
  bpm: number;
  /** BPM before integer snapping */
  rawBpm: number;
  /** time of a downbeat, normalised into [0, one bar) */
  offset: number;
  /** 0..1, how peaky the tempo estimate is */
  confidence: number;
}

export interface OnsetEnvelope {
  full: Float32Array;
  low: Float32Array;
  /** linear low-band (<150 Hz) magnitude per frame: how much bass is sounding */
  lowEnergy: Float32Array;
  rate: number; // envelope samples per second
  /** time of envelope sample 0 (the first analysis window's centre) */
  latency: number;
}

const FRAME = 1024;

export function onsetEnvelope(samples: Float32Array, sampleRate: number, rate = 100): OnsetEnvelope {
  const hop = Math.max(1, Math.round(sampleRate / rate));
  const frames = Math.max(0, Math.floor((samples.length - FRAME) / hop) + 1);
  const full = new Float32Array(frames);
  const low = new Float32Array(frames);
  const lowEnergy = new Float32Array(frames);
  const re = new Float32Array(FRAME);
  const im = new Float32Array(FRAME);
  const win = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  const bins = FRAME / 2;
  const lowBin = Math.max(2, Math.round((150 * FRAME) / sampleRate));
  const prev = new Float32Array(bins);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < FRAME; i++) {
      re[i] = samples[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    let lowFlux = 0;
    let lowSum = 0;
    for (let b = 1; b < bins; b++) {
      const lin = Math.hypot(re[b], im[b]);
      if (b <= lowBin) lowSum += lin;
      const mag = Math.log1p(100 * lin);
      const d = mag - prev[b];
      prev[b] = mag;
      if (d > 0) {
        flux += d;
        if (b <= lowBin) lowFlux += d;
      }
    }
    full[f] = flux;
    low[f] = lowFlux;
    lowEnergy[f] = lowSum;
  }
  const actualRate = sampleRate / hop;
  return { full: detrend(full, actualRate), low: detrend(low, actualRate), lowEnergy, rate: actualRate, latency: FRAME / 2 / sampleRate };
}

/** Subtract a ~0.4 s moving average and half-wave rectify, leaving only onset peaks. */
function detrend(env: Float32Array, rate: number): Float32Array {
  const w = Math.max(1, Math.round(rate * 0.2));
  const out = new Float32Array(env.length);
  let sum = 0;
  let count = 0;
  // sliding window [i-w, i+w]
  for (let i = 0; i < Math.min(w, env.length); i++) {
    sum += env[i];
    count++;
  }
  for (let i = 0; i < env.length; i++) {
    const add = i + w;
    if (add < env.length) {
      sum += env[add];
      count++;
    }
    const rem = i - w - 1;
    if (rem >= 0) {
      sum -= env[rem];
      count--;
    }
    out[i] = Math.max(0, env[i] - sum / count);
  }
  return out;
}

function autocorr(env: Float32Array, maxLag: number): Float32Array {
  const ac = new Float32Array(maxLag + 1);
  const n = env.length;
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += env[i] * env[i + lag];
    ac[lag] = s / Math.max(1, n - lag);
  }
  return ac;
}

function lerpAt(arr: Float32Array, x: number): number {
  const i = Math.floor(x);
  if (i < 0 || i + 1 >= arr.length) return 0;
  const f = x - i;
  return arr[i] * (1 - f) + arr[i + 1] * f;
}

/** Envelope value at fractional index, taking the max of a ±1 sample neighbourhood (tolerates jitter). */
function peakNear(env: Float32Array, x: number): number {
  return Math.max(lerpAt(env, x - 1), lerpAt(env, x), lerpAt(env, x + 1));
}

export function estimateTempo(env: OnsetEnvelope, minBpm = 70, maxBpm = 180): { bpm: number; confidence: number } {
  const multiples = 4;
  const maxLag = Math.ceil(((60 * env.rate) / minBpm) * multiples) + 2;
  const ac = autocorr(env.full, maxLag);
  let best = 120;
  let bestScore = -Infinity;
  let sumScore = 0;
  let nScore = 0;
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.05) {
    const lag = (60 * env.rate) / bpm;
    let s = 0;
    for (let k = 1; k <= multiples; k++) s += lerpAt(ac, lag * k);
    // log-normal prior centred on 120 BPM (~1 octave sigma) to prefer the "felt" tempo
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    s *= prior;
    sumScore += s;
    nScore++;
    if (s > bestScore) {
      bestScore = s;
      best = bpm;
    }
  }
  const mean = sumScore / Math.max(1, nScore);
  const confidence = bestScore > 0 ? Math.max(0, Math.min(1, 1 - mean / bestScore)) : 0;
  // octave check: strong onsets halfway between the chosen beats mean the real pulse is twice as fast
  if (best * 2 <= maxBpm) {
    const lag = (60 * env.rate) / best;
    let on = 0;
    let half = 0;
    for (let k = 1; k <= multiples; k++) {
      on += lerpAt(ac, lag * k);
      half += lerpAt(ac, lag * (k - 0.5));
    }
    if (on > 0 && half / on > 0.6) best *= 2;
  }
  return { bpm: best, confidence };
}

/** Best beat phase for a given tempo: phase in seconds in [0, period), and the mean onset strength on the beats. */
export function estimatePhase(env: Float32Array, rate: number, bpm: number): { phase: number; score: number } {
  const period = (60 * rate) / bpm;
  const steps = Math.max(1, Math.ceil(period)) * 2; // half-sample phase resolution
  let bestPhase = 0;
  let bestScore = -Infinity;
  for (let s = 0; s < steps; s++) {
    const ph = (s / steps) * period;
    let score = 0;
    let n = 0;
    for (let x = ph; x < env.length; x += period) {
      score += lerpAt(env, x);
      n++;
    }
    score /= Math.max(1, n);
    if (score > bestScore) {
      bestScore = score;
      bestPhase = ph;
    }
  }
  return { phase: bestPhase / rate, score: bestScore };
}

/**
 * Autocorrelation only gets the tempo to within ~0.5 BPM, which drifts a whole beat over a song.
 * Refine by fitting a beat comb to the entire track: only the exact tempo keeps every beat on an onset.
 */
export function refineTempo(env: Float32Array, rate: number, bpm0: number, span = 1.5, step = 0.01): number {
  let best = bpm0;
  let bestScore = -Infinity;
  for (let bpm = bpm0 - span; bpm <= bpm0 + span + 1e-9; bpm += step) {
    const { score } = estimatePhase(env, rate, bpm);
    if (score > bestScore) {
      bestScore = score;
      best = bpm;
    }
  }
  return best;
}

export function detectBeats(samples: Float32Array, sampleRate: number, beatsPerBar = 4): BeatAnalysis {
  const env = onsetEnvelope(samples, sampleRate);
  if (env.full.length < env.rate * 2) return { bpm: 120, rawBpm: 120, offset: 0, confidence: 0 };
  const coarse = estimateTempo(env);
  const confidence = coarse.confidence;
  const rawBpm = refineTempo(env.full, env.rate, coarse.bpm);
  // most produced music sits on an integer tempo
  const rounded = Math.round(rawBpm);
  const bpm = Math.abs(rawBpm - rounded) <= 0.06 ? rounded : Math.round(rawBpm * 100) / 100;
  const period = 60 / bpm;
  let phase = estimatePhase(env.full, env.rate, bpm).phase + env.latency;
  // Broadband off-beat hats can out-score the kicks in the full-band envelope. Beats carry the low end,
  // so between this phase and the one half a beat away, keep whichever has more bass onsets.
  const lowComb = (ph: number) => {
    let s = 0;
    for (let t = ph; (t - env.latency) * env.rate < env.low.length; t += period) s += peakNear(env.low, (t - env.latency) * env.rate);
    return s;
  };
  if (lowComb(phase + period / 2) > lowComb(phase) * 1.1) phase += period / 2;
  // choose the downbeat: the beat position whose following ~120 ms carries the most bass, summed over all bars.
  // (Heuristic: the "one" usually has the heaviest kick/bass. Users can override with "downbeat here".)
  const win = Math.max(1, Math.round(0.12 * env.rate));
  const bassAfter = (t: number) => {
    const i0 = Math.max(0, Math.round((t - env.latency) * env.rate));
    let m = 0;
    for (let i = i0; i < Math.min(env.lowEnergy.length, i0 + win); i++) m = Math.max(m, env.lowEnergy[i]);
    return m;
  };
  let bestBeat = 0;
  let bestLow = -Infinity;
  for (let b = 0; b < beatsPerBar; b++) {
    let s = 0;
    for (let t = phase + b * period; (t - env.latency) * env.rate < env.lowEnergy.length; t += period * beatsPerBar) s += bassAfter(t);
    if (s > bestLow) {
      bestLow = s;
      bestBeat = b;
    }
  }
  const bar = period * beatsPerBar;
  const offset = (((phase + bestBeat * period) % bar) + bar) % bar;
  return { bpm, rawBpm, offset, confidence };
}

/** Tap-tempo helper: BPM from a list of tap times (seconds), or null with too few taps. */
export function tapTempo(taps: number[]): number | null {
  if (taps.length < 3) return null;
  const intervals: number[] = [];
  for (let i = 1; i < taps.length; i++) intervals.push(taps[i] - taps[i - 1]);
  intervals.sort((a, b) => a - b);
  const median = intervals[Math.floor(intervals.length / 2)];
  return Math.round((60 / median) * 10) / 10;
}
