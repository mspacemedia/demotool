import { describe, expect, it } from 'vitest';
import { defaultParams, NODE_TYPES, paramSpecs } from '../graph/graph';
import { addShape2D, canConnect, ensureRender2D, makeNode } from '../graph/ops';
import type { GraphNode, ParamValues } from '../project';
import { defaultProject } from '../templates';
import { distribute, DIST } from './distribute';
import { apply, ellipsePaths, insidePaths, mul, pathLengths, pointAt, rectPath, signedArea, trs } from './geom';
import { duplicate, evalShapeNode, styledShape, type ShapeInputs } from './nodes';
import { dashPath, fillTriangles, strokeTriangles } from './tess';
import { CAP, JOIN, type Path2, type Shape2, type StrokeStyle } from './types';

const withParams = (type: string, over: ParamValues): ParamValues => ({ ...defaultParams(type), ...over });
const noInputs: ShapeInputs = { shapes: () => [] };
const node = (type: string): GraphNode => makeNode(type);

/** Total area of a flat triangle list. */
function triArea(t: number[]): number {
  let a = 0;
  for (let i = 0; i < t.length; i += 6) a += Math.abs((t[i + 2] - t[i]) * (t[i + 5] - t[i + 1]) - (t[i + 4] - t[i]) * (t[i + 3] - t[i + 1])) / 2;
  return a;
}
const stroke = (over: Partial<StrokeStyle> = {}): StrokeStyle => ({ width: 10, join: JOIN.miter, cap: CAP.butt, dash: 0, gap: 0, offset: 0, ...over });

describe('2D geometry', () => {
  it('composes affine transforms like matrices (apply the right one first)', () => {
    const m = mul(trs(100, 0, 0, 1, 1), trs(0, 0, Math.PI / 2, 2, 2));
    const [x, y] = apply(m, 1, 0);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(2);
  });

  it('turns and scales around the pivot', () => {
    const m = trs(0, 0, Math.PI, 1, 1, 50, 0);
    const [x, y] = apply(m, 50, 0);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(0);
  });

  it('builds counter-clockwise rectangles with clamped rounded corners', () => {
    const r = rectPath(200, 100, 500);
    expect(signedArea(r)).toBeGreaterThan(0);
    // radius clamps to 50: a stadium shape
    expect(signedArea(r)).toBeCloseTo(100 * 100 + Math.PI * 50 * 50, -2);
  });

  it('measures and samples paths, wrapping closed ones', () => {
    const sq: Path2 = { pts: [0, 0, 10, 0, 10, 10, 0, 10], closed: true };
    const acc = pathLengths(sq);
    expect(acc[acc.length - 1]).toBe(40);
    expect(pointAt(sq, acc, 15)).toMatchObject({ x: 10, y: 5 });
    expect(pointAt(sq, acc, 45)).toMatchObject({ x: 5, y: 0 });
  });
});

describe('2D tessellation', () => {
  it('fills rings with a hole (even-odd), whatever the winding', () => {
    const ring = ellipsePaths(100, 100, 0, 360, 0.5);
    expect(ring).toHaveLength(2);
    const area = triArea(fillTriangles(ring));
    expect(area).toBeGreaterThan(Math.PI * (100 * 100 - 50 * 50) * 0.97);
    expect(area).toBeLessThan(Math.PI * (100 * 100 - 50 * 50) * 1.01);
    // same hole with both rings wound the same way
    const same = [ring[0], { pts: ring[0].pts.map((v) => v * 0.5), closed: true }];
    expect(triArea(fillTriangles(same))).toBeCloseTo(area, -2);
  });

  it('strokes a straight line as a width × length band, square caps add half a width each end', () => {
    const line: Path2 = { pts: [0, 0, 100, 0], closed: false };
    expect(triArea(strokeTriangles([line], stroke()))).toBeCloseTo(1000);
    expect(triArea(strokeTriangles([line], stroke({ cap: CAP.square })))).toBeCloseTo(1100);
    expect(triArea(strokeTriangles([line], stroke({ cap: CAP.round })))).toBeGreaterThan(1000 + Math.PI * 25 * 0.95);
  });

  it('fills the outside of corners: miter adds the tip, bevel only the triangle', () => {
    const corner: Path2 = { pts: [0, 0, 100, 0, 100, 100], closed: false };
    const miter = triArea(strokeTriangles([corner], stroke()));
    const bevel = triArea(strokeTriangles([corner], stroke({ join: JOIN.bevel })));
    const round = triArea(strokeTriangles([corner], stroke({ join: JOIN.round })));
    // two 100 × 10 bands + bevel triangle (12.5) + miter tip (12.5)
    expect(bevel).toBeCloseTo(2000 + 12.5);
    expect(miter).toBeCloseTo(2000 + 25);
    expect(round).toBeGreaterThan(bevel);
    expect(round).toBeLessThan(miter);
  });

  it('splits lines into dashes, sliding with the offset', () => {
    const line: Path2 = { pts: [0, 0, 100, 0], closed: false };
    const dashes = dashPath(line, 10, 10, 0);
    expect(dashes).toHaveLength(5);
    expect(dashes[0].pts[0]).toBe(0);
    expect(dashes[0].pts[2]).toBeCloseTo(10);
    const moved = dashPath(line, 10, 10, 5);
    expect(moved[0].pts[2]).toBeCloseTo(5);
    expect(triArea(strokeTriangles([line], stroke({ dash: 10, gap: 10 })))).toBeCloseTo(500);
  });
});

describe('2D shape nodes', () => {
  it('every 2D node type has unique param names and defaults that match their sizes', () => {
    for (const [type, def] of Object.entries(NODE_TYPES)) {
      if (def.category !== '2d' && type !== 'render2d') continue;
      const specs = paramSpecs(node(type));
      const names = specs.map((s) => s.name);
      expect(new Set(names).size, type).toBe(names.length);
      for (const s of specs) expect(s.default.length, `${type}.${s.name}`).toBe(s.size);
    }
  });

  it('makes a styled rectangle with its transform', () => {
    const [s] = evalShapeNode(node('rect2d'), withParams('rect2d', { position: [50, 0], stroke: [1] }), noInputs);
    expect(s.fill).not.toBeNull();
    expect(s.stroke).not.toBeNull();
    expect(apply(s.xf, 0, 0)).toEqual([50, 0]);
    expect(evalShapeNode(node('rect2d'), withParams('rect2d', { visible: [0] }), noInputs)).toEqual([]);
  });

  it('lays gradients across the shape bounds', () => {
    const [s] = styledShape(withParams('rect2d', { gradient: [1], gradientAngle: [0] }), [rectPath(200, 100, 0)], 'r');
    expect(s.fill!.from[0]).toBeCloseTo(-100);
    expect(s.fill!.to[0]).toBeCloseTo(100);
    expect(s.fill!.from[1]).toBeCloseTo(0);
  });

  it('Group moves its shapes together and fades them', () => {
    const rect = evalShapeNode(node('rect2d'), withParams('rect2d', {}), noInputs);
    const out = evalShapeNode(node('group2d'), withParams('group2d', { position: [0, 100], opacity: [0.5] }), { shapes: () => [rect, rect] });
    expect(out).toHaveLength(2);
    expect(apply(out[1].xf, 0, 0)).toEqual([0, 100]);
    expect(out[0].opacity).toBe(0.5);
  });
});

describe('Duplicator', () => {
  const dot = (): Shape2[] => evalShapeNode(node('ellipse2d'), withParams('ellipse2d', {}), noInputs);

  it('lays out grids row by row from the top left, centred', () => {
    const slots = distribute(withParams('duplicator', { distribution: [DIST.grid], grid: [3, 2], spacing: [100, 100] }), null);
    expect(slots.map((s) => [s.x, s.y])).toEqual([[-100, 50], [0, 50], [100, 50], [-100, -50], [0, -50], [100, -50]]);
  });

  it('spreads radial copies over a full circle without doubling the first', () => {
    const slots = distribute(withParams('duplicator', { distribution: [DIST.radial], count: [4], radius: [100], startAngle: [0] }), null);
    expect(slots[1].x).toBeCloseTo(0);
    expect(slots[1].y).toBeCloseTo(100);
    expect(slots[3].y).toBeCloseTo(-100);
  });

  it('puts copies along a path, inside a shape and on its corners', () => {
    const sq: Path2 = { pts: [0, 0, 100, 0, 100, 100, 0, 100], closed: true };
    const along = distribute(withParams('duplicator', { distribution: [DIST.path], count: [4] }), [sq]);
    expect(along.map((s) => [Math.round(s.x), Math.round(s.y)])).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
    const inside = distribute(withParams('duplicator', { distribution: [DIST.inside], count: [50] }), [sq]);
    expect(inside).toHaveLength(50);
    expect(inside.every((s) => insidePaths([sq], s.x, s.y))).toBe(true);
    expect(distribute(withParams('duplicator', { distribution: [DIST.corners] }), [sq])).toHaveLength(4);
  });

  it('keeps random copies apart with a minimum distance, the same every time', () => {
    const p = withParams('duplicator', { distribution: [DIST.random], count: [40], area: [1000, 1000], minDistance: [80], seed: [3] });
    const a = distribute(p, null);
    expect(a).toEqual(distribute(p, null));
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) expect(Math.hypot(a[i].x - a[j].x, a[i].y - a[j].y)).toBeGreaterThanOrEqual(80);
  });

  it('cycles through several wired shapes and numbers the copies', () => {
    const star = evalShapeNode(node('star2d'), withParams('star2d', {}), noInputs);
    const out = duplicate(withParams('duplicator', { distribution: [DIST.linear], count: [4] }), [dot(), star], null);
    expect(out.map((s) => s.key.slice(0, 3))).toEqual(['ell', 'sta', 'ell', 'sta']);
    expect(out.map((s) => s.index)).toEqual([0, 1, 2, 3]);
  });

  it('reveals copies one after another, from either end', () => {
    const p = (rev: number) => withParams('duplicator', { distribution: [DIST.linear], count: [4], reveal: [0.5], revealReverse: [rev] });
    expect(duplicate(p(0), [dot()], null).map((s) => s.index)).toEqual([0, 1]);
    expect(duplicate(p(1), [dot()], null).map((s) => s.index)).toEqual([2, 3]);
  });
});

describe('2D graph ops', () => {
  it('adds a Render 2D as the output source and wires new shapes into it', () => {
    const project = defaultProject();
    const scene = project.scenes[0];
    const shape = addShape2D(scene, 'rect2d');
    const r2d = ensureRender2D(scene);
    expect(scene.graph.edges.some((e) => e.from === shape.id && e.to === r2d.id && e.toPort === 'shapes')).toBe(true);
    const out = scene.graph.nodes.find((n) => n.type === 'output')!;
    expect(scene.graph.edges.some((e) => e.to === out.id && (e.from === r2d.id || scene.graph.nodes.some((n) => n.id === e.from)))).toBe(true);
    expect(canConnect(scene, shape.id, 'shape', r2d.id, 'shapes')).toBe(true);
    expect(canConnect(scene, shape.id, 'shape', r2d.id, 'background')).toBe(false);
  });
});
