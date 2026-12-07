import { describe, expect, it } from 'vitest';
import { makeNode } from '../graph/ops';
import { cubicAt, fitStroke, flattenBezier, insertOnSegment, nearestOnPath, segment, splitCubic, type BezierPoint } from './bezier';
import { evalShapeNode } from './nodes';

const S: BezierPoint[] = [
  { a: [-100, 0], hin: [0, 0], hout: [50, 80] },
  { a: [100, 0], hin: [-50, 80], hout: [0, 0] },
];

describe('Bezier paths', () => {
  it('flattens straight segments to their ends and curves to many points', () => {
    const line = flattenBezier([{ a: [0, 0], hin: [0, 0], hout: [0, 0] }, { a: [10, 0], hin: [0, 0], hout: [0, 0] }], false);
    expect(line.pts).toEqual([0, 0, 10, 0]);
    const arch = flattenBezier(S, false);
    expect(arch.pts.length / 2).toBeGreaterThan(8);
    expect(arch.pts.slice(-2)).toEqual([100, 0]);
    // the arch bulges up
    expect(Math.max(...arch.pts.filter((_, i) => i % 2 === 1))).toBeGreaterThan(50);
  });

  it('a closed path does not repeat its first point', () => {
    const sq: BezierPoint[] = [[0, 0], [10, 0], [10, 10], [0, 10]].map((a) => ({ a: a as [number, number], hin: [0, 0], hout: [0, 0] }));
    expect(flattenBezier(sq, true)).toEqual({ pts: [0, 0, 10, 0, 10, 10, 0, 10], closed: true });
  });

  it('splitting a segment keeps its shape', () => {
    const c = segment(S, 0);
    const [l, r] = splitCubic(c, 0.3);
    for (const u of [0.1, 0.5, 0.9]) {
      const a = cubicAt(l, u), b = cubicAt(c, 0.3 * u);
      expect(a[0]).toBeCloseTo(b[0]);
      expect(a[1]).toBeCloseTo(b[1]);
      const p = cubicAt(r, u), q = cubicAt(c, 0.3 + 0.7 * u);
      expect(p[0]).toBeCloseTo(q[0]);
      expect(p[1]).toBeCloseTo(q[1]);
    }
  });

  it('inserting a point on the curve keeps the curve', () => {
    const { points, index } = insertOnSegment(S, 0, 0.5);
    expect(index).toBe(1);
    expect(points).toHaveLength(3);
    const mid = cubicAt(segment(S, 0), 0.5);
    expect(points[1].a[0]).toBeCloseTo(mid[0]);
    expect(points[1].a[1]).toBeCloseTo(mid[1]);
    const before = cubicAt(segment(S, 0), 0.25), after = cubicAt(segment(points, 0), 0.5);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it('finds the nearest point on the path', () => {
    const top = cubicAt(segment(S, 0), 0.5);
    const near = nearestOnPath(S, false, top[0], top[1] + 5)!;
    expect(near.seg).toBe(0);
    expect(near.t).toBeCloseTo(0.5, 1);
    expect(near.dist).toBeCloseTo(5, 0);
  });

  it('fits a freehand stroke with few smooth points', () => {
    const raw: [number, number][] = [];
    for (let i = 0; i <= 200; i++) raw.push([i * 2, Math.sin(i / 20) * 50]);
    const pts = fitStroke(raw, 2);
    expect(pts.length).toBeGreaterThan(4);
    expect(pts.length).toBeLessThan(40);
    expect(pts[0].a).toEqual([0, 0]);
    expect(pts[2].hout[0]).toBeGreaterThan(0);
  });

  it('the Path node draws its own points, or a wired spline instead', () => {
    const node = makeNode('path2d');
    const p = node.params;
    const [shape] = evalShapeNode(node, p, { shapes: () => [] });
    expect(shape.paths[0].pts.length / 2).toBeGreaterThan(10);
    expect(shape.stroke).not.toBeNull();
    const wired = evalShapeNode(node, p, { shapes: () => [], splinePath: () => ({ pts: [0, 0, 1, 1], closed: false }) });
    expect(wired[0].paths[0].pts).toEqual([0, 0, 1, 1]);
  });
});

describe('Convert to path', () => {
  it('keeps a rectangle as four corners and smooths a circle into few points', async () => {
    const { polylineToBezier } = await import('./bezier');
    const { rectPath, ellipsePaths } = await import('./geom');
    const rect = polylineToBezier(rectPath(200, 100, 0).pts, true);
    expect(rect.points).toHaveLength(4);
    expect(rect.points.every((p) => p.hin[0] === 0 && p.hout[1] === 0)).toBe(true);
    const ring = ellipsePaths(100, 100, 0, 90, 0)[0];
    const pie = polylineToBezier(ring.pts, ring.closed);
    expect(pie.points.length).toBeLessThan(12);
    // the arc stays round: its middle point is about 100 from the centre
    const flat = flattenBezier(pie.points, true).pts;
    let far = 0;
    for (let i = 0; i < flat.length; i += 2) far = Math.max(far, Math.hypot(flat[i], flat[i + 1]));
    expect(far).toBeGreaterThan(97);
    expect(far).toBeLessThan(103);
  });
});

describe('Convert to path node', () => {
  it('swaps a star for a Path with the same id, look and keys', async () => {
    const { convertToPath } = await import('./convert');
    const star = makeNode('star2d');
    star.params.fillColor = [0, 1, 0];
    const p = { automation: { [`s/${star.id}/rotation/0`]: { keys: [] }, [`s/${star.id}/points/0`]: { keys: [] } }, scenes: [] } as unknown as import('../project').Project;
    const scene = { id: 's', name: 's', graph: { nodes: [star], edges: [] } };
    expect(convertToPath(p, scene, star.id)).toBe(true);
    const path = scene.graph.nodes[0];
    expect(path.type).toBe('path2d');
    expect(path.id).toBe(star.id);
    expect(path.data.pointCount).toBe(10);
    expect(path.params.fillColor).toEqual([0, 1, 0]);
    expect(path.params.closed).toEqual([1]);
    expect(Object.keys(p.automation)).toEqual([`s/${star.id}/rotation/0`]);
  });
});
