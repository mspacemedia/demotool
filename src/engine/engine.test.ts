import { describe, expect, it } from 'vitest';
import { BANDS, fftBands } from './audio';
import { evalCurve, removeKey, setKey } from './curves';
import { outputSource, paramSpecs, syncShaderParams, topoSort } from './graph/graph';
import { resolveParams } from './params';
import { activeClip, clipLocalTime, migrateProject, paramPath, productionEnd, referenceClip } from './project';
import { buildFragment, parseAttributes, parseInfoLog, parseUniforms } from './shaders/glsl';
import { defaultProject } from './templates';
import { fxByKey } from './fx';

describe('curves', () => {
  const c = { keys: [
    { t: 0, v: 0, interp: 'linear' as const },
    { t: 1, v: 10, interp: 'step' as const },
    { t: 2, v: 20, interp: 'smooth' as const },
    { t: 3, v: 0, interp: 'linear' as const },
  ] };
  it('holds outside the key range', () => {
    expect(evalCurve(c, -5)).toBe(0);
    expect(evalCurve(c, 99)).toBe(0);
  });
  it('interpolates linear, step and smooth', () => {
    expect(evalCurve(c, 0.5)).toBeCloseTo(5);
    expect(evalCurve(c, 1.5)).toBe(10);
    expect(evalCurve(c, 2.5)).toBeCloseTo(10);
    expect(evalCurve(c, 2.25)).toBeCloseTo(20 - 20 * 0.15625);
  });
  it('setKey keeps keys sorted and replaces existing', () => {
    let k = setKey(undefined, 2, 1);
    k = setKey(k, 1, 5);
    k = setKey(k, 2, 7);
    expect(k.keys.map((x) => [x.t, x.v])).toEqual([[1, 5], [2, 7]]);
    expect(removeKey(k, 1).keys).toHaveLength(1);
  });
});

describe('[expose] attributes', () => {
  it('only exposed uniforms become params, with Unity-style attributes', () => {
    const code = [
      'uniform float uTime;',
      'uniform float hidden;',
      '[expose, header("Motion"), range(0, 8), default(2), tooltip("Forward, speed")]',
      'uniform float speed;',
      '// [expose]',
      '// [color, default(1, 0.5, 0)]',
      'uniform vec3 tint;',
      '[expose] uniform vec2 off;',
      '[expose, options("Off", "Low", "High")]',
      'uniform int quality;',
      '[expose, toggle]',
      'uniform float strobe;',
      '[expose]',
      'float notAUniform = 1.0;',
      'uniform float orphan;',
    ].join('\n');
    const u = parseUniforms(code);
    expect(u.map((x) => x.name)).toEqual(['speed', 'tint', 'off', 'quality', 'strobe']);
    expect(u[0]).toMatchObject({ default: [2], min: 0, max: 8, header: 'Motion', tooltip: 'Forward, speed' });
    expect(u[1]).toMatchObject({ color: true, default: [1, 0.5, 0], size: 3 });
    expect(u[2].default).toHaveLength(2);
    expect(u[3]).toMatchObject({ type: 'int', options: ['Off', 'Low', 'High'], min: 0, max: 2, step: 1 });
    expect(u[4]).toMatchObject({ toggle: true, min: 0, max: 1 });
  });
  it('a seconds uniform can be a moment in the scene (its slider spans the clip)', () => {
    const u = parseUniforms(['[expose, range(0, 30), unit("s"), sceneTime]', 'uniform float hitAt;', '[expose, unit("s")]', 'uniform float fade;'].join('\n'));
    expect(u[0]).toMatchObject({ unit: 's', sceneTime: true });
    expect(u[1].sceneTime).toBeUndefined();
  });
  it('attribute lines are stripped from the compiled source without shifting lines', () => {
    const code = '[expose, range(0, 1)]\nuniform float a;\n[expose] uniform float b;\nvoid mainImage(out vec4 c, in vec2 f) { c = vec4(a + b); }';
    const built = buildFragment(code);
    expect(built.source).not.toContain('[expose');
    expect(built.source).toContain('uniform float b;');
    const idx = built.source.split('\n').findIndex((l) => l.includes('mainImage(out'));
    expect(built.lineMap[idx]).toBe(4);
  });
  it('parseAttributes handles nesting and quotes', () => {
    expect(parseAttributes('[expose, label("a, b"), range(-1, 1)][step(0.1)]')).toEqual([
      { name: 'expose', args: [] },
      { name: 'label', args: ['a, b'] },
      { name: 'range', args: [-1, 1] },
      { name: 'step', args: [0.1] },
    ]);
  });
  it('syncShaderParams keeps matching values and drops stale ones', () => {
    const p = syncShaderParams('[expose, default(3)]\nuniform float a;\n[expose]\nuniform vec2 b;', { a: [9], c: [1] });
    expect(p).toEqual({ a: [9], b: [0.5, 0.5] });
  });
  it('built-in node types declare their params', () => {
    const audio = defaultProject().master[0];
    expect(paramSpecs(audio).map((x) => x.name)).toEqual(['volume', 'lowpass', 'highpass', 'resonance']);
  });
});

describe('shader build', () => {
  it('maps driver error lines back to user lines, through includes', () => {
    const code = '#include "noise"\nvoid mainImage(out vec4 c, in vec2 f) {\n  c = vec4(oops);\n}';
    const built = buildFragment(code);
    const driverLine = built.source.split('\n').findIndex((l) => l.includes('oops')) + 1;
    const errs = parseInfoLog(`ERROR: 0:${driverLine}: 'oops' : undeclared identifier\n`, built.lineMap);
    expect(errs).toEqual([{ line: 3, message: "'oops' : undeclared identifier" }]);
    expect(built.source.startsWith('#version 300 es')).toBe(true);
  });
});

describe('graph', () => {
  it('topo sorts and rejects cycles', () => {
    const n = (id: string) => ({ id, type: 'shader', params: {}, data: {} });
    const e = (from: string, to: string) => ({ id: from + to, from, fromPort: 'image', to, toPort: 'image' });
    expect(topoSort({ nodes: [n('b'), n('a')], edges: [e('a', 'b')] }).map((x) => x.id)).toEqual(['a', 'b']);
    expect(() => topoSort({ nodes: [n('a'), n('b')], edges: [e('a', 'b'), e('b', 'a')] })).toThrow(/cycle/);
  });
  it('finds the output source in the default project', () => {
    const p = defaultProject();
    expect(outputSource(p.scenes[0].graph)?.type).toBe('shader');
  });
});

describe('project', () => {
  it('seeds the outline width on older 3D nodes so their keys resolve immediately', () => {
    const p = defaultProject();
    const scene = p.scenes[0];
    const node = { id: 'mesh', type: 'mesh', params: { style: [3] }, data: {} };
    scene.graph.nodes.push(node);
    const saved = migrateProject(p);
    const mesh = saved.scenes[0].graph.nodes.find((n) => n.id === node.id)!;
    expect(mesh.params.lineThickness).toEqual([1]);
    saved.automation[paramPath(scene.id, mesh.id, 'lineThickness')] = { keys: [{ t: 0, v: 8, interp: 'linear' }] };
    expect(resolveParams(saved, scene.id, mesh, 0).lineThickness).toEqual([8]);
  });

  it('resolves automation over constants', () => {
    const p = defaultProject();
    const scene = p.scenes[0];
    const node = scene.graph.nodes[0];
    p.automation[paramPath(scene.id, node.id, 'speed', 0)] = { keys: [{ t: 0, v: 0, interp: 'linear' }, { t: 2, v: 4, interp: 'linear' }] };
    expect(resolveParams(p, scene.id, node, 1).speed).toEqual([2]);
    expect(resolveParams(p, scene.id, node, 1).twist).toEqual(node.params.twist);
  });
  it('picks the active clip by time and track', () => {
    const p = defaultProject();
    expect(activeClip(p, 3)?.sceneId).toBe(p.scenes[0].id);
    expect(activeClip(p, 20)?.sceneId).toBe(p.scenes[1].id);
    expect(activeClip(p, 99)).toBeUndefined();
  });
  it('migrates a v0 document', () => {
    const p = migrateProject({ scenes: [{ id: 's', name: 'S', graph: { nodes: [{ id: 'n', type: 'shader' }], edges: [] } }] });
    expect(p.version).toBe(4);
    expect(p.beatOffset).toBe(0);
    expect(p.scenes[0].graph.nodes[0].params).toEqual({});
  });
});

describe('fft', () => {
  it('a bass sine lights the bass band and is deterministic', () => {
    const sr = 44100;
    const samples = new Float32Array(sr);
    for (let i = 0; i < sr; i++) samples[i] = 0.8 * Math.sin((2 * Math.PI * 80 * i) / sr);
    const a = fftBands({ samples, sampleRate: sr }, 0.5);
    const b = fftBands({ samples, sampleRate: sr }, 0.5);
    expect(a).toEqual(b);
    expect(a[0]).toBeGreaterThan(0.6);
    expect(a[0]).toBeGreaterThan(a[2] + 0.3);
    expect(BANDS).toHaveLength(4);
  });
  it('silence is zero', () => {
    expect(fftBands({ samples: new Float32Array(44100), sampleRate: 44100 }, 0.5)).toEqual([0, 0, 0, 0]);
  });
});

describe('clip-relative keys (v3)', () => {
  it('migrates song-time keys of scene params to scene-local time using the first clip', () => {
    const p = defaultProject() as any;
    const plasma = p.scenes[1];
    const node = plasma.graph.nodes[0];
    p.version = 2;
    p.automation[`${plasma.id}/${node.id}/zoom/0`] = { keys: [{ t: 17, v: 1, interp: 'linear' }] }; // plasma clip starts at 15
    p.automation[`master/audio/volume/0`] = { keys: [{ t: 17, v: 1, interp: 'linear' }] };
    const m = migrateProject(p);
    expect(m.version).toBeGreaterThanOrEqual(3);
    expect(m.automation[`${plasma.id}/${node.id}/zoom/0`].keys[0].t).toBe(2);
    expect(m.automation['master/audio/volume/0'].keys[0].t).toBe(17); // master stays song time
  });
  it('local time follows clip start and in-point; reference clip prefers the one under the playhead', () => {
    const clip = { id: 'c', sceneId: 's', start: 10, duration: 8, track: 0, offset: 2 };
    expect(clipLocalTime(clip, 13)).toBe(5);
    const p = defaultProject();
    const s0 = p.scenes[0].id;
    p.timeline.clips.push({ id: 'second', sceneId: s0, start: 40, duration: 4, track: 0 });
    expect(referenceClip(p, s0, 41)?.id).toBe('second');
    expect(referenceClip(p, s0, 100)?.start).toBe(0); // nothing under t -> first clip
    expect(referenceClip(p, s0, 100, 'second')?.id).toBe('second');
  });
});

describe('production end + master video', () => {
  it('ends at the last clip, not at the end of the music', () => {
    const p = defaultProject();
    p.duration = 246; // long song
    expect(productionEnd(p)).toBe(32);
    p.timeline.clips = [];
    expect(productionEnd(p)).toBe(246);
  });
  it('older projects gain a master Video node with a fade param', () => {
    const p = defaultProject() as any;
    p.master = p.master.filter((n: any) => n.type !== 'video');
    const m = migrateProject(p);
    expect(m.master.map((n) => n.type)).toEqual(['audio', 'video']);
    expect(m.master[1].params.fade).toEqual([0]);
  });
});

describe('layered audio (v4)', () => {
  it('migrates the single soundtrack into the first audio clip', () => {
    const p = defaultProject() as any;
    delete p.audioClips;
    p.version = 3;
    p.duration = 200;
    p.audio = { assetId: 'a1', name: 'song.mp3' };
    const m = migrateProject(p);
    expect((m as any).audio).toBeUndefined();
    expect(m.audioClips).toEqual([expect.objectContaining({ assetId: 'a1', start: 0, offset: 0, duration: 200, track: 0, gain: 1 })]);
  });
});

describe('effect code upgrades', () => {
  it('patches an old outer glow saved in a project to the mip-sampled version', () => {
    const now = String(fxByKey('outerglow')!.code);
    const old = now
      .replace('vec4 shapeAt(vec2 uv, float lod) {\n  vec4 c = textureLod(iChannel0, uv, lod);', 'vec4 shapeAt(vec2 uv) {\n  vec4 c = texture(iChannel0, uv);')
      .replace(/ {2}\/\/ read a mip level[^\n]*\n {2}float lod = [^\n]*\n/, '')
      .replace('shapeAt(uv + o, lod)', 'shapeAt(uv + o)')
      .replace('shapeAt(uv, 0.0)', 'shapeAt(uv)');
    expect(old).not.toContain('lod');
    const p = migrateProject({ scenes: [{ id: 's', name: 'S', graph: { nodes: [{ id: 'g', type: 'shader', data: { fx: 'outerglow', code: old } }], edges: [] } }] });
    expect(p.scenes[0].graph.nodes[0].data.code).toBe(now);
    // already-current or hand-edited code is left alone
    expect(migrateProject(p).scenes[0].graph.nodes[0].data.code).toBe(now);
  });
});

describe('image node', () => {
  it('has animatable placement, motion, sampling and look params', () => {
    const names = paramSpecs({ id: 'i', type: 'image', params: {}, data: { assetId: 'a' } }).map((p) => p.name);
    expect(names).toEqual(['fit', 'zoom', 'offset', 'angle', 'scroll', 'spin', 'tile', 'pixelated', 'tint', 'brightness', 'contrast', 'saturation', 'opacity', 'background']);
  });
});

describe('physics signature', () => {
  it('restarts the simulation for motion edits only', async () => {
    const { physicsSignature } = await import('./physics/sim');
    const p = defaultProject();
    const scene = p.scenes[0];
    const r3d = { id: 'r', type: 'render3d', params: { gravity: [0, -9.81, 0] }, data: {} };
    const box = { id: 'b', type: 'mesh', params: { body: [1], mass: [1], color: [1, 0, 0], position: [0, 2, 0] }, data: {} };
    const sig = () => physicsSignature(p, scene, r3d, [box]);
    const a = sig();
    box.params.color = [0, 1, 0];
    expect(sig()).toBe(a);
    box.params.mass = [2];
    expect(sig()).not.toBe(a);
    box.params.mass = [1];
    p.automation[paramPath(scene.id, 'b', 'position', 1)] = { keys: [{ t: 0, v: 2, interp: 'linear' }] };
    expect(sig()).not.toBe(a);
  });
});

describe('effect alpha', () => {
  it('upgrades saved effect code and keeps current presets unchanged', async () => {
    const { FX_PATCHES, upgradeFxCode } = await import('./fx2');
    for (const key of ['merge', 'edges', 'blur', 'riso']) {
      const now = String(fxByKey(key)!.code);
      let old = now;
      for (const patch of FX_PATCHES[key]) for (const [from, to] of [...patch].reverse()) old = old.replace(to, from);
      expect(old).not.toBe(now);
      expect(upgradeFxCode(key, old)).toBe(now);
      expect(upgradeFxCode(key, now)).toBe(now);
    }
    expect(String(fxByKey('merge')!.code)).toContain('uniform float alpha3;');
  });

  it('seeds saved Riso screen angles without replacing existing ink settings', async () => {
    const { FX_PATCHES } = await import('./fx2');
    const current = String(fxByKey('riso')!.code);
    let old = current;
    for (const patch of FX_PATCHES.riso) for (const [from, to] of [...patch].reverse()) old = old.replace(to, from);
    const project = defaultProject();
    const node = project.scenes[0].graph.nodes[0];
    node.data = { fx: 'riso', code: old };
    node.params = { dotSize: [19.59], screenAngle2: [32] };
    const migrated = migrateProject(project).scenes[0].graph.nodes[0];
    expect(migrated.data.code).toBe(current);
    expect(migrated.params).toEqual({ dotSize: [19.59], screenAngle1: [15], screenAngle2: [32], screenAngle3: [45] });
  });

  it('upgrades saved scene preset code (Matrix rain falls instead of rising)', async () => {
    const { PRESET_PATCHES, upgradePresetCode } = await import('./fx2');
    const { presetByKey } = await import('./shaderLibrary');
    const now = presetByKey('matrix')!.code;
    const [from, to] = PRESET_PATCHES[0];
    const old = now.replace(to, from);
    expect(old).not.toBe(now);
    expect(upgradePresetCode(old)).toBe(now);
    expect(upgradePresetCode(now)).toBe(now);
  });
});
