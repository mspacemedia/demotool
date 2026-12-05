import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { makeNode } from '../graph/ops';
import { modelClipNames, modelMotions } from '../modelMotion';
import { ModelRuntime, type FrameCtx } from './objects';

describe('imported model motion', () => {
  it('adds stable 0–1 params for discovered clips, including duplicate names and slashes', () => {
    const names = ['Arm/Up', 'Spin', 'Arm/Up'];
    const motions = modelMotions(names);
    const model = makeNode('model', { data: { clipNames: names } });
    expect(motions.map(({ progress }) => progress)).toEqual([
      modelMotions(['Arm/Up'])[0].progress,
      modelMotions(['Spin'])[0].progress,
      modelMotions(['Arm/Up', 'Arm/Up'])[1].progress,
    ]);
    expect(new Set(motions.map(({ progress }) => progress)).size).toBe(3);
    expect(motions[0].progress).not.toContain('/');
    for (const { progress, drive } of motions) {
      expect(model.params[progress]).toEqual([0]);
      expect(model.params[drive]).toEqual([0]);
    }
  });

  it('samples two clips independently at normalized times and keeps the final pose at 1', () => {
    const scene = new THREE.Group();
    const geometry = new THREE.BoxGeometry();
    const material = new THREE.MeshBasicMaterial();
    const arm = new THREE.Mesh(geometry, material);
    arm.name = 'Arm';
    const base = new THREE.Mesh(geometry, material);
    base.name = 'Base';
    scene.add(arm, base);
    const animations = [
      new THREE.AnimationClip('Reach', 2, [new THREE.VectorKeyframeTrack('Arm.position', [0, 2], [1, 0, 0, 5, 0, 0])]),
      new THREE.AnimationClip('Lift', 4, [new THREE.VectorKeyframeTrack('Base.position', [0, 4], [0, 2, 0, 0, 10, 0])]),
    ];
    const [reach, lift] = modelMotions(modelClipNames(animations));
    const rt = new ModelRuntime();
    rt.setSource({ scene, animations });
    const x = () => rt.object.getObjectByName(arm.name)?.position.x;
    const y = () => rt.object.getObjectByName(base.name)?.position.y;
    const ctx: FrameCtx = { t: 10, local: 10, beat: 0, fft: [0, 0, 0, 0] };
    const clock = { fit: [0], animation: [1], manualTime: [1], animTime: [1.5] };
    try {
      rt.update(clock, ctx);
      expect(x()).toBe(4);
      expect(y()).toBe(0);
      rt.update({ ...clock, [reach.drive]: [1], [reach.progress]: [2], [lift.drive]: [1], [lift.progress]: [0.75] }, ctx);
      expect(x()).toBe(5);
      expect(y()).toBe(8);
      rt.update({ ...clock, [reach.drive]: [1], [reach.progress]: [-1], [lift.drive]: [1], [lift.progress]: [0] }, ctx);
      expect(x()).toBe(1);
      expect(y()).toBe(2);
      rt.update(clock, ctx);
      expect(x()).toBe(4);
      expect(y()).toBe(0);
    } finally {
      rt.dispose();
      geometry.dispose();
      material.dispose();
    }
  });
});
