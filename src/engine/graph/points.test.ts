import { describe, expect, it } from 'vitest';
import type { Project } from '../project';
import { makeNode } from './ops';
import { paramSpecs } from './graph';
import { insertPoint, pointCount, removePoint, reversePoints } from './points';

function project() {
  const node = makeNode('path2d');
  const p = { automation: {}, modulators: {}, scenes: [{ id: 's', name: 's', graph: { nodes: [node], edges: [] } }] } as unknown as Project;
  return { p, node };
}

describe('point lists', () => {
  it('a new Path has four points with params for each', () => {
    const { node } = project();
    expect(pointCount(node)).toBe(4);
    const names = paramSpecs(node).map((s) => s.name);
    expect(names).toContain('pt4');
    expect(names).toContain('hout4');
    expect(new Set(names).size).toBe(names.length);
  });

  it('inserting moves the later points and their keyframes up', () => {
    const { p, node } = project();
    const pt3 = node.params.pt3;
    p.automation['s/' + node.id + '/pt3/0'] = { keys: [{ t: 0, v: 1, interp: 'linear' }] };
    insertPoint(p, 's', node, 1, [[5, 5], [0, 0], [0, 0]], 0);
    expect(pointCount(node)).toBe(5);
    expect(node.params.pt2).toEqual([5, 5]);
    expect(node.params.pt4).toEqual(pt3);
    expect(p.automation['s/' + node.id + '/pt4/0']).toBeDefined();
    expect(p.automation['s/' + node.id + '/pt3/0']).toBeUndefined();
    expect(node.data.pointModes).toEqual([1, 0, 1, 1, 1]);
  });

  it('removing moves them down and drops the removed point\'s keys', () => {
    const { p, node } = project();
    const pt4 = node.params.pt4;
    p.automation['s/' + node.id + '/pt2/1'] = { keys: [{ t: 0, v: 1, interp: 'linear' }] };
    p.automation['s/' + node.id + '/hin4/0'] = { keys: [{ t: 0, v: 2, interp: 'linear' }] };
    removePoint(p, 's', node, 1);
    expect(pointCount(node)).toBe(3);
    expect(node.params.pt3).toEqual(pt4);
    expect(node.params.pt4).toBeUndefined();
    expect(Object.keys(p.automation)).toEqual(['s/' + node.id + '/hin3/0']);
  });

  it('reversing swaps the order and the in / out handles', () => {
    const { p, node } = project();
    const first = { pt: node.params.pt1, hout: node.params.hout1 };
    reversePoints(p, 's', node);
    expect(node.params.pt4).toEqual(first.pt);
    expect(node.params.hin4).toEqual(first.hout);
  });

  it('a Spline keeps at least two points', () => {
    const node = makeNode('spline');
    const p = { automation: {}, scenes: [] } as unknown as Project;
    expect(removePoint(p, 's', node, 0)).toBe(true);
    expect(removePoint(p, 's', node, 0)).toBe(true);
    expect(removePoint(p, 's', node, 0)).toBe(false);
    expect(pointCount(node)).toBe(2);
  });
});
