import { describe, expect, it } from 'vitest';
import { makeNode } from '../../graph/ops';
import { ellipsePaths } from '../../shape2d/geom';
import { evalShapeNode } from '../../shape2d/nodes';
import { extrudeShapes, nestPaths } from './extrude2d';

const opts = { unitScale: 100, depth: 0.5, bevel: 0, bevelSegments: 1, shapeColours: true };

describe('Extrude 2D', () => {
  it('puts paths inside others as holes', () => {
    const ring = ellipsePaths(100, 100, 0, 360, 0.5);
    const groups = nestPaths(ring);
    expect(groups).toHaveLength(1);
    expect(groups[0].holes).toHaveLength(1);
  });

  it('extrudes a filled shape to the depth, in units, coloured by its fill', () => {
    const node = makeNode('rect2d');
    const [rect] = evalShapeNode(node, { ...node.params, rectSize: [200, 100], fillColor: [1, 0, 0] }, { shapes: () => [] });
    const g = extrudeShapes([rect], opts);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.max.x - b.min.x).toBeCloseTo(2);
    expect(b.max.y - b.min.y).toBeCloseTo(1);
    expect(b.max.z - b.min.z).toBeCloseTo(0.5);
    expect(b.min.z).toBeCloseTo(-0.25);
    const c = g.getAttribute('color');
    expect(c.getX(0)).toBeGreaterThan(0.5);
    expect(c.getY(0)).toBeLessThan(0.1);
  });

  it('a stroke-only line extrudes its stroke', () => {
    const node = makeNode('line2d');
    const [line] = evalShapeNode(node, { ...node.params, strokeWidth: [20] }, { shapes: () => [] });
    const g = extrudeShapes([line], opts);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y - g.boundingBox!.min.y).toBeCloseTo(0.2, 1);
  });
});
