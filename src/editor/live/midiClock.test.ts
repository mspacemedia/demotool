import { describe, expect, it } from 'vitest';
import { clockAnchor, MidiClock } from './midiClock';

const jitter = (i: number) => (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.002; // up to ±2 ms

describe('MIDI clock', () => {
  it('locks to the tempo and the downbeat after Start, through jitter', () => {
    const c = new MidiClock();
    c.start();
    const t0 = 100, beat = 60 / 128;
    for (let i = 0; i < 200; i++) c.tick(t0 + (i * beat) / 24 + jitter(i));
    const l = c.lock()!;
    expect(l.bpm).toBeCloseTo(128, 0);
    expect(Math.abs(l.anchor - t0)).toBeLessThan(0.003);
    expect(clockAnchor(l, c.positioned, 0)).toBe(l.anchor);
  });

  it('without Start keeps the beat count and only fixes the phase', () => {
    const c = new MidiClock();
    const beat = 60 / 120;
    for (let i = 0; i < 60; i++) c.tick(50.123 + (i * beat) / 24);
    const l = c.lock()!;
    expect(c.positioned).toBe(false);
    // our clock thinks beat 0 was at 10.3: the phase moves to the MIDI beats, the anchor stays near 10.3
    const a = clockAnchor(l, false, 10.3);
    expect(Math.abs(a - 10.3)).toBeLessThanOrEqual(beat / 2 + 1e-9);
    const phase = (((50.123 - a) / beat) % 1 + 1) % 1;
    expect(Math.min(phase, 1 - phase)).toBeLessThan(1e-6);
  });

  it('follows a tempo change and drops out when the ticks stop', () => {
    const c = new MidiClock();
    c.start();
    let t = 0;
    for (let i = 0; i < 100; i++) c.tick((t += 60 / 100 / 24));
    for (let i = 0; i < 60; i++) c.tick((t += 60 / 140 / 24));
    expect(c.lock()!.bpm).toBeCloseTo(140, 3);
    expect(c.live(t + 0.1)).toBe(true);
    expect(c.live(t + 1)).toBe(false);
    c.stop();
    expect(c.live(t)).toBe(false);
  });
});
