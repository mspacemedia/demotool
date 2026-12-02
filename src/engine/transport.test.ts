import { afterEach, describe, expect, it, vi } from 'vitest';
import { Transport } from './transport';

/** Just enough AudioContext for Transport without a buffer (it then runs on performance.now). */
function fakeCtx(): AudioContext {
  const param = () => ({ value: 0, setTargetAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), type: '', connect: (x: unknown) => x });
  return { createGain: node, createBiquadFilter: node, destination: {}, currentTime: 0, state: 'running', resume: async () => {} } as unknown as AudioContext;
}

let now = 0;
afterEach(() => vi.restoreAllMocks());

describe('transport', () => {
  it('stops at the end without recursing (regression: "Maximum call stack size exceeded")', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    now = 0;
    const tr = new Transport(fakeCtx());
    tr.loop = false;
    tr.duration = 3;
    tr.play();
    now = 1500;
    expect(tr.time()).toBeCloseTo(1.5);
    now = 4500; // past the end
    expect(tr.time()).toBe(3);
    expect(tr.isPlaying).toBe(false);
    expect(() => tr.pause()).not.toThrow();
    expect(tr.time()).toBe(3);
    tr.play(); // from the end restarts at 0
    expect(tr.time()).toBe(0);
  });

  it('loops back to 0 at the end, and pause/seek past the end are safe', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    now = 0;
    const tr = new Transport(fakeCtx());
    tr.loop = true;
    tr.duration = 2;
    tr.play();
    now = 2500;
    expect(() => tr.pause()).not.toThrow(); // pausing after the end used to recurse via time()
    expect(tr.time()).toBe(2);
    tr.play();
    now = 5000;
    expect(tr.time()).toBe(0);
    expect(tr.isPlaying).toBe(true);
    expect(() => tr.seek(1)).not.toThrow();
    expect(tr.time()).toBeCloseTo(1);
  });
});
