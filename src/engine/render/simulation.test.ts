import { describe, expect, it } from 'vitest';
import { SnapshotPlan } from './simulation';
import { shaderPragmas } from '../shaders/glsl';

describe('simulation snapshots', () => {
  it('continues forward, restores the nearest snapshot behind a jump, or starts over', () => {
    const p = new SnapshotPlan(30, 16);
    expect(p.start(-1, 100)).toEqual({ from: -1, restore: false });
    for (let s = 1; s <= 200; s++) if (p.wants(s)) p.add(s);
    expect(p.steps).toEqual([30, 60, 90, 120, 150, 180]);
    // playing on
    expect(p.start(200, 203)).toEqual({ from: 200, restore: false });
    // jump back
    expect(p.start(200, 100)).toEqual({ from: 90, restore: true });
    expect(p.start(200, 20)).toEqual({ from: -1, restore: false });
    // jump forward past a snapshot ahead of the current step (after an earlier jump back)
    expect(p.start(95, 185)).toEqual({ from: 180, restore: true });
    expect(p.start(95, 110)).toEqual({ from: 95, restore: false });
  });

  it('thins snapshots to every other one when the budget is full', () => {
    const p = new SnapshotPlan(10, 4);
    const dropped: number[] = [];
    for (let s = 1; s <= 100; s++) if (p.wants(s)) dropped.push(...p.add(s));
    expect(p.steps.length).toBeLessThanOrEqual(4);
    expect(p.steps.every((s) => s % p.every === 0)).toBe(true);
    // everything dropped is gone, everything kept was never dropped
    expect(p.steps.some((s) => dropped.includes(s))).toBe(false);
    expect(p.steps.at(-1)).toBeGreaterThanOrEqual(80);
  });
});

describe('shader pragmas', () => {
  it('reads simulate and history settings, with defaults and limits', () => {
    expect(shaderPragmas('void mainImage(out vec4 c, in vec2 f) {}')).toEqual({ display: false });
    const p = shaderPragmas('#pragma simulate rate(240) scale(0.5)\nvoid mainDisplay(out vec4 c, in vec2 f) {}');
    expect(p.simulate).toEqual({ rate: 240, scale: 0.5 });
    expect(p.display).toBe(true);
    expect(shaderPragmas('#pragma simulate\n').simulate).toEqual({ rate: 60, scale: 1 });
    expect(shaderPragmas('vec4 c = historyAt(uv, 3.0);').history).toEqual({ frames: 32, scale: 0.5 });
    expect(shaderPragmas('#pragma history frames(500) scale(1)\nhistoryAt(uv, 1.0)').history).toEqual({ frames: 120, scale: 1 });
    // a commented-out mention doesn't switch history on
    expect(shaderPragmas('// historyAt(uv, 1.0)').history).toBeUndefined();
  });
});
