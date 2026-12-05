import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fracturePieces, fractureSurface, voronoiCells } from './fracture';

function volume(geometry: THREE.BufferGeometry): number {
  const p = geometry.getAttribute('position');
  const idx = geometry.getIndex();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i < (idx?.count ?? p.count); i += 3) {
    a.fromBufferAttribute(p, idx?.getX(i) ?? i);
    b.fromBufferAttribute(p, idx?.getX(i + 1) ?? i + 1);
    c.fromBufferAttribute(p, idx?.getX(i + 2) ?? i + 2);
    sum += a.dot(b.cross(c));
  }
  return sum / 6;
}

describe('mesh fracture', () => {
  it('fills a cube exactly with capped pieces', () => {
    const input = new THREE.BoxGeometry(2, 2, 2);
    const surface = fractureSurface(input, new THREE.Matrix4());
    const seeds = [0, 1, 2, 3, 4, 5, 6].map((i) => new THREE.Vector3(
      Math.sin(i * 2.1) * 0.8, Math.cos(i * 1.3) * 0.8, Math.sin(i * 0.7 + 1) * 0.8,
    ));
    const pieces = fracturePieces(surface, voronoiCells(surface.bounds, seeds));
    expect(pieces).toHaveLength(7);
    expect(pieces.every(({ geometry }) => geometry.groups[1].count > 0)).toBe(true);
    expect(pieces.reduce((sum, piece) => sum + volume(piece.geometry), 0)).toBeCloseTo(8, 3);
  });

  it('caps a torus with an annulus and leaves the centre open', () => {
    const input = new THREE.TorusGeometry(1, 0.3, 16, 32);
    const surface = fractureSurface(input, new THREE.Matrix4());
    const cells = voronoiCells(surface.bounds, [new THREE.Vector3(0, 0, -0.2), new THREE.Vector3(0, 0, 0.2)]);
    const pieces = fracturePieces(surface, cells);

    expect(surface.closed).toBe(true);
    expect(pieces).toHaveLength(2);
    const { geometry, centre } = pieces[0];
    const p = geometry.getAttribute('position');
    const cap = geometry.groups[1];
    const triangle = new THREE.Triangle();
    const origin = new THREE.Vector3().sub(centre);
    let area = 0;
    for (let i = cap.start; i < cap.start + cap.count; i += 3) {
      triangle.a.fromBufferAttribute(p, i);
      triangle.b.fromBufferAttribute(p, i + 1);
      triangle.c.fromBufferAttribute(p, i + 2);
      expect(triangle.containsPoint(origin)).toBe(false);
      area += triangle.getArea();
    }
    expect(area).toBeCloseTo(1.2 * Math.PI, 1);
    for (const piece of pieces) expect(volume(piece.geometry)).toBeCloseTo(volume(input) / 2, 4);
  });

  it('preserves torus-knot volume and caps irregular cuts', () => {
    const input = new THREE.TorusKnotGeometry(1, 0.23, 96, 12);
    const surface = fractureSurface(input, new THREE.Matrix4());
    const seeds = Array.from({ length: 24 }, (_, i) => new THREE.Vector3(
      Math.sin(i * 2.3) * 1.5, Math.sin(i * 3.7) * 1.5, Math.sin(i * 1.7) * 0.65,
    ));
    const pieces = fracturePieces(surface, voronoiCells(surface.bounds, seeds));
    expect(surface.closed).toBe(true);
    expect(pieces.length).toBeGreaterThan(8);
    expect(pieces.every(({ geometry }) => geometry.groups[1].count > 0 && volume(geometry) > 0)).toBe(true);
    expect(pieces.reduce((sum, piece) => sum + volume(piece.geometry), 0)).toBeCloseTo(volume(input), 3);
  });

  it('splits an open surface without adding a solid cap', () => {
    const surface = fractureSurface(new THREE.PlaneGeometry(), new THREE.Matrix4());
    const cells = voronoiCells(surface.bounds, [new THREE.Vector3(-0.2, 0, 0), new THREE.Vector3(0.2, 0, 0)]);
    const pieces = fracturePieces(surface, cells);
    expect(surface.closed).toBe(false);
    expect(pieces).toHaveLength(2);
    expect(pieces.every(({ geometry }) => geometry.groups[1].count === 0)).toBe(true);
  });
});
