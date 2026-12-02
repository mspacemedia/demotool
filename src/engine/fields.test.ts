import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { defaultParams } from './graph/graph';
import { fieldEffect, fieldForce, fieldWeight, makeField, newEffect } from './fields';
import type { ParamValues } from './project';
import { ArrayRuntime } from './render/array';
import { ParticleRuntime, type EmitHost } from './render/particles';

const field = (over: ParamValues = {}, t = 0) => makeField({ ...defaultParams('field'), ...over }, t);
const ctx = (local: number) => ({ t: local, local, beat: 0, fft: [0, 0, 0, 0] as [number, number, number, number] });

describe('field weights', () => {
  it('sphere: 1 inside, soft edge, 0 outside; invert and strength', () => {
    const f = field({ scale: [2, 2, 2], softness: [0.5] });
    expect(fieldWeight(f, 0, 0, 0)).toBe(1);
    expect(fieldWeight(f, 0.9, 0, 0)).toBe(1); // inside the soft edge's start (1 - 0.5) * 2
    expect(fieldWeight(f, 1.5, 0, 0)).toBeCloseTo(0.5);
    expect(fieldWeight(f, 2.5, 0, 0)).toBe(0);
    expect(fieldWeight(field({ scale: [2, 2, 2], invert: [1] }), 3, 0, 0)).toBe(1);
    expect(fieldWeight(field({ strength: [-0.5] }), 0, 0, 0)).toBe(-0.5);
  });

  it('box follows position, rotation and size', () => {
    const f = field({ shape: [1], position: [5, 0, 0], rotation: [0, 0, 90], scale: [4, 1, 1], softness: [0] });
    // turned 90° about z: the box's long side now runs along y
    expect(fieldWeight(f, 5, 1.9, 0)).toBe(1);
    expect(fieldWeight(f, 6.9, 0, 0)).toBe(0);
  });

  it('linear ramp rises along its y axis', () => {
    const f = field({ shape: [2], falloff: [1], scale: [1, 2, 1] });
    expect(fieldWeight(f, 0, -2, 0)).toBe(0);
    expect(fieldWeight(f, 0, 0, 0)).toBeCloseTo(0.5);
    expect(fieldWeight(f, 0, 0.5, 0)).toBeCloseTo(0.75);
    expect(fieldWeight(f, 0, 3, 0)).toBe(1);
  });

  it('noise and waves move with time and stay in 0..1', () => {
    const a = field({ shape: [3], noiseSpeed: [1] }, 0);
    const b = field({ shape: [3], noiseSpeed: [1] }, 0.7);
    let differs = false;
    for (let i = 0; i < 20; i++) {
      const wa = fieldWeight(a, i * 0.37, 0.2, -i * 0.11);
      expect(wa).toBeGreaterThanOrEqual(0);
      expect(wa).toBeLessThanOrEqual(1);
      if (Math.abs(wa - fieldWeight(b, i * 0.37, 0.2, -i * 0.11)) > 1e-3) differs = true;
    }
    expect(differs).toBe(true);
    const w0 = field({ shape: [4], waveSpeed: [1], waveLength: [0.5], scale: [10, 10, 10] }, 0);
    expect(fieldWeight(w0, 0, 0, 0)).toBeCloseTo(1); // a ring at the centre at t = 0
  });
});

describe('field effects and forces', () => {
  it('adds offsets, multiplies scale and paints towards the colour', () => {
    const f = field({ offset: [0, 1, 0], scaleBy: [1], colour: [1, 0, 0], colourAmount: [1] });
    const e = fieldEffect([f, f], 0, 0, 0, newEffect(), new THREE.Color(0.5, 0.5, 0.5));
    expect(e.offset.toArray()).toEqual([0, 2, 0]);
    expect(e.scale).toBe(4);
    const c = new THREE.Color(0.5, 0.5, 0.5).multiply(e.tint);
    expect([c.r, c.g, c.b].map((v) => +v.toFixed(5))).toEqual([1, 0, 0]);
    const out = fieldEffect([f], 10, 0, 0, newEffect());
    expect(out.offset.length()).toBe(0);
    expect(out.tinted).toBe(false);
  });

  it('pushes along its direction and attracts towards its centre', () => {
    const v = new THREE.Vector3();
    fieldForce([field({ shape: [5], push: [2, 0, 0], attract: [3], position: [0, 0, 0] })], 0, 4, 0, v);
    expect(v.x).toBeCloseTo(2);
    expect(v.y).toBeCloseTo(-3);
    expect(field({}).forces).toBe(false);
  });

  it('moves and tints Array copies inside the field', () => {
    const src = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    const rt = new ArrayRuntime();
    rt.setSource(src, 0);
    rt.fields = [field({ position: [-2, 0, 0], scale: [0.5, 0.5, 0.5], softness: [0], offset: [0, 3, 0], colour: [0, 1, 0], colourAmount: [1] })];
    rt.update({ ...defaultParams('array'), mode: [0], count: [3], spacing: [2, 0, 0] }, ctx(0));
    const [a, b] = rt.object.children as THREE.Group[];
    expect(a.position.y).toBe(3);
    expect(b.position.y).toBe(0);
    const ma = (a.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(ma).not.toBe(src.material);
    expect(ma.color.toArray()).toEqual([0, 1, 0]);
    expect((b.children[0] as THREE.Mesh).material).toBe(src.material);
  });
});

describe('particles in force fields', () => {
  const p = { ...defaultParams('particles'), rate: [100], life: [3], lifeRandom: [0], gravity: [0, 0, 0], drag: [0.5], speed: [1], turbulence: [0] };
  const host: EmitHost = { paramsAt: () => p, beatAt: () => 0, hitAgeAt: () => Infinity };
  const wind = (t: number) => [field({ shape: [1], position: [0, 2, 0], scale: [4, 2, 4], offset: [0, 0, 0], push: [6 + Math.sin(t), 0, 0] }, t)];
  const frame = (rt: ParticleRuntime, t: number) => {
    rt.simulate(t, host, 'sig', p);
    rt.fields = wind(t);
    rt.fieldsAt = wind;
    rt.setFlightSignature('f');
    rt.update(p, ctx(t));
    const mesh = rt.object.children[0] as THREE.InstancedMesh;
    return { n: mesh.count, m: Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16)) };
  };

  it('a jump gives the same particles as playing up to it, and going back too', () => {
    const played = new ParticleRuntime();
    let last = frame(played, 0);
    for (let f = 1; f <= 150; f++) last = frame(played, f / 60);
    const jumped = frame(new ParticleRuntime(), 2.5);
    expect(jumped.n).toBe(last.n);
    expect(jumped.m).toEqual(last.m);
    frame(played, 1);
    expect(frame(played, 2.5).m).toEqual(last.m);
  });

  it('the wind blows particles that rise into it sideways', () => {
    const rt = new ParticleRuntime();
    const still = new ParticleRuntime();
    const a = frame(rt, 2.5);
    still.simulate(2.5, host, 'sig', p);
    still.update(p, ctx(2.5));
    const b = (still.object.children[0] as THREE.InstancedMesh).instanceMatrix.array;
    let maxA = 0, maxB = 0;
    for (let i = 0; i < a.n; i++) maxA = Math.max(maxA, a.m[i * 16 + 12]);
    for (let i = 0; i < a.n; i++) maxB = Math.max(maxB, b[i * 16 + 12]);
    expect(maxA).toBeGreaterThan(maxB + 1);
  });
});
