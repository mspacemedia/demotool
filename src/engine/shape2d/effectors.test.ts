import { describe, expect, it } from 'vitest';
import { defaultParams } from '../graph/graph';
import { makeField } from '../fields';
import { makeNode } from '../graph/ops';
import type { ParamValues } from '../project';
import { DIST } from './distribute';
import { applyEffectors, ease, makeEffector, springKernel, staggerRank, type CopyState, type EffectorEnv } from './effectors';
import { apply } from './geom';
import { duplicate, evalShapeNode, group, type ShapeInputs } from './nodes';
import type { Shape2 } from './types';

const P = (type: string, over: ParamValues): ParamValues => ({ ...defaultParams(type), ...over });
const env = (t: number, over: Partial<EffectorEnv> = {}): EffectorEnv => ({ t, beat: t * 2, beatsPerBar: 4, ...over });
const noInputs: ShapeInputs = { shapes: () => [] };
const dot = (): Shape2[] => evalShapeNode(makeNode('ellipse2d'), P('ellipse2d', {}), noInputs);
const line = (count: number, over: ParamValues = {}) => P('duplicator', { distribution: [DIST.linear], count: [count], spacing: [100, 0], ...over });
const pos = (s: Shape2) => apply(s.xf, 0, 0);
const copy = (i: number, n: number): CopyState => ({ i, n, u: n > 1 ? i / (n - 1) : 0, x: 0, y: 0, rot: 0, sx: 1, sy: 1, opacity: 1, tint: null, tintAmount: 0, dt: 0, wx: 0, wy: 0 });

describe('effector values', () => {
  it('eases run from 0 to 1, back and elastic overshoot on the way', () => {
    for (let k = 0; k < 7; k++) {
      expect(ease(k, 0)).toBeCloseTo(0);
      expect(ease(k, 1)).toBeCloseTo(1);
    }
    expect(Math.max(...[0.5, 0.6, 0.7, 0.8, 0.9].map((x) => ease(4, x)))).toBeGreaterThan(1);
  });

  it('orders a stagger from either end, the centre or the ends', () => {
    expect([0, 1, 2, 3, 4].map((i) => staggerRank(0, i, 5, 1))).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(staggerRank(1, 0, 5, 1)).toBe(1);
    expect(staggerRank(2, 2, 5, 1)).toBe(0);
    expect(staggerRank(3, 0, 5, 1)).toBe(0);
  });

  it('stagger: copies start out moved and arrive one after another', () => {
    const p = P('effStagger', { start: [1], duration: [1], spread: [2], ease: [0], move: [0, -100], scaleBy: [0, 0], fade: [0] });
    const at = (t: number) => {
      const e = makeEffector('effStagger', p, env(t));
      return [0, 1, 2].map((i) => {
        const c = copy(i, 3);
        applyEffectors(c, [e]);
        return c.y;
      });
    };
    expect(at(0)).toEqual([-100, -100, -100]);
    expect(at(1.5)).toEqual([-50, -100, -100]);
    expect(at(2.5)).toEqual([0, -50, -100]);
    expect(at(10)).toEqual([0, 0, 0]);
  });

  it('noise and random are the same every time (seek-exact)', () => {
    for (const type of ['effNoise', 'effRandom', 'effOscillator']) {
      const p = P(type, { changeRate: [3] });
      const a = makeEffector(type, p, env(2.3)), b = makeEffector(type, p, env(2.3));
      for (let i = 0; i < 10; i++) {
        const c = { ...copy(i, 10), wx: i * 37, wy: i * 11 };
        expect(a.value(c, 0)).toBe(b.value(c, 0));
        expect(Math.abs(a.value(c, 1))).toBeLessThanOrEqual(1);
      }
    }
  });

  it('steps cycle through their values, every n copies, shifted', () => {
    const e = makeEffector('effStep', P('effStep', { values: [1, 2, 3, 4], steps: [3], every: [2], stepShift: [1] }), env(0));
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => e.value(copy(i, 7), 0))).toEqual([2, 2, 3, 3, 1, 1, 2]);
  });

  it('beat pulses ripple along the copies', () => {
    const e = makeEffector('effBeat', P('effBeat', { ripple: [0.5] }), env(0, { beat: 3 }));
    expect(e.value(copy(0, 3), 0)).toBeCloseTo(1);
    expect(e.value(copy(2, 3), 0)).toBeCloseTo(0.5 ** 3);
  });

  it('spring kernel weights sum to 1, so a still effector stays exactly where it is', () => {
    for (const d of [0.2, 1, 1.5]) expect(springKernel(10, d).reduce((s, k) => s + k.w, 0)).toBeCloseTo(1);
    const still = makeEffector('effStep', P('effStep', { values: [0.7, 0, 0, 0], steps: [1] }), env(0));
    const sp = makeEffector('effSpring', P('effSpring', {}), env(5, { inner: () => still }));
    expect(sp.value(copy(0, 1), 0)).toBeCloseTo(0.7);
  });

  it('spring lags behind a jump and overshoots when underdamped', () => {
    // inner value jumps from 0 to 1 at t = 1
    const step = (t: number) => makeEffector('effStep', P('effStep', { values: [t >= 1 ? 1 : 0, 0, 0, 0], steps: [1] }), env(t));
    const at = (t: number, damping: number) => makeEffector('effSpring', P('effSpring', { damping: [damping], stiffness: [12] }), env(t, { inner: (ago) => step(t - ago) })).value(copy(0, 1), 0);
    expect(at(1.02, 0.3)).toBeLessThan(0.2);
    const peak = Math.max(...[1.1, 1.2, 1.3, 1.4, 1.5].map((t) => at(t, 0.3)));
    expect(peak).toBeGreaterThan(1.05);
    expect(at(4, 0.3)).toBeCloseTo(1, 1);
    expect(Math.max(...[1.1, 1.2, 1.3, 1.5, 2].map((t) => at(t, 1.2)))).toBeLessThanOrEqual(1.0001);
  });
});

describe('applying effectors', () => {
  it('stacks effectors in wire order: Add, then Set overrides', () => {
    const add = makeEffector('effStep', P('effStep', { values: [1, 1, 1, 1], move: [50, 0] }), env(0));
    const set = makeEffector('effStep', P('effStep', { values: [1, 1, 1, 1], mode: [1], move: [10, 0], strength: [1] }), env(0));
    const c1 = copy(0, 1);
    applyEffectors(c1, [add, set]);
    expect(c1.x).toBe(10);
    const c2 = copy(0, 1);
    applyEffectors(c2, [set, add]);
    expect(c2.x).toBe(60);
  });

  it('weights by the index ramp and a field falloff', () => {
    const p = P('effStep', { values: [1, 1, 1, 1], move: [100, 0], ramp: [0, 1] });
    const e = makeEffector('effStep', p, env(0));
    const xs = [0, 1, 2].map((i) => {
      const c = copy(i, 3);
      applyEffectors(c, [e]);
      return c.x;
    });
    expect(xs).toEqual([0, 50, 100]);
    // a hard-edged sphere field of radius 1 unit = 100 px at the origin
    const field = makeField({ shape: [0], scale: [1, 1, 1], softness: [0] }, 0);
    const f = makeEffector('effStep', P('effStep', { values: [1, 1, 1, 1], move: [100, 0] }), env(0, { field }));
    const inside = { ...copy(0, 1), wx: 50 }, outside = { ...copy(0, 1), wx: 150 };
    applyEffectors(inside, [f]);
    applyEffectors(outside, [f]);
    expect(inside.x).toBe(100);
    expect(outside.x).toBe(0);
  });

  it('look at turns copies towards the target', () => {
    const e = makeEffector('effLookAt', P('effLookAt', { target: [0, 100], aimOffset: [0] }), env(0));
    const c = copy(0, 1);
    applyEffectors(c, [e]);
    expect(c.rot).toBeCloseTo(Math.PI / 2);
  });

  it('tints copies by their value', () => {
    const e = makeEffector('effStep', P('effStep', { values: [0, 1, 0, 0], tint: [0, 0, 1], tintAmount: [1] }), env(0));
    const out = duplicate(line(2), [dot()], null, [e]);
    expect(out[0].fill!.a.slice(0, 3)).toEqual(dot()[0].fill!.a.slice(0, 3));
    expect(out[1].fill!.a.slice(0, 3)).toEqual([0, 0, 1]);
  });
});

describe('Duplicator and Group with effectors', () => {
  it('moves the Duplicator copies, and copies that fade out entirely are dropped', () => {
    const e = makeEffector('effStep', P('effStep', { values: [0, 1, 0, 0], move: [0, 30], fade: [-1] }), env(0));
    const out = duplicate(line(3), [dot()], null, [e]);
    expect(out.map((s) => s.index)).toEqual([0, 2]);
    expect(pos(out[0])[1]).toBe(0);
  });

  it('plays the copied shapes with a time offset per copy', () => {
    const seen: number[] = [];
    const at = (dt: number) => {
      seen.push(dt);
      return [dot()];
    };
    duplicate(line(4, { timeOffset: [0.5] }), [dot()], null, [], at);
    expect(seen).toEqual([0.5, 1, 1.5]);
  });

  it('Group effectors act on each shape around its own origin (letters turn in place)', () => {
    const a = { ...dot()[0], xf: [1, 0, 0, 1, 100, 0] as Shape2['xf'] };
    const e = makeEffector('effStep', P('effStep', { values: [1, 1, 1, 1], turn: [90], scaleBy: [0, 0] }), env(0));
    const [s] = group(P('group2d', {}), [[a]], [e]);
    expect(pos(s)[0]).toBeCloseTo(100);
    const [x, y] = apply(s.xf, 10, 0);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(10);
  });
});
