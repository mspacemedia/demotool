import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { subdivide } from './subdivide';

const edges = (g: THREE.BufferGeometry) => {
  const p = g.attributes.position;
  const idx = g.index!.array;
  let max = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let t = 0; t < idx.length; t += 3)
    for (let e = 0; e < 3; e++) {
      a.fromBufferAttribute(p, idx[t + e]);
      b.fromBufferAttribute(p, idx[t + ((e + 1) % 3)]);
      max = Math.max(max, a.distanceTo(b));
    }
  return max;
};

describe('subdivide', () => {
  it('splits until every edge is short enough and keeps attributes and groups', () => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const out = subdivide(box, { maxEdge: 0.2 })!;
    expect(edges(out)).toBeLessThanOrEqual(0.2 + 1e-6);
    expect(out.index!.count / 3).toBeGreaterThan(box.index!.count / 3 * 10);
    expect(out.attributes.uv.count).toBe(out.attributes.position.count);
    expect(out.groups.length).toBe(6);
    expect(out.groups.reduce((s, g) => s + g.count, 0)).toBe(out.index!.count);
  });

  it('is crack-free: every split edge vertex appears in both neighbouring faces', () => {
    const out = subdivide(new THREE.BoxGeometry(1, 1, 1), { maxEdge: 0.3 })!;
    // positions on the cube edge x=0.5,y=0.5 must be shared by the +x and +y faces
    const p = out.attributes.position;
    const onEdge = new Map<string, number>();
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getX(i) - 0.5) < 1e-6 && Math.abs(p.getY(i) - 0.5) < 1e-6) {
        const k = p.getZ(i).toFixed(5);
        onEdge.set(k, (onEdge.get(k) ?? 0) + 1);
      }
    }
    for (const n of onEdge.values()) expect(n).toBeGreaterThanOrEqual(2);
  });

  it('smooth rounds a cube towards a sphere', () => {
    const spread = (g: THREE.BufferGeometry) => {
      const p = g.attributes.position;
      const r: number[] = [];
      for (let i = 0; i < p.count; i++) r.push(Math.hypot(p.getX(i), p.getY(i), p.getZ(i)));
      return Math.max(...r) / Math.min(...r);
    };
    const flat = subdivide(new THREE.BoxGeometry(1, 1, 1), { maxEdge: 0.1 })!;
    const round = subdivide(new THREE.BoxGeometry(1, 1, 1), { maxEdge: 0.1, smooth: 1 })!;
    expect(spread(round)).toBeLessThan(spread(flat) * 0.85);
  });

  it('gives up above the triangle limit', () => {
    expect(subdivide(new THREE.BoxGeometry(1, 1, 1), { maxEdge: 0.001, maxTriangles: 1000 })).toBeNull();
  });
});
