import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { defaultParams, MAX_ARRAY_COPIES } from '../graph/graph';
import { FIELD_SHAPE, makeField } from '../fields';
import { addObject, wrapInArray } from '../graph/ops';
import type { ParamValues } from '../project';
import { defaultProject } from '../templates';
import { ArrayRuntime, arrayLayout } from './array';
import { MeshRuntime } from './objects';
import { isSurfaceMesh, OutlineSegments } from './outline';
import { Emission, ParticleRuntime, SPAWN_HZ, type EmitHost } from './particles';

const withParams = (type: string, over: ParamValues): ParamValues => ({ ...defaultParams(type), ...over });
const ctx = (local: number, beat = 0) => ({ t: local, local, beat, fft: [0, 0, 0, 0] as [number, number, number, number] });

describe('array layout', () => {
  it('copies animated outline widths without adding stroke geometry to the mesh surfaces', () => {
    const source = new MeshRuntime();
    const rt = new ArrayRuntime();
    rt.setSource(source.object, 0);
    rt.fields = [makeField({ shape: [FIELD_SHAPE.everywhere], colour: [1, 0.5, 0.5], colourAmount: [1] }, 0)];
    const arrayParams = withParams('array', { mode: [0], count: [2] });
    let firstUniforms: THREE.ShaderMaterial['uniforms'] | undefined;
    for (const width of [1, 8, 4, 1]) {
      source.update(withParams('mesh', { shape: [0], style: [3], lineThickness: [width] }), ctx(0));
      rt.update(arrayParams, ctx(0));
      for (const copy of rt.object.children) {
        expect(copy.children.filter(isSurfaceMesh)).toHaveLength(1);
        const stroke = copy.children.find((child) => !isSurfaceMesh(child));
        if (width === 1) expect(stroke).toBeInstanceOf(THREE.LineSegments);
        else {
          expect(stroke).toBeInstanceOf(OutlineSegments);
          const { material } = stroke as OutlineSegments;
          expect(material.linewidth).toBe(width);
          expect(material.color.toArray()).toEqual([1, 0.5, 0.5]);
          if (copy === rt.object.children[0]) {
            firstUniforms ??= material.uniforms;
            expect(material.uniforms).toBe(firstUniforms);
          }
        }
      }
    }
    rt.dispose();
    source.dispose();
  });

  it('reveals copies from the last one back to the first with reverse order on', () => {
    const source = new MeshRuntime();
    source.update(withParams('mesh', {}), ctx(0));
    const rt = new ArrayRuntime();
    rt.setSource(source.object, 0);
    const shown = (revealReverse: number) => {
      rt.update(withParams('array', { mode: [0], count: [4], reveal: [0.5], revealReverse: [revealReverse] }), ctx(0));
      return rt.object.children.map((c) => c.visible);
    };
    expect(shown(0)).toEqual([true, true, false, false]);
    expect(shown(1)).toEqual([false, false, true, true]);
    rt.dispose();
    source.dispose();
  });

  it('lays out grids, centred or growing from the position, within the copy budget', () => {
    const g = arrayLayout(withParams('array', { mode: [1], grid: [3, 2, 1], spacing: [1, 1, 1] }));
    expect(g).toHaveLength(6);
    expect(g[0].position.toArray()).toEqual([-1, -0.5, 0]);
    const off = arrayLayout(withParams('array', { mode: [1], grid: [3, 2, 1], spacing: [1, 1, 1], center: [0] }));
    expect(off[0].position.toArray()).toEqual([0, 0, 0]);
    expect(off[5].position.toArray()).toEqual([2, 1, 0]);
    expect(arrayLayout(withParams('array', { mode: [1], grid: [20, 20, 20] })).length).toBeLessThanOrEqual(MAX_ARRAY_COPIES);
  });

  it('puts circle copies on the radius, facing out', () => {
    const c = arrayLayout(withParams('array', { mode: [2], count: [4], radius: [2] }));
    expect(c).toHaveLength(4);
    for (const p of c) expect(p.position.length()).toBeCloseTo(2);
    // the copy at +X has its front (+Z) turned to face +X
    const front = new THREE.Vector3(0, 0, 1).applyQuaternion(c[1].quaternion);
    expect(front.x).toBeCloseTo(1);
  });

  it('mirrors the source into every copy and hides copies that are not revealed yet', () => {
    const src = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    src.position.set(0, 0.5, 0);
    const rt = new ArrayRuntime();
    rt.setSource(src, 0);
    rt.update(withParams('array', { mode: [0], count: [5], reveal: [0.4] }), ctx(0));
    const copies = rt.object.children;
    expect(copies).toHaveLength(5);
    expect((copies[0].children[0] as THREE.Mesh).geometry).toBe(src.geometry);
    expect(copies.filter((c) => c.visible)).toHaveLength(2);
    expect(rt.physicsParts()).toHaveLength(2);
    expect(rt.colliderShape).toBe(0);
  });
});

describe('wrapInArray', () => {
  it('rewires object -> array -> render 3D and moves physics to the copies', () => {
    const scene = defaultProject().scenes[0];
    const mesh = addObject(scene, 'mesh');
    mesh.params.body = [1];
    mesh.params.mass = [3];
    const arr = wrapInArray(scene, mesh.id)!;
    const r3d = scene.graph.nodes.find((n) => n.type === 'render3d')!;
    expect(scene.graph.edges.some((e) => e.from === mesh.id && e.to === arr.id && e.toPort === 'object')).toBe(true);
    expect(scene.graph.edges.some((e) => e.from === arr.id && e.to === r3d.id)).toBe(true);
    expect(scene.graph.edges.some((e) => e.from === mesh.id && e.to === r3d.id)).toBe(false);
    expect(arr.params.body).toEqual([1]);
    expect(arr.params.mass).toEqual([3]);
    expect(mesh.params.body).toEqual([0]);
  });
});

describe('particle emission', () => {
  const host = (over: ParamValues = {}, beats = 2): EmitHost => {
    const p = withParams('particles', over);
    return { paramsAt: () => p, beatAt: (t) => t * beats, hitAgeAt: () => Infinity };
  };

  it('emits at the rate, plus bursts on beats', () => {
    const e = new Emission();
    e.advance(1, host({ rate: [120] }), 10);
    const born = Array.from({ length: e.count }, (_, i) => e.data[i * 8]).filter((t0) => t0 <= 1).length;
    expect(born).toBe(120);
    const b = new Emission();
    b.advance(1.9, host({ rate: [0], burstBeat: [10] }), 10); // beats at t = 0.5, 1, 1.5
    expect(b.count).toBe(30);
  });

  it('gives the same records whether time runs forward or jumps back', () => {
    const h = host({ rate: [97], speed: [4], spread: [60] });
    const straight = new Emission();
    straight.advance(3.2, h, 10);
    const wandering = new Emission();
    wandering.advance(5.7, h, 10);
    wandering.advance(1.1, h, 10);
    wandering.advance(3.2, h, 10);
    expect(wandering.count).toBe(straight.count);
    expect(Array.from(wandering.data.subarray(0, wandering.count * 8))).toEqual(Array.from(straight.data.subarray(0, straight.count * 8)));
  });

  it('draws only living particles, newest first, up to the cap', () => {
    const rt = new ParticleRuntime();
    const p = withParams('particles', { rate: [SPAWN_HZ * 2], life: [0.5], lifeRandom: [0], maxCount: [100] });
    const h: EmitHost = { paramsAt: () => p, beatAt: () => 0, hitAgeAt: () => Infinity };
    rt.simulate(2, h, 'x', p);
    rt.update(p, ctx(2));
    const mesh = rt.object.children[0] as THREE.InstancedMesh;
    expect(mesh.count).toBe(60); // 0.5 s of life at 120/s
    const capped = { ...p, maxCount: [100], life: [5] };
    rt.simulate(2, h, 'y', capped);
    rt.update(capped, ctx(2));
    expect((rt.object.children[0] as THREE.InstancedMesh).count).toBe(100);
  });
});
