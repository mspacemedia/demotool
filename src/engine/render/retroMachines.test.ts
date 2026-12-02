import { describe, expect, it } from 'vitest';
import { commonColour, MACHINES, pickPalette } from './retroMachines';

const noise = (n: number) => {
  const px = new Float32Array(n * 3);
  for (let i = 0; i < px.length; i++) px[i] = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
  return px;
};

describe('retro machines', () => {
  it('every machine is complete and fits the GPU limits', () => {
    for (const m of MACHINES) {
      expect(m.palette || m.colours, m.name).toBeTruthy();
      expect((m.palette?.length ?? m.colours)!, m.name).toBeLessThanOrEqual(256);
      if (m.cell) {
        expect(m.cell.w * m.cell.h, m.name).toBeLessThanOrEqual(64);
        expect(m.palette, m.name).toBeTruthy();
      }
    }
  });

  it('picks at most n colours at the machine depth', () => {
    const px = noise(4000);
    const st = pickPalette(px, 16, 3);
    expect(st.length).toBeLessThanOrEqual(16);
    expect(st.length).toBeGreaterThan(8);
    // 3 bits: every channel is one of 8 levels
    for (const c of st) for (const v of c) expect(Math.abs(Math.round((v / 255) * 7) - (v / 255) * 7)).toBeLessThan(1e-6);
    // dark to light
    const l = st.map((c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
    expect([...l].sort((a, b) => a - b)).toEqual(l);
  });

  it('snaps to the hardware colours and finds the background', () => {
    const cpc = MACHINES.find((m) => m.name.startsWith('Amstrad CPC mode 0'))!;
    const pal = pickPalette(noise(2000), 16, undefined, cpc.master);
    for (const c of pal) for (const v of c) expect([0, 128, 255]).toContain(v);
    const blueish = new Float32Array(300).map((_, i) => (i % 3 === 2 ? 0.45 : 0.15));
    const c64 = MACHINES.find((m) => m.name.startsWith('C64 hires'))!;
    expect(commonColour(blueish, c64.palette!)).toBe(6);
  });
});
