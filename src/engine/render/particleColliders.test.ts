import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { collideStep, newHit, ParticleColliders } from './particleColliders';

function fall(set: ParticleColliders, bounce: number, steps = 240): Float64Array {
  const st = new Float64Array([0, 0.3, 2, 0.1, 0, 0, 0]);
  const h = 1 / 60, hit = newHit();
  for (let i = 0; i < steps; i++) {
    const ax = st[1], ay = st[2], az = st[3];
    st[5] += -9.81 * h;
    st[1] += st[4] * h;
    st[2] += st[5] * h;
    st[3] += st[6] * h;
    collideStep(set, st, ax, ay, az, bounce, 0.2, hit);
  }
  return st;
}

describe('particle colliders', () => {
  it('a turned Plane (zero thickness) stops fast particles', () => {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4));
    plane.rotation.x = -Math.PI / 2;
    plane.updateMatrixWorld(true);
    const set = new ParticleColliders();
    set.build([plane]);
    const st = fall(set, 0);
    expect(st[2]).toBeGreaterThan(-1e-6);
    expect(st[2]).toBeLessThan(0.01);
  });

  it('bounces off a sphere and comes back up', () => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5));
    ball.updateMatrixWorld(true);
    const set = new ParticleColliders();
    set.build([ball]);
    const st = new Float64Array([0, 0, 1, 0, 0, -20, 0]);
    const a = [st[1], st[2], st[3]];
    st[2] += st[5] / 60 * 4; // a step straight into the ball
    collideStep(set, st, a[0], a[1], a[2], 0.8, 0, newHit());
    expect(st[2]).toBeCloseTo(0.5, 2);
    expect(st[5]).toBeCloseTo(16, 3);
  });

  it('a particle with a radius rests on its skin, not its centre', () => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5));
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4));
    plane.rotation.x = -Math.PI / 2;
    plane.scale.set(3, 3, 3); // the box grows by the radius in world units, whatever the scale
    plane.updateMatrixWorld(true);
    ball.updateMatrixWorld(true);
    const set = new ParticleColliders();
    set.build([plane]);
    const st = new Float64Array([0, 0.3, 1, 0.1, 0, -10, 0]);
    st[2] = -0.5;
    collideStep(set, st, 0.3, 1, 0.1, 0, 0, newHit(), 0.1);
    expect(st[2]).toBeCloseTo(0.1, 2);
    const s2 = new ParticleColliders();
    s2.build([ball]);
    const p = new Float64Array([0, 0, 2, 0, 0, -10, 0]);
    p[2] = 0;
    collideStep(s2, p, 0, 2, 0, 0, 0, newHit(), 0.2);
    expect(p[2]).toBeCloseTo(0.7, 2);
  });

  it('many colliders use the grid and still hit', () => {
    const roots: THREE.Object3D[] = [];
    for (let i = 0; i < 50; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
      b.position.set(i * 0.5, 0, 0);
      b.updateMatrixWorld(true);
      roots.push(b);
    }
    const set = new ParticleColliders();
    set.build(roots);
    const st = new Float64Array([0, 10, 1, 0, 0, -30, 0]);
    st[2] = -1;
    collideStep(set, st, 10, 1, 0, 0, 0, newHit());
    expect(st[2]).toBeCloseTo(0.1, 2);
    expect(st[5]).toBe(0);
  });
});
