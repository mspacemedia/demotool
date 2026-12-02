import { describe, expect, it } from 'vitest';
import { hitAge, hitPulse, hitStrength, hitTimes } from './hits';

/** Kicks every `period` s, quiet hats in between, a constant bass note. */
function track(sr: number, secs: number, period: number, kickGain = 0.9, hatGain = 0.3) {
  const out = new Float32Array(sr * secs);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const tb = t % period;
    const th = (t + period / 2) % period;
    out[i] =
      Math.sin(2 * Math.PI * (50 + 100 * Math.exp(-tb * 30)) * tb) * Math.exp(-tb * 10) * kickGain +
      rnd() * Math.exp(-th * 60) * hatGain +
      Math.sin(2 * Math.PI * 82 * t) * 0.05;
  }
  return out;
}

describe('hit detection', () => {
  const sr = 22050;
  const period = 60 / 128;
  const s = track(sr, 10, period);

  it('finds one hit per kick in the kick band (hats ignored)', () => {
    const times = hitTimes(hitStrength(s, sr, 'kick'), 0.35).filter((t) => t > 1);
    const expected = Math.floor((10 - 1) / period);
    expect(Math.abs(times.length - expected)).toBeLessThanOrEqual(1);
    // every hit sits on a kick (within 30 ms)
    for (const t of times) {
      const off = t % period;
      expect(Math.min(off, period - off)).toBeLessThan(0.03);
    }
  });

  it('full range also hears the hats; a higher threshold drops them again', () => {
    const full = hitStrength(s, sr, 'full');
    const many = hitTimes(full, 0.1).filter((t) => t > 1).length;
    const kicksOnly = hitTimes(full, 0.8).filter((t) => t > 1).length;
    expect(many).toBeGreaterThan(kicksOnly);
  });

  it('is independent of the volume', () => {
    const quiet = s.map((v) => v * 0.1);
    const a = hitTimes(hitStrength(s, sr, 'kick'), 0.35).length;
    const b = hitTimes(hitStrength(quiet, sr, 'kick'), 0.35).length;
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
  });

  it('age and pulse', () => {
    expect(hitAge([1, 2, 3], 2.5)).toBeCloseTo(0.5);
    expect(hitAge([1, 2, 3], 0.5)).toBe(Infinity);
    expect(hitPulse(0)).toBe(1);
    expect(hitPulse(Infinity)).toBe(0);
    expect(hitPulse(0.2)).toBeLessThan(0.3);
  });
});
