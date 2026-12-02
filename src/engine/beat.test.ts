import { describe, expect, it } from 'vitest';
import { detectBeats, tapTempo } from './beat';

/** Synthetic track: kick on every downbeat, hats/snare on other beats, plus noise. */
function synth(bpm: number, offset: number, seconds: number, sr = 22050): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sr));
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) out[i] = rnd() * 0.01;
  const period = 60 / bpm;
  for (let beat = 0; ; beat++) {
    const t = offset + beat * period - period * 4 * Math.ceil(offset / (period * 4));
    if (t >= seconds) break;
    if (t < 0) continue;
    const s0 = Math.floor(t * sr);
    const downbeat = Math.round((t - offset) / period) % 4 === 0;
    for (let i = 0; i < sr * 0.15 && s0 + i < out.length; i++) {
      const tt = i / sr;
      if (downbeat) out[s0 + i] += 0.9 * Math.sin(2 * Math.PI * (60 + 80 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 12); // kick
      else out[s0 + i] += 0.4 * rnd() * Math.exp(-tt * 40); // hat
    }
  }
  return out;
}

describe('beat detection', () => {
  for (const [bpm, offset] of [[128, 0.3], [95, 1.1], [174, 0.05], [140, 0.8]] as const) {
    it(`finds ${bpm} BPM and the downbeat at ${offset}s`, () => {
      const sr = 22050;
      const res = detectBeats(synth(bpm, offset, 30, sr), sr);
      expect(res.bpm).toBe(bpm);
      const bar = (60 / bpm) * 4;
      const err = Math.min(Math.abs(res.offset - offset), bar - Math.abs(res.offset - offset));
      expect(err).toBeLessThan(0.03);
      expect(res.confidence).toBeGreaterThan(0.2);
    });
  }
  it('works at 44.1 kHz', () => {
    const res = detectBeats(synth(120, 0.5, 20, 44100), 44100);
    expect(res.bpm).toBe(120);
    expect(Math.abs(res.offset - 0.5)).toBeLessThan(0.03);
  });
  it.each([44100, 48000])('locks onto the exact tempo and the on-beat phase at %i Hz (regression: 128 read as 127.65, off-beat hats)', (sr) => {
    // same signal as the browser smoke test: loud downbeat kick, softer beat kicks + noise, off-beat hats
    const secs = 40;
    const bpm = 128;
    const offset = 0.37;
    const data = new Float32Array(sr * secs);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const period = 60 / bpm;
    for (let b = 0; ; b++) {
      const t = offset + b * period;
      if (t >= secs) break;
      const s0 = Math.floor(t * sr);
      const down = b % 4 === 0;
      for (let i = 0; i < sr * 0.2 && s0 + i < data.length; i++) {
        const tt = i / sr;
        data[s0 + i] += down
          ? 0.9 * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-tt * 25)) * tt) * Math.exp(-tt * 10)
          : 0.3 * Math.sin(2 * Math.PI * (70 + 60 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 14) + 0.25 * rnd() * Math.exp(-tt * 50);
      }
      const h0 = Math.floor((t + period / 2) * sr);
      for (let i = 0; i < sr * 0.03 && h0 + i < data.length; i++) data[h0 + i] += 0.12 * rnd() * Math.exp(-(i / sr) * 120);
    }
    const res = detectBeats(data, sr);
    expect(res.bpm).toBe(128);
    expect(Math.abs(res.offset - offset)).toBeLessThan(0.02);
  });
  it('tap tempo uses the median interval', () => {
    expect(tapTempo([0, 0.5, 1.0, 1.52, 2.0])).toBe(120);
    expect(tapTempo([0, 1])).toBeNull();
  });
});
