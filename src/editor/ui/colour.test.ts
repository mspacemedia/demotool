import { describe, expect, it } from 'vitest';
import { parseColour } from './colour';

describe('parseColour', () => {
  it('reads 6- and 3-digit hex, with or without #', () => {
    expect(parseColour('#ff0000')).toEqual([1, 0, 0]);
    expect(parseColour('00ff00')).toEqual([0, 1, 0]);
    expect(parseColour('#00f')).toEqual([0, 0, 1]);
  });
  it('reads r, g, b numbers, including HDR values above 1', () => {
    expect(parseColour('1, 0.5, 0')).toEqual([1, 0.5, 0]);
    expect(parseColour(' 2 3 4 ')).toEqual([2, 3, 4]);
  });
  it('rejects anything else', () => {
    for (const bad of ['', 'red', '#ff00', '1, 2', '1, -1, 0', 'a, b, c']) expect(parseColour(bad)).toBeNull();
  });
});
