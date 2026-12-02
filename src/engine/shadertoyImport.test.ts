import { describe, expect, it } from 'vitest';
import { buildShadertoyScene, isShadertoyJSON, parseShadertoy, shaderIdFrom, textureSources } from './shadertoyImport';
import { inputEdges, nodeById, outputSource } from './graph/graph';
import fixtureJson from './fixtures/shadertoy-multipass.json';

/** Shaped like a shadertoy.com API v1 response (src/engine/fixtures/shadertoy-multipass.json). */
export const FIXTURE = JSON.stringify(fixtureJson);

describe('parseShadertoy', () => {
  it('recognises the JSON shapes', () => {
    expect(isShadertoyJSON(FIXTURE)).toBe(true);
    expect(isShadertoyJSON(JSON.stringify(JSON.parse(FIXTURE).Shader))).toBe(true); // page export: no "Shader" wrapper
    expect(isShadertoyJSON(`[${FIXTURE}]`)).toBe(true);
    expect(isShadertoyJSON('void mainImage(out vec4 o, in vec2 f) {}')).toBe(false);
    expect(isShadertoyJSON('{"a": 1}')).toBe(false);
  });

  it('maps passes and channels', () => {
    const plan = parseShadertoy(FIXTURE);
    expect(plan.name).toBe('Feedback test');
    expect(plan.passes.map((p) => p.key)).toEqual(['A', 'B', 'image']);
    const [a, b, img] = plan.passes;
    expect(a.channels[0]).toEqual({ kind: 'prev' }); // Buffer A reading itself
    expect(a.channels[1]).toEqual({ kind: 'pass', pass: 'B' });
    expect(b.channels[0]).toEqual({ kind: 'pass', pass: 'A' });
    expect(img.channels[0]).toEqual({ kind: 'pass', pass: 'A' });
    expect(img.channels[1]).toMatchObject({ kind: 'texture', filter: 'mipmap', wrap: 'repeat' });
    expect(img.channels[2]).toEqual({ kind: 'none' });
    expect(img.channels[3]).toEqual({ kind: 'audio' });
    const notes = plan.notes.join('\n');
    expect(notes).toMatch(/Common code/);
    expect(notes).toMatch(/nearest filtering and repeat wrap/);
    expect(notes).toMatch(/keyboard/);
    expect(notes).toMatch(/Sound pass skipped/);
    expect(textureSources(plan)).toHaveLength(1);
  });

  it('reports API errors and junk clearly', () => {
    expect(() => parseShadertoy('{"Error":"Shader not found"}')).toThrow(/Shader not found/);
    expect(() => parseShadertoy('{nope')).toThrow(/valid JSON/);
    expect(() => parseShadertoy('{"renderpass":[{"type":"buffer","name":"Buffer A","outputs":[{"id":"4dXGR8"}],"code":""}]}')).toThrow(/no Image pass/);
  });
});

describe('buildShadertoyScene', () => {
  it('wires buffers into the channels that read them', () => {
    const plan = parseShadertoy(FIXTURE);
    const { scene, notes } = buildShadertoyScene(plan, {});
    const g = scene.graph;
    expect(g.nodes.map((n) => n.type)).toEqual(['shader', 'shader', 'shader', 'output']);
    const [a, b, img] = g.nodes;
    expect(outputSource(g)?.id).toBe(img.id);
    expect(inputEdges(g, a.id, 'iChannel1')[0]?.from).toBe(b.id);
    expect(inputEdges(g, b.id, 'iChannel0')[0]?.from).toBe(a.id);
    expect(inputEdges(g, img.id, 'iChannel0')[0]?.from).toBe(a.id);
    expect(inputEdges(g, a.id, 'iChannel0')).toHaveLength(0); // self-read is the "Previous frame" binding
    expect((a.data.channels as { kind: string }[])[0].kind).toBe('prev');
    expect((img.data.channels as { kind: string }[])[3].kind).toBe('audio');
    // Common code is at the top of each pass, and time params exist because the code uses iTime
    expect(String(a.data.code)).toContain('float wave(float x)');
    expect(String(b.data.code)).toContain('float wave(float x)');
    expect(a.params.timeSpeed).toEqual([1]);
    expect(notes.join()).toMatch(/couldn't be downloaded/);
    expect(g.nodes.every((n) => n.pos)).toBe(true);
    expect(nodeById(g, img.id)?.name).toBe('Feedback test');
  });

  it('uses downloaded textures', () => {
    const plan = parseShadertoy(FIXTURE);
    const src = textureSources(plan)[0];
    const { scene } = buildShadertoyScene(plan, { [src]: 'asset_1' });
    const img = outputSource(scene.graph)!;
    expect((img.data.channels as unknown[])[1]).toEqual({ kind: 'image', assetId: 'asset_1', filter: 'mipmap', wrap: 'repeat' });
  });
});

describe('shaderIdFrom', () => {
  it('reads links and ids', () => {
    expect(shaderIdFrom('https://www.shadertoy.com/view/Xds3zN')).toBe('Xds3zN');
    expect(shaderIdFrom('Xds3zN')).toBe('Xds3zN');
    expect(shaderIdFrom('not a link')).toBeNull();
  });
});
