import { describe, expect, it } from 'vitest';
import { FX } from './fx';
import { SHAPE_FX } from './fx8';
import { SHADER_PRESETS } from './shaderLibrary';
import { BASIC_PRESETS } from './shaderLibrary5';
import { parseUniforms } from './shaders/glsl';

// GLSL ES 3.0 keywords that are easy to pick by accident as a uniform name
const RESERVED = new Set(['layout', 'smooth', 'flat', 'centroid', 'sample', 'filter', 'input', 'output', 'common', 'partition', 'active', 'invariant', 'precision', 'packed', 'superp']);

describe('preset and effect libraries', () => {
  it('has unique keys', () => {
    const presetKeys = SHADER_PRESETS.map((p) => p.key);
    expect(new Set(presetKeys).size).toBe(presetKeys.length);
    const fxKeys = FX.map((f) => f.key);
    expect(new Set(fxKeys).size).toBe(fxKeys.length);
  });

  it('lists the Basics first so the library shows them at the top', () => {
    expect(SHADER_PRESETS.slice(0, BASIC_PRESETS.length).map((p) => p.key)).toEqual(BASIC_PRESETS.map((p) => p.key));
  });

  it.each([...BASIC_PRESETS, ...SHAPE_FX].map((p) => [p.key, p.code ?? ''] as const))('%s exposes named, defaulted, non-reserved params', (_key, code) => {
    const decls = parseUniforms(code);
    expect(decls.length).toBeGreaterThan(0);
    for (const d of decls) expect(RESERVED.has(d.name), d.name).toBe(false);
    // an explicit default on every control, so a new node starts from the intended look
    const missing = code.split('\n').filter((l) => /^\[expose/.test(l) && !/default\(/.test(l));
    expect(missing).toEqual([]);
  });
});
