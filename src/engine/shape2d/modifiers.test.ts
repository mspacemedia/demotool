import { describe, expect, it } from 'vitest';
import { defaultParams, NODE_TYPES, paramSpecs } from '../graph/graph';
import { makeNode } from '../graph/ops';
import type { ParamValues } from '../project';
import { connect, follow, plexusPairs, pointsOf, smoothThrough } from './chains';
import { apply, ellipsePaths, pathLengths, rectPath, signedArea } from './geom';
import { booleanPaths, modifyShapes, offsetPaths, outlinePaths, resamplePaths, roundPaths, trimPaths, warpPaths } from './modifiers';
import { evalShapeNode, type ShapeInputs } from './nodes';
import type { Path2, Shape2 } from './types';

const P = (type: string, over: ParamValues): ParamValues => ({ ...defaultParams(type), ...over });
const area = (paths: Path2[]) => paths.reduce((s, p) => s + signedArea(p), 0);
const len = (p: Path2) => pathLengths(p)[pathLengths(p).length - 1];
const square = (s = 100): Path2 => rectPath(s, s, 0);
const noInputs: ShapeInputs = { shapes: () => [] };
const rect = (over: ParamValues = {}): Shape2[] => evalShapeNode(makeNode('rect2d'), P('rect2d', over), noInputs);

describe('shape modifiers', () => {
  it('every modifier and chain node has unique param names', () => {
    for (const type of ['trimPath', 'roundCorners', 'offsetPath', 'outlineStroke', 'boolean2d', 'resample2d', 'warp2d', 'follow2d', 'connect2d']) {
      expect(NODE_TYPES[type], type).toBeDefined();
      const names = paramSpecs(makeNode(type)).map((s) => s.name);
      expect(new Set(names).size, type).toBe(names.length);
    }
  });

  it('trims a path to a part of its length, wrapping round closed outlines', () => {
    const half = trimPaths([square()], 0, 0.5, 0, false);
    expect(half).toHaveLength(1);
    expect(half[0].closed).toBe(false);
    expect(len(half[0])).toBeCloseTo(200);
    // offset 0.9: from 90% round past the start to 40%
    expect(len(trimPaths([square()], 0, 0.5, 0.9, false)[0])).toBeCloseTo(200);
    expect(trimPaths([square()], 0.3, 0.3, 0, false)).toEqual([]);
    expect(trimPaths([square()], 0, 1, 0, false)[0].closed).toBe(true);
  });

  it('trims all paths as one line: the first is drawn before the second starts', () => {
    const a: Path2 = { pts: [0, 0, 100, 0], closed: false }, b: Path2 = { pts: [0, 10, 100, 10], closed: false };
    const out = trimPaths([a, b], 0, 0.25, 0, true);
    expect(out).toHaveLength(1);
    expect(len(out[0])).toBeCloseTo(50);
  });

  it('rounds corners: a square with round corners loses the corner area', () => {
    const r = roundPaths([square()], 20)[0];
    expect(Math.abs(area([r]) - (100 * 100 - (4 - Math.PI) * 20 * 20))).toBeLessThan(15); // arcs are flattened
  });

  it('grows and shrinks outlines; holes shrink as the outline grows', () => {
    expect(area(offsetPaths([square()], 10, 0))).toBeCloseTo(120 * 120, -1);
    expect(area(offsetPaths([square()], -10, 0))).toBeCloseTo(80 * 80, -1);
    const ring = ellipsePaths(100, 100, 0, 360, 0.5);
    const grown = offsetPaths(ring, 10, 1);
    expect(Math.abs(area(grown))).toBeCloseTo(Math.PI * (110 * 110 - 40 * 40), -3);
  });

  it('turns a stroke into its filled outline', () => {
    const out = outlinePaths([{ pts: [0, 0, 100, 0], closed: false }], 10, 0, 0);
    expect(Math.abs(area(out))).toBeCloseTo(1000, -1);
    const [s] = modifyShapes('outlineStroke', {}, rect({ stroke: [1], strokeWidth: [10] }), [], 0);
    expect(s.fill).toEqual(rect({ stroke: [1] })[0].stroke);
    expect(s.stroke).toBeNull();
  });

  it('combines outlines with booleans', () => {
    const a = [square()], b = [{ pts: square().pts.map((v, i) => (i % 2 ? v : v + 50)), closed: true }];
    expect(Math.abs(area(booleanPaths(a, b, 0)))).toBeCloseTo(15000, -1);
    expect(Math.abs(area(booleanPaths(a, b, 1)))).toBeCloseTo(5000, -1);
    expect(Math.abs(area(booleanPaths(a, b, 2)))).toBeCloseTo(5000, -1);
    expect(Math.abs(area(booleanPaths(a, b, 3)))).toBeCloseTo(10000, -1);
  });

  it('booleans work in Render 2D space: moved shapes overlap where they are drawn', () => {
    const a = rect({ rectSize: [100, 100] });
    const b = rect({ rectSize: [100, 100], position: [50, 0] });
    const [u] = modifyShapes('boolean2d', P('boolean2d', { op: [0] }), a, b, 0);
    expect(Math.abs(area(u.paths))).toBeCloseTo(15000, -1);
    expect(apply(u.xf, 1, 1)).toEqual([1, 1]);
  });

  it('resamples outlines evenly and warps them', () => {
    const r = resamplePaths([square()], 10)[0];
    expect(r.pts.length / 2).toBe(40);
    const w = warpPaths([{ pts: [0, 0, 200, 0], closed: false }], P('warp2d', { amount: [20], wavelength: [100], speed: [0] }), 0)[0];
    expect(w.pts.length / 2).toBeGreaterThan(10);
    expect(Math.max(...w.pts.filter((_, i) => i % 2))).toBeCloseTo(20, 0);
  });

  it('passes shapes through unchanged when switched off', () => {
    const shapes = rect();
    const out = evalShapeNode(makeNode('roundCorners'), P('roundCorners', { enabled: [0] }), { shapes: () => [shapes] });
    expect(out).toEqual(shapes);
  });

  it('keeps copies instanced: modified copies of one shape share a key', () => {
    const two = [...rect(), ...rect({ position: [300, 0] })];
    const out = modifyShapes('roundCorners', P('roundCorners', {}), two, [], 0);
    expect(out[0].key).toBe(out[1].key);
    expect(out[0].paths).toBe(out[1].paths);
  });
});

describe('chains', () => {
  it('Follow: link n is where the leader was n × delay ago, turned along its path', () => {
    // leader moves right at 100 px/s
    const leaderAt = (ago: number) => ({ x: 100 * (2 - ago), y: 0, rot: 0, scale: 1 });
    const out = follow(P('follow2d', { count: [3], delay: [0.5], taper: [1], fadeTail: [1] }), [rect({ rectSize: [10, 10] })], leaderAt);
    expect(out.map((s) => apply(s.xf, 0, 0)[0])).toEqual([200, 150, 100]);
    expect(out.map((s) => s.index)).toEqual([0, 1, 2]);
    // moving right: no turn
    expect(out[1].xf[1]).toBeCloseTo(0);
  });

  it('Follow tapers and fades towards the tail', () => {
    const out = follow(P('follow2d', { count: [3], taper: [0.5], fadeTail: [0] }), [rect()], () => ({ x: 0, y: 0, rot: 0, scale: 1 }));
    expect(out[2].xf[0]).toBeCloseTo(0.5);
    expect(out[2].opacity).toBeCloseTo(0);
  });

  it('Connect finds one point per copy and draws a line through them', () => {
    const shapes = [0, 1, 2].map((i) => ({ ...rect()[0], xf: [1, 0, 0, 1, i * 100, 0] as Shape2['xf'], index: i }));
    expect(pointsOf(shapes)).toEqual([[0, 0], [100, 0], [200, 0]]);
    const [line] = connect(P('connect2d', {}), shapes);
    expect(line.paths[0].pts).toEqual([0, 0, 100, 0, 200, 0]);
    expect(line.stroke).not.toBeNull();
    expect(smoothThrough([[0, 0], [100, 50], [200, 0]], false, 0.5).length).toBeGreaterThan(6);
  });

  it('plexus joins the nearest neighbours, at most max links each, as instanced unit lines', () => {
    const pts: [number, number][] = [[0, 0], [10, 0], [20, 0], [500, 0]];
    expect(plexusPairs(pts, 15, 4).map(([a, b]) => [a, b])).toEqual([[0, 1], [1, 2]]);
    expect(plexusPairs([[0, 0], [1, 0], [2, 0], [3, 0]], 10, 1)).toHaveLength(2);
    const shapes = pts.map((p, i) => ({ ...rect()[0], xf: [1, 0, 0, 1, p[0], p[1]] as Shape2['xf'], index: i }));
    const lines = connect(P('connect2d', { connectMode: [1], maxDistance: [15] }), shapes);
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.key === 'unitline')).toBe(true);
    expect(apply(lines[0].xf, 1, 0)).toEqual([10, 0]);
    // the stroke keeps its width: the y axis is not scaled
    expect(Math.hypot(lines[0].xf[2], lines[0].xf[3])).toBeCloseTo(1);
  });
});
