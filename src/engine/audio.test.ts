import { describe, expect, it } from 'vitest';
import { AUDIO_TEX_WIDTH, analysisFrom, stereoWave } from './audio';

const W = AUDIO_TEX_WIDTH;

describe('stereoWave', () => {
  it('writes left to row 0 and right to row 1, centred on t', () => {
    const n = 48000;
    const left = new Float32Array(n).fill(0.5);
    const right = new Float32Array(n).fill(-0.5);
    const src = analysisFrom({ numberOfChannels: 2, length: n, sampleRate: 48000, getChannelData: (c) => (c === 0 ? left : right) });
    const out = stereoWave(src, 0.5, new Uint8Array(W * 2));
    expect(out[10]).toBe(191); // (0.5 * 0.5 + 0.5) * 255
    expect(out[W + 10]).toBe(64);
  });

  it('duplicates mono and reads silence outside the track', () => {
    const samples = new Float32Array(1000).fill(1);
    const out = stereoWave({ samples, sampleRate: 1000 }, 0, new Uint8Array(W * 2));
    expect(out[0]).toBe(128); // before the start
    expect(out[W - 1]).toBe(255);
    expect(out[2 * W - 1]).toBe(255);
    expect(stereoWave(null, 0, new Uint8Array(W * 2)).every((v) => v === 128)).toBe(true);
  });
});
