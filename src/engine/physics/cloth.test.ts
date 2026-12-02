import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ClothSim, type ClothSettings } from './cloth';

const settings = (over: Partial<ClothSettings> = {}): ClothSettings => ({
  width: 2, height: 2, pin: 0, stiffness: 1, bend: 0.2, damping: 1, gravity: [0, -9.8, 0], wind: [0, 0, 0], turbulence: 0,
  floorOn: false, floorY: 0, sphere: [0, 0, 0], sphereRadius: 0, substeps: 8, friction: 0.8, pose: new THREE.Matrix4(), ...over,
});

describe('cloth', () => {
  it('hangs from its pins without stretching much', () => {
    const s = settings({ wind: [0, 0, 2] });
    const c = new ClothSim(12);
    c.reset(s);
    for (let i = 0; i < 180; i++) c.step(1 / 60, i / 60, s);
    // top row stays put, the rest swings out along +z (wind) and sags
    expect(c.x[1]).toBeCloseTo(1, 6);
    const bottom = (12 * 11 + 6) * 3;
    expect(c.x[bottom + 2]).toBeGreaterThan(0.1);
    // neighbours stay about one grid step apart
    const step = 2 / 11;
    for (let k = 0; k < 11; k++) {
      const o = (k * 12 + 6) * 3, o2 = ((k + 1) * 12 + 6) * 3;
      const d = Math.hypot(c.x[o2] - c.x[o], c.x[o2 + 1] - c.x[o + 1], c.x[o2 + 2] - c.x[o + 2]);
      expect(d / step).toBeGreaterThan(0.9);
      expect(d / step).toBeLessThan(1.1);
    }
  });

  it('drapes over a sphere and rests on the floor', () => {
    const s = settings({ pin: 4, sphere: [0, 0, 0], sphereRadius: 0.6, floorOn: true, floorY: -1, pose: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 1, 0) });
    const c = new ClothSim(16);
    c.reset(s);
    for (let i = 0; i < 240; i++) c.step(1 / 60, i / 60, s);
    let minY = Infinity;
    for (let k = 0; k < c.n; k++) {
      const o = k * 3;
      expect(Math.hypot(c.x[o], c.x[o + 1], c.x[o + 2])).toBeGreaterThan(0.6);
      minY = Math.min(minY, c.x[o + 1]);
    }
    expect(minY).toBeGreaterThanOrEqual(-1 - 1e-9);
    // the middle rests on top of the sphere
    const mid = (8 * 16 + 8) * 3;
    expect(c.x[mid + 1]).toBeGreaterThan(0.55);
  });
});
