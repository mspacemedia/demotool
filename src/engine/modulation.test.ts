import { describe, expect, it } from 'vitest';
import { modSignal } from './modulation';
import { resolveParams } from './params';
import { paramPath } from './project';
import { defaultProject } from './templates';

const ctx = (beat: number, fft = [0.8, 0.4, 0.2, 0.1]) => ({ fft, beat, beatsPerBar: 4 });

describe('modulators', () => {
  it('beat pulse peaks on the beat and decays', () => {
    const m = { source: 'beat' as const, amount: 1, sharpness: 2 };
    expect(modSignal(m, ctx(3))).toBe(1);
    expect(modSignal(m, ctx(3.5))).toBeCloseTo(0.25);
    expect(modSignal(m, ctx(3.999))).toBeLessThan(0.01);
  });
  it('bar pulse only fires on downbeats', () => {
    const m = { source: 'bar' as const, amount: 1, sharpness: 1 };
    expect(modSignal(m, ctx(4))).toBe(1);
    expect(modSignal(m, ctx(5))).toBeCloseTo(0.75);
  });
  it('lfo and saw follow the beat grid', () => {
    expect(modSignal({ source: 'lfo', amount: 1, rate: 4 }, ctx(1))).toBeCloseTo(1);
    expect(modSignal({ source: 'saw', amount: 1, rate: 2 }, ctx(3))).toBeCloseTo(0.5);
    expect(modSignal({ source: 'bass', amount: 1 }, ctx(0))).toBe(0.8);
  });
  it('adds amount * signal on top of keyframes', () => {
    const p = defaultProject();
    const s = p.scenes[0];
    const n = s.graph.nodes[0];
    const path = paramPath(s.id, n.id, 'glow', 0);
    p.automation[path] = { keys: [{ t: 0, v: 2, interp: 'linear' }] };
    p.modulators = { [path]: { source: 'bass', amount: 3 } };
    expect(resolveParams(p, s.id, n, 1, ctx(0)).glow[0]).toBeCloseTo(2 + 3 * 0.8);
    expect(resolveParams(p, s.id, n, 1).glow[0]).toBe(2); // no context -> unmodulated (Inspector base value)
  });
});
