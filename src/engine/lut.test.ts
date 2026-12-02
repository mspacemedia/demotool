import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { lutPixels, parseCube, sampleLut } from './lut';

function identityCube(n: number, extra = ''): string {
  const lines = ['# comment', 'TITLE "Identity"', `LUT_3D_SIZE ${n}`, extra];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) lines.push(`${r / (n - 1)} ${g / (n - 1)} ${b / (n - 1)}`);
  return lines.join('\r\n');
}

describe('parseCube', () => {
  it('reads a 3D LUT with title and comments', () => {
    const lut = parseCube(identityCube(5));
    expect(lut.size).toBe(5);
    expect(lut.title).toBe('Identity');
    expect(lut.data.length).toBe(125 * 3);
    const s = sampleLut(lut, 0.3, 0.6, 0.9);
    expect(s[0]).toBeCloseTo(0.3, 5);
    expect(s[1]).toBeCloseTo(0.6, 5);
    expect(s[2]).toBeCloseTo(0.9, 5);
  });

  it('turns a 1D LUT into a 3D one', () => {
    const lines = ['LUT_1D_SIZE 3', '0 0 0', '0.25 0.5 1', '1 1 1'];
    const lut = parseCube(lines.join('\n'));
    const s = sampleLut(lut, 0.5, 0.5, 0.5);
    expect(s[0]).toBeCloseTo(0.25, 2);
    expect(s[1]).toBeCloseTo(0.5, 2);
    expect(s[2]).toBeCloseTo(1, 2);
  });

  it('applies DOMAIN_MIN / DOMAIN_MAX', () => {
    // identity over 0..2: input 0.5 sits at a quarter of the domain
    const lut = parseCube(identityCube(9, 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2'));
    expect(sampleLut(lut, 0.5, 0.5, 0.5)[0]).toBeCloseTo(0.25, 3);
  });

  it('rejects files without a size or with missing data', () => {
    expect(() => parseCube('0 0 0')).toThrow(/LUT_3D_SIZE/);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow(/expected 8/);
  });

  it('lays out pixels top-down like a PNG LUT strip', () => {
    const lut = parseCube(identityCube(4));
    const px = lutPixels(lut);
    const w = 16;
    // image top-left (WebGL top row = row 3): r=0, g=0, b=0
    const at = (x: number, row: number, c: number) => THREE.DataUtils.fromHalfFloat(px[(row * w + x) * 4 + c]);
    expect(at(0, 3, 1)).toBe(0);
    // WebGL bottom row = green 1
    expect(at(0, 0, 1)).toBe(1);
    // third blue slice starts at x = 8: blue = 2/3
    expect(at(8, 3, 2)).toBeCloseTo(2 / 3, 2);
    expect(at(11, 3, 0)).toBe(1);
  });
});
