import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ObjectSdf } from './fieldShape';
import { defaultParams } from './graph/graph';
import { FIELD_SHAPE, fieldWeight, makeField, setFieldObject } from './fields';

const bake = (o: THREE.Object3D) => {
  const s = new ObjectSdf();
  expect(s.build(o)).toBe(true);
  return s;
};

describe('object-shaped fields', () => {
  it('a sphere: negative inside, about the right distance outside', () => {
    const s = bake(new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16)));
    expect(s.closed).toBe(true);
    expect(Math.abs(s.sample(0, 0, 0) + 1)).toBeLessThan(0.1);
    expect(s.sample(1.5, 0, 0)).toBeCloseTo(0.5, 1);
    expect(s.sample(0, 0, 5)).toBeCloseTo(4, 0);
  });

  it('a torus has a hole', () => {
    const s = bake(new THREE.Mesh(new THREE.TorusGeometry(1, 0.3, 16, 48)));
    expect(s.sample(1, 0, 0)).toBeLessThan(0);
    expect(s.sample(0, 0, 0)).toBeGreaterThan(0.5);
  });

  it('an open Plane is a shell (unsigned)', () => {
    const s = bake(new THREE.Mesh(new THREE.PlaneGeometry(2, 2)));
    expect(s.closed).toBe(false);
    expect(s.sample(0, 0, 0.3)).toBeCloseTo(0.3, 1);
    expect(s.sample(0, 0, -0.3)).toBeCloseTo(0.3, 1);
  });

  it('weights follow the object as it is posed, with a soft edge outside', () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    const s = bake(box);
    const f = makeField({ ...defaultParams('field'), shape: [FIELD_SHAPE.object], softness: [0.5] }, 0);
    box.position.set(5, 0, 0);
    box.updateMatrixWorld(true);
    setFieldObject(f, s, box.matrixWorld);
    expect(fieldWeight(f, 5, 0, 0)).toBe(1);
    expect(fieldWeight(f, 0, 0, 0)).toBe(0);
    const near = fieldWeight(f, 5.6, 0, 0);
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(1);
    expect(f.center.x).toBeCloseTo(5);
  });

  it('the field carries the object like a child: position, rotation, size (1.5 = as is)', () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    const s = bake(box);
    box.position.set(1, 0, 0); // the object's own offset, on top of the field
    box.updateMatrixWorld(true);
    const f = makeField({ ...defaultParams('field'), shape: [FIELD_SHAPE.object], softness: [0], position: [0, 3, 0], scale: [3, 3, 3] }, 0);
    setFieldObject(f, s, box.matrixWorld);
    // size 3 = twice as big: the offset doubles too, and the box is 2 wide
    expect(fieldWeight(f, 2, 3, 0)).toBe(1);
    expect(fieldWeight(f, 2.9, 3, 0)).toBe(1);
    expect(fieldWeight(f, 3.2, 3, 0)).toBe(0);
    expect(fieldWeight(f, 1, 0, 0)).toBe(0);
  });
});
