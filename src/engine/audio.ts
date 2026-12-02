// Deterministic audio analysis: FFT bands are computed from decoded PCM at an exact time,
// so the editor, the exported player and the offline video render all see identical values.

export interface AnalysisSource {
  samples: Float32Array; // mono
  sampleRate: number;
  /** stereo channels (for uStereo); absent = mono */
  left?: Float32Array;
  right?: Float32Array;
}

/** Analysis source from a decoded buffer: mono downmix plus the first two channels for stereo visuals. */
export function analysisFrom(buffer: { numberOfChannels: number; length: number; sampleRate: number; getChannelData(c: number): Float32Array }): AnalysisSource {
  const stereo = buffer.numberOfChannels >= 2;
  return {
    samples: downmix(buffer),
    sampleRate: buffer.sampleRate,
    left: stereo ? buffer.getChannelData(0) : undefined,
    right: stereo ? buffer.getChannelData(1) : undefined,
  };
}

export const FFT_SIZE = 2048;

/** Band edges in Hz: bass, low-mid, high-mid, treble. */
export const BANDS: [number, number][] = [
  [20, 150],
  [150, 600],
  [600, 2500],
  [2500, 12000],
];

export function downmix(buffer: { numberOfChannels: number; length: number; getChannelData(c: number): Float32Array }): Float32Array {
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i];
  }
  const inv = 1 / buffer.numberOfChannels;
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

const hann = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));

const re = new Float32Array(FFT_SIZE);
const im = new Float32Array(FFT_SIZE);

/** In-place iterative radix-2 FFT. */
export function fft(real: Float32Array, imag: Float32Array): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = real[i];
      real[i] = real[j];
      real[j] = tmp;
      tmp = imag[i];
      imag[i] = imag[j];
      imag[j] = tmp;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = real[b] * cr - imag[b] * ci;
        const xi = real[b] * ci + imag[b] * cr;
        real[b] = real[a] - xr;
        imag[b] = imag[a] - xi;
        real[a] += xr;
        imag[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Raw magnitude per band (mean of bin magnitudes), window centred on t. */
export function bandMagnitudes(src: AnalysisSource, t: number): number[] {
  const center = Math.floor(t * src.sampleRate);
  const start = center - FFT_SIZE / 2;
  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = start + i;
    re[i] = idx >= 0 && idx < src.samples.length ? src.samples[idx] * hann[i] : 0;
    im[i] = 0;
  }
  fft(re, im);
  const binHz = src.sampleRate / FFT_SIZE;
  return BANDS.map(([lo, hi]) => {
    const b0 = Math.max(1, Math.floor(lo / binHz));
    const b1 = Math.min(FFT_SIZE / 2 - 1, Math.ceil(hi / binHz));
    let sum = 0;
    for (let b = b0; b <= b1; b++) sum += Math.hypot(re[b], im[b]);
    return sum / Math.max(1, b1 - b0 + 1);
  });
}

/** Band levels mapped to roughly 0..1 via a dB scale (-60 dB .. 0 dB). */
export function fftBands(src: AnalysisSource | null, t: number): [number, number, number, number] {
  if (!src) return [0, 0, 0, 0];
  const mags = bandMagnitudes(src, t);
  const norm = 2 / (FFT_SIZE * 0.5); // hann window coherent gain ~0.5
  return mags.map((m) => {
    const db = 20 * Math.log10(m * norm + 1e-9);
    return Math.min(1, Math.max(0, (db + 60) / 60));
  }) as [number, number, number, number];
}

export const AUDIO_TEX_WIDTH = 512;

/**
 * Shadertoy-style audio texture data (512x2, one byte per texel):
 * row 0 = spectrum (first 512 FFT bins, dB mapped like WebAudio's AnalyserNode: -100..-30 dB -> 0..255),
 * row 1 = waveform (512 samples centred on t, 128 = silence).
 */
export function shadertoyAudio(src: AnalysisSource | null, t: number, out: Uint8Array): Uint8Array {
  const W = AUDIO_TEX_WIDTH;
  if (!src) {
    out.fill(0, 0, W);
    out.fill(128, W, W * 2);
    return out;
  }
  const center = Math.floor(t * src.sampleRate);
  const start = center - FFT_SIZE / 2;
  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = start + i;
    re[i] = idx >= 0 && idx < src.samples.length ? src.samples[idx] * hann[i] : 0;
    im[i] = 0;
  }
  fft(re, im);
  for (let b = 0; b < W; b++) {
    const mag = Math.hypot(re[b], im[b]) / FFT_SIZE;
    const db = 20 * Math.log10(mag + 1e-12);
    out[b] = Math.max(0, Math.min(255, Math.round(((db + 100) / 70) * 255)));
  }
  const w0 = center - W / 2;
  for (let i = 0; i < W; i++) {
    const idx = w0 + i;
    const v = idx >= 0 && idx < src.samples.length ? src.samples[idx] : 0;
    out[W + i] = Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
  }
  return out;
}

/**
 * Stereo waveform texture data (512x2, one byte per texel, 128 = silence): row 0 = left, row 1 = right,
 * 512 samples centred on t. Mono sources write the same signal to both rows.
 */
export function stereoWave(src: AnalysisSource | null, t: number, out: Uint8Array): Uint8Array {
  const W = AUDIO_TEX_WIDTH;
  if (!src) return out.fill(128, 0, W * 2);
  const w0 = Math.floor(t * src.sampleRate) - W / 2;
  const chans = [src.left ?? src.samples, src.right ?? src.samples];
  for (let c = 0; c < 2; c++) {
    const d = chans[c];
    for (let i = 0; i < W; i++) {
      const idx = w0 + i;
      const v = idx >= 0 && idx < d.length ? d[idx] : 0;
      out[c * W + i] = Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
    }
  }
  return out;
}

/** Min/max peaks for drawing a waveform with `buckets` columns. */
export function waveformPeaks(samples: Float32Array, buckets: number): Float32Array {
  const out = new Float32Array(buckets * 2);
  const per = samples.length / buckets;
  for (let b = 0; b < buckets; b++) {
    let mn = 0;
    let mx = 0;
    const s0 = Math.floor(b * per);
    const s1 = Math.min(samples.length, Math.floor((b + 1) * per));
    for (let i = s0; i < s1; i++) {
      const v = samples[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    out[b * 2] = mn;
    out[b * 2 + 1] = mx;
  }
  return out;
}

// ---- arbitrary frequency ranges (signal nodes) ----

/** Spectrum analysis rate: levels are taken on a fixed 100-a-second grid so past values can be reused. */
export const SPECTRUM_RATE = 100;
const spectraBySource = new WeakMap<AnalysisSource, Map<number, Float32Array>>();

/** dB-scaled (-60..0 dB -> 0..1) magnitude spectrum at grid frame f (FFT_SIZE / 2 bins), cached. */
export function spectrumFrame(src: AnalysisSource, f: number): Float32Array {
  let spectra = spectraBySource.get(src);
  if (!spectra) spectraBySource.set(src, (spectra = new Map()));
  const hit = spectra.get(f);
  if (hit) return hit;
  const center = Math.round((f / SPECTRUM_RATE) * src.sampleRate);
  const start = center - FFT_SIZE / 2;
  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = start + i;
    re[i] = idx >= 0 && idx < src.samples.length ? src.samples[idx] * hann[i] : 0;
    im[i] = 0;
  }
  fft(re, im);
  const norm = 2 / (FFT_SIZE * 0.5);
  const out = new Float32Array(FFT_SIZE / 2);
  for (let b = 0; b < out.length; b++) out[b] = Math.min(1, Math.max(0, (20 * Math.log10(Math.hypot(re[b], im[b]) * norm + 1e-9) + 60) / 60));
  if (spectra.size > 1200) spectra.delete(spectra.keys().next().value as number);
  spectra.set(f, out);
  return out;
}

/** Level 0..1 of the range lo..hi Hz at grid frame f: the mean of the dB-scaled bins. */
export function rangeLevelAt(src: AnalysisSource | null, f: number, lo: number, hi: number): number {
  if (!src || f < 0) return 0;
  const s = spectrumFrame(src, f);
  const binHz = src.sampleRate / FFT_SIZE;
  const b0 = Math.max(1, Math.min(s.length - 1, Math.floor(Math.min(lo, hi) / binHz)));
  const b1 = Math.max(b0, Math.min(s.length - 1, Math.ceil(Math.max(lo, hi) / binHz)));
  let sum = 0;
  for (let b = b0; b <= b1; b++) sum += s[b];
  return sum / (b1 - b0 + 1);
}
