import { describe, expect, it } from 'vitest';
import { evalTone, identityCurve, type CurvePoint } from './toneCurve';
import { parseUniforms } from './shaders/glsl';
import { FX } from './fx';

describe('tone curves', () => {
  it('the diagonal changes nothing', () => {
    const p = identityCurve(5);
    for (let x = 0; x <= 1; x += 0.05) expect(evalTone(p, x)).toBeCloseTo(x, 6);
  });

  it('passes through its points and never overshoots', () => {
    const p: CurvePoint[] = [[0, 0], [0.25, 0.1], [0.5, 0.5], [0.75, 0.95], [1, 1]];
    for (const [x, y] of p) expect(evalTone(p, x)).toBeCloseTo(y, 6);
    let prev = -1;
    for (let x = 0; x <= 1.0001; x += 0.01) {
      const y = evalTone(p, x);
      expect(y).toBeGreaterThanOrEqual(-1e-9);
      expect(y).toBeLessThanOrEqual(1 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9); // rising points give a rising curve
      prev = y;
    }
  });

  it('stays between neighbours on a peak, and holds flat outside the end points', () => {
    const p: CurvePoint[] = [[0.1, 0.2], [0.3, 0.9], [0.5, 0.9], [0.7, 0.1], [0.9, 0.3]];
    for (let x = 0.3; x <= 0.5; x += 0.01) expect(evalTone(p, x)).toBeLessThanOrEqual(0.9 + 1e-9);
    expect(evalTone(p, 0)).toBe(0.2);
    expect(evalTone(p, 1)).toBe(0.3);
  });

  it('copes with points out of order (as keyframes can make them)', () => {
    const p: CurvePoint[] = [[0, 0], [0.6, 0.3], [0.4, 0.7], [0.75, 0.75], [1, 1]];
    for (let x = 0; x <= 1; x += 0.05) expect(Number.isFinite(evalTone(p, x))).toBe(true);
  });

  it('the Curves effect exposes four curves of five points', () => {
    const fx = FX.find((f) => f.key === 'curves')!;
    const pts = parseUniforms(fx.code!).filter((u) => u.curve);
    expect(pts.length).toBe(20);
    expect([...new Set(pts.map((u) => u.curve))]).toEqual(['RGB', 'Red', 'Green', 'Blue']);
    expect(pts.every((u) => u.type === 'vec2' && u.default[0] === u.default[1])).toBe(true);
  });
});
