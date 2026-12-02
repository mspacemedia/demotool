import { describe, expect, it } from 'vitest';
import { BeatTracker } from './beatTracker';

/** Simulated kick onsets at `bpm` from `phase`, sampled at 60 fps with some jitter and noise. */
function feedKicks(tr: BeatTracker, bpm: number, phase: number, seconds: number, start = 1000) {
  const period = 60 / bpm;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let t = start; t < start + seconds; t += 1 / 60) {
    const sinceBeat = (((t - phase) % period) + period) % period;
    const kick = sinceBeat < 1 / 60 ? 1 : 0;
    const offbeat = Math.abs(sinceBeat - period / 2) < 1 / 120 ? 0.35 : 0; // hats between kicks
    tr.feed(t, kick + offbeat + rnd() * 0.08);
  }
  return start + seconds;
}

describe('BeatTracker', () => {
  for (const bpm of [96, 120, 128, 140, 174]) {
    it(`locks onto ${bpm} BPM and its phase`, () => {
      const tr = new BeatTracker();
      const phase = 1000.123;
      const end = feedKicks(tr, bpm, phase, 9);
      const e = tr.estimate()!;
      expect(e).not.toBeNull();
      expect(Math.abs(e.bpm - bpm)).toBeLessThan(bpm * 0.015);
      // the reported beat lands on a real kick (within ~2 slots)
      const period = 60 / bpm;
      const err = Math.abs(((((e.beatTime - phase) % period) + period * 1.5) % period) - period / 2);
      expect(err).toBeLessThan(0.025);
      expect(e.beatTime).toBeLessThanOrEqual(end);
      expect(e.confidence).toBeGreaterThan(0.3);
    });
  }

  it('reports nothing for silence', () => {
    const tr = new BeatTracker();
    for (let t = 0; t < 5; t += 1 / 60) tr.feed(t, 0);
    expect(tr.estimate()).toBeNull();
  });
});
