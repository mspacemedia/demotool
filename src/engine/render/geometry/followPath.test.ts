import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { defaultParams } from '../../graph/graph';
import type { FrameCtx } from '../objects';
import { FollowPathRuntime } from './nodes';
import { makeCurve } from './spline';

const ctx = (local: number) => ({ local, t: local }) as unknown as FrameCtx;
const line = makeCurve([new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0)], false, false);

describe('Follow path', () => {
  it('carries the object along the spline and turns its front to face the way it goes', () => {
    const rt = new FollowPathRuntime();
    const box = new THREE.Object3D();
    rt.source = box;
    rt.path = { curve: line, closed: false, key: 'l' };
    rt.update({ ...defaultParams('followPath'), progress: [0.25] }, ctx(0));
    expect(rt.object.position.x).toBeCloseTo(2.5);
    expect(box.parent).not.toBeNull();
    // +Z (the default front) points along +X
    const front = new THREE.Vector3(0, 0, 1).applyQuaternion(rt.object.quaternion);
    expect(front.x).toBeCloseTo(1);
  });

  it('speed adds trips per second; past the end it loops or stops', () => {
    const rt = new FollowPathRuntime();
    rt.path = { curve: line, closed: false, key: 'l' };
    rt.update({ ...defaultParams('followPath'), speed: [0.5] }, ctx(2.5));
    expect(rt.object.position.x).toBeCloseTo(2.5);
    rt.update({ ...defaultParams('followPath'), speed: [0.5], loop: [0] }, ctx(2.5));
    expect(rt.object.position.x).toBeCloseTo(10);
  });

  it('offset moves it beside the path (right of the direction of travel)', () => {
    const rt = new FollowPathRuntime();
    rt.path = { curve: line, closed: false, key: 'l' };
    rt.update({ ...defaultParams('followPath'), progress: [0.5], pathOffset: [1, 2, 0] }, ctx(0));
    // travelling +X with y up: right is +Z
    expect(rt.object.position.z).toBeCloseTo(1);
    expect(rt.object.position.y).toBeCloseTo(2);
  });
});
