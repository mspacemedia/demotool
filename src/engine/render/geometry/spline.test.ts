import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { curveFrames, fbm2, makeCurve, profileShape, sweepGeometry, terrainGeometry } from './spline';

const prof = { radius: 0.2, width: 0.4, height: 0.2, points: 5, inner: 0.5, sides: 12 };
const line = makeCurve([new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 0, 0), new THREE.Vector3(4, 0, 0)], false, true);

/** every triangle's face normal points the same way as its vertices' normals */
function facesOutward(g: THREE.BufferGeometry): boolean {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), idx = g.getIndex()!;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), vn = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    const [i0, i1, i2] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    a.fromBufferAttribute(p, i0);
    b.fromBufferAttribute(p, i1);
    c.fromBufferAttribute(p, i2);
    const fn = b.clone().sub(a).cross(c.clone().sub(a));
    vn.fromBufferAttribute(n, i0).add(new THREE.Vector3().fromBufferAttribute(n, i1)).add(new THREE.Vector3().fromBufferAttribute(n, i2));
    if (fn.lengthSq() > 1e-14 && fn.dot(vn) <= 0) return false;
  }
  return true;
}

describe('splines and sweeps', () => {
  it('rotation-minimising frames stay perpendicular and smooth', () => {
    const c = makeCurve([0, 1, 2, 3, 4].map((i) => new THREE.Vector3(Math.cos(i), i * 0.5, Math.sin(i))), false, true);
    const f = curveFrames(c, 40, false);
    for (let i = 0; i <= 40; i++) {
      expect(Math.abs(f.T[i].dot(f.N[i]))).toBeLessThan(1e-6);
      if (i) expect(f.N[i].dot(f.N[i - 1])).toBeGreaterThan(0.9);
    }
  });

  it('tubes, bars and stars face outwards, caps included', () => {
    for (const shape of [0, 1, 2]) {
      const g = sweepGeometry(line, profileShape(shape, prof), { segments: 16, start: 0, end: 1, twist: 90, taper: 0.5, caps: true, closedPath: false });
      expect(facesOutward(g)).toBe(true);
    }
  });

  it('start / end trim the sweep along the path', () => {
    const g = sweepGeometry(line, profileShape(0, prof), { segments: 16, start: 0.25, end: 0.5, twist: 0, taper: 1, caps: false, closedPath: false });
    g.computeBoundingBox();
    expect(g.boundingBox!.min.x).toBeCloseTo(1, 3);
    expect(g.boundingBox!.max.x).toBeCloseTo(2, 3);
  });

  it('terrain heights and noise', () => {
    const g = terrainGeometry(4, [3, 3], (ix, iz) => ix + iz * 10);
    expect(g.getAttribute('position').getY(5)).toBe(11);
    for (let i = 0; i < 50; i++) {
      const h = fbm2(i * 0.31, i * 0.17, 5, 0.5, 3, i % 2 === 0);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(1);
    }
  });
});

describe('fracture', () => {
  it('Voronoi pieces of a cube fill it exactly, with cut faces inside', async () => {
    const { hullFaces, voronoiPieces, pieceGeometry } = await import('./fracture');
    const corners: THREE.Vector3[] = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push(new THREE.Vector3(x, y, z));
    const seeds = [0, 1, 2, 3, 4, 5, 6].map((i) => new THREE.Vector3(Math.sin(i * 2.1) * 0.8, Math.cos(i * 1.3) * 0.8, Math.sin(i * 0.7 + 1) * 0.8));
    const pieces = voronoiPieces(hullFaces(corners), seeds);
    expect(pieces.length).toBe(7);
    let volume = 0;
    for (const faces of pieces) {
      const { geometry: g } = pieceGeometry(faces);
      const p = g.getAttribute('position');
      // signed volume (divergence theorem): outward faces give a positive volume
      for (let i = 0; i < p.count; i += 3) {
        const a = new THREE.Vector3().fromBufferAttribute(p, i), b = new THREE.Vector3().fromBufferAttribute(p, i + 1), c = new THREE.Vector3().fromBufferAttribute(p, i + 2);
        volume += a.dot(b.cross(c)) / 6;
      }
      expect(faces.some((f) => f.cut)).toBe(true);
    }
    expect(volume).toBeCloseTo(8, 3);
  });
});

describe('sweep line drawings', () => {
  it('rings and lengthwise lines of a square tube', async () => {
    const { ringLines } = await import('./spline');
    const g = sweepGeometry(line, profileShape(1, prof), { segments: 8, start: 0, end: 1, twist: 0, taper: 1, caps: true, closedPath: false });
    const segs = (mode: number, every = 1) => ringLines(g, mode, every)!.getAttribute('position').count / 2;
    // 9 rings of 4 sides; 4 corner lines of 8 steps
    expect(segs(1)).toBe(36);
    expect(segs(3)).toBe(32);
    expect(segs(2)).toBe(68);
    // every 4th ring (0, 4, 8)
    expect(segs(1, 4)).toBe(12);
    expect(ringLines(g, 0, 1)).toBeNull();
  });
});
