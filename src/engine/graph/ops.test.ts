import { describe, expect, it } from 'vitest';
import { defaultProject } from '../templates';
import { buildFragment } from '../shaders/glsl';
import { buildDeformTest, DEFAULT_DEFORM } from '../deformCode';
import { FX } from '../fx';
import { outputSource, paramSpecs } from './graph';
import { addObject, effectChain, ensureRender3D, insertEffect, makeNode, moveEffect, removeNode, renderObjects } from './ops';

const scene = () => defaultProject().scenes[0];
const names = (s: ReturnType<typeof scene>) => effectChain(s).chain.map((n) => n.name);

describe('effect chain', () => {
  it('inserts effects in order before Output', () => {
    const s = scene();
    const shader = outputSource(s.graph)!;
    insertEffect(s, 'bloom');
    insertEffect(s, 'grain');
    const { source, chain } = effectChain(s);
    expect(source?.id).toBe(shader.id);
    expect(chain.map((n) => n.name)).toEqual(['Bloom', 'Film grain']);
    expect(outputSource(s.graph)?.name).toBe('Film grain');
    expect(chain[1].data.fx).toBe('grain');
  });
  it('depth effects wire themselves to the Render 3D passes and keep the chain intact', () => {
    const s = scene();
    const r3d = ensureRender3D(s);
    const dof = insertEffect(s, 'dof');
    const ssao = insertEffect(s, 'ssao');
    const glow = insertEffect(s, 'bloomEmission');
    const into = (id: string) =>
      s.graph.edges
        .filter((e) => e.to === id)
        .map((e) => `${e.from === r3d.id ? 'r3d' : 'fx'}.${e.fromPort}>${e.toPort}`)
        .sort();
    expect(into(dof.id)).toEqual(['r3d.depth>iChannel1', 'r3d.image>iChannel0']);
    expect(into(ssao.id)).toEqual(['fx.image>iChannel0', 'r3d.depth>iChannel1', 'r3d.normal>iChannel2']);
    expect(into(glow.id)).toEqual(['fx.image>image', 'r3d.emission>emission']);
    expect(glow.params.threshold).toEqual([0]);
    expect(effectChain(s).source?.id).toBe(r3d.id);
    expect(names(s)).toEqual(['Depth of field (bokeh)', 'Ambient occlusion (SSAO)', 'Selective bloom (emission)']);
  });
  it('reorders and removes effects, keeping the image flowing', () => {
    const s = scene();
    const a = insertEffect(s, 'rgbsplit');
    insertEffect(s, 'vignette');
    const c = insertEffect(s, 'crt');
    moveEffect(s, c.id, -1);
    expect(names(s)).toEqual(['RGB split', 'CRT', 'Vignette']);
    removeNode(s, a.id);
    expect(names(s)).toEqual(['CRT', 'Vignette']);
    expect(effectChain(s).source?.type).toBe('shader');
    expect(s.graph.edges.every((e) => s.graph.nodes.some((n) => n.id === e.from) && s.graph.nodes.some((n) => n.id === e.to))).toBe(true);
  });
  it('every effect shader template exposes params and builds', () => {
    for (const fx of FX.filter((f) => f.code)) {
      const n = makeNode('shader', { data: { code: fx.code, fx: fx.key } });
      expect(paramSpecs(n).length, fx.key).toBeGreaterThan(0);
      expect(buildFragment(fx.code!).source).toContain('iChannel0');
    }
  });
});

describe('3D setup', () => {
  it('ensureRender3D puts Render 3D under the effects and the old shader behind it', () => {
    const s = scene();
    const shader = outputSource(s.graph)!;
    insertEffect(s, 'bloom');
    const r3d = ensureRender3D(s);
    expect(ensureRender3D(s).id).toBe(r3d.id); // idempotent
    expect(effectChain(s).source?.id).toBe(r3d.id);
    expect(names(s)).toEqual(['Bloom']);
    expect(s.graph.edges.some((e) => e.from === shader.id && e.to === r3d.id && e.toPort === 'background')).toBe(true);
    expect(s.graph.edges.some((e) => e.to === r3d.id && e.toPort === 'camera')).toBe(true);
    expect(renderObjects(s, r3d.id).map((n) => n.type)).toEqual(['light', 'light']);
  });
  it('adds deformable objects with default deform code whose uniforms become params', () => {
    const s = scene();
    const text = addObject(s, 'text');
    expect(text.data.text).toBe('DEMO');
    expect(text.data.vertexCode).toBe(DEFAULT_DEFORM);
    const specNames = paramSpecs(text).map((p) => p.name);
    expect(specNames).toEqual(expect.arrayContaining(['reveal', 'scatter', 'twist', 'noiseAmount', 'bassPulse']));
    expect(Object.keys(text.params)).toEqual(expect.arrayContaining(['reveal', 'twist']));
    expect(buildDeformTest(DEFAULT_DEFORM).source).toContain('vec3 deform(vec3 p, vec3 n)');
  });
  it('model animation options come from the loaded clip names', () => {
    const m = makeNode('model', { data: { assetId: 'a', clipNames: ['Walk', 'Run'] } });
    expect(paramSpecs(m).find((p) => p.name === 'animation')?.options).toEqual(['(none)', 'Walk', 'Run']);
  });
});

describe('shadertoy compatibility', () => {
  it('maps the Shadertoy inputs onto engine uniforms', () => {
    const src = buildFragment('void mainImage(out vec4 o, in vec2 f) { o = texture(iChannel0, f / iResolution.xy) * iTime; }').source;
    for (const s of ['#define iTime uShaderTime', '#define iResolution vec3(uResolution, 1.0)', 'uniform sampler2D iChannel0;', 'uniform vec3 iChannelResolution[4];', '#define iMouse uMouse', 'uniform int uFrame;'])
      expect(src).toContain(s);
  });
});

describe('deformable nodes', () => {
  it("node params never share a name with the default deform's uniforms", async () => {
    const { DEFORMABLE, NODE_TYPES } = await import('./graph');
    const { parseUniforms } = await import('../shaders/glsl');
    const uniforms = new Set(parseUniforms(DEFAULT_DEFORM).map((u) => u.name));
    for (const type of DEFORMABLE) {
      const clash = NODE_TYPES[type].params.map((p) => p.name).filter((n) => uniforms.has(n));
      expect(clash, type).toEqual([]);
    }
  });
});
