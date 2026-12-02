import { describe, expect, it } from 'vitest';
import { evalSignal, SIGNAL_PARAMS, type SignalEnv } from './signals';
import { syncParams } from './graph/graph';
import type { GraphNode, ParamValues } from './project';

const env: SignalEnv = { audio: null, hits: [1, 2.5, 4], bpm: 120, beatsPerBar: 4 };
const node = (type: string, data: Record<string, unknown> = {}): GraphNode => ({ id: 'n', type, params: {}, data });
const params = (type: string, over: Record<string, number> = {}): ParamValues => {
  const p = syncParams(SIGNAL_PARAMS[type], {});
  for (const [k, v] of Object.entries(over)) p[k] = [v];
  return p;
};
/** value at song time t (120 BPM: 2 beats a second) */
const at = (type: string, t: number, over: Record<string, number> = {}, data: Record<string, unknown> = {}, input: (p: string) => number[] | null = () => null) =>
  evalSignal(node(type, data), params(type, over), env, { t, beat: t * 2 }, input);

describe('signal nodes', () => {
  it('euclidean rhythm: 3 pulses in 8 steps is the tresillo', () => {
    const gates: number[] = [];
    for (let s = 0; s < 8; s++) gates.push(at('sigEuclid', (s + 0.1) / 8, { steps: 8, pulses: 3, shape: 0, gate: 0.5 })[0]);
    expect(gates).toEqual([1, 0, 0, 1, 0, 0, 1, 0]);
    // rotation shifts the pattern
    const rot: number[] = [];
    for (let s = 0; s < 8; s++) rot.push(at('sigEuclid', (s + 0.1) / 8, { steps: 8, pulses: 3, shape: 0, rotation: 1 })[0]);
    expect(rot).toEqual([0, 1, 0, 0, 1, 0, 0, 1]);
  });

  it('envelope: attack, hold and decay after each beat', () => {
    const o = { trigger: 0, attack: 0.1, hold: 0.1, decay: 0.2, shape: 1 };
    expect(at('sigEnvelope', 0.5, o)[0]).toBeCloseTo(0); // beat 1 starts at 0.5 s
    expect(at('sigEnvelope', 0.55, o)[0]).toBeCloseTo(0.5);
    expect(at('sigEnvelope', 0.65, o)[0]).toBeCloseTo(1);
    expect(at('sigEnvelope', 0.8, o)[0]).toBeCloseTo(0.5);
    expect(at('sigEnvelope', 0.95, o)[0]).toBeCloseTo(0);
  });

  it('envelope on hits, with times in beats', () => {
    expect(at('sigEnvelope', 0.9, { trigger: 3, attack: 0, decay: 0.2 })[0]).toBe(0); // before the first hit
    expect(at('sigEnvelope', 2.6, { trigger: 3, attack: 0, decay: 0.2 })[0]).toBeCloseTo(0.5);
    // 0.4 beats at 120 BPM = 0.2 s
    expect(at('sigEnvelope', 2.6, { trigger: 3, attack: 0, decay: 0.4, timeUnit: 1 })[0]).toBeCloseTo(0.5);
  });

  it('sample & hold: same value within a beat, new one on the next, repeatable', () => {
    const a = at('sigSampleHold', 0.51)[0];
    expect(at('sigSampleHold', 0.99)[0]).toBe(a);
    expect(at('sigSampleHold', 1.01)[0]).not.toBe(a);
    expect(at('sigSampleHold', 0.6)[0]).toBe(a);
    const q = at('sigSampleHold', 3.3, { levels: 3, min: 0, max: 2 })[0];
    expect([0, 1, 2]).toContain(q);
  });

  it('step sequencer: lanes, pattern and gate', () => {
    const pattern = [[1, 0, 0.5, 0], [0, 1, 0, 0]];
    const step = (s: number, frac = 0.1) => at('sigSequencer', (s + frac) / 8, { length: 4, shape: 0, gate: 0.5 }, { pattern });
    expect(step(0)).toEqual([1, 0, 0, 0]);
    expect(step(1)).toEqual([0, 1, 0, 0]);
    expect(step(2)[0]).toBe(0.5);
    expect(step(0, 0.7)[0]).toBe(0); // past the gate
    expect(step(4)).toEqual(step(0)); // length 4 loops
  });

  it('swing delays the second step of each pair', () => {
    const pattern = [[0, 1]];
    // without swing step 1 starts at 1/8 s; with swing 0.5 it starts at 1.5/8 s
    expect(at('sigSequencer', 1.2 / 8, { length: 2, shape: 0, gate: 1 }, { pattern })[0]).toBe(1);
    expect(at('sigSequencer', 1.2 / 8, { length: 2, shape: 0, gate: 1, swing: 0.5 }, { pattern })[0]).toBe(0);
    expect(at('sigSequencer', 1.6 / 8, { length: 2, shape: 0, gate: 1, swing: 0.5 }, { pattern })[0]).toBe(1);
  });

  it('LFO shapes', () => {
    expect(at('sigLfo', 0, { shape: 0 })[0]).toBeCloseTo(0);
    expect(at('sigLfo', 1, { shape: 0, rate: 4 })[0]).toBeCloseTo(1); // half a 4-beat cycle
    expect(at('sigLfo', 0.5, { shape: 1, rate: 4 })[0]).toBeCloseTo(0.5);
    expect(at('sigLfo', 0.5, { shape: 2, rate: 4, width: 0.5 })[0]).toBe(1);
    expect(at('sigLfo', 1.5, { shape: 2, rate: 4, width: 0.5 })[0]).toBe(0);
  });

  it('combine: wired inputs win over the constants, per channel', () => {
    expect(at('sigMath', 0, { op: 0, a: 0.25, b: 0.5 })).toEqual([0.75]);
    expect(at('sigMath', 0, { op: 2, b: 2 }, {}, (p) => (p === 'a' ? [0.5, 1] : null))).toEqual([1, 2]);
    expect(at('sigMath', 0, { op: 0, a: 1, b: 1, clampOut: 1 })).toEqual([1]);
  });

  it('MIDI / OSC: live value when there is one, else the keyed param', () => {
    expect(at('sigMidi', 0, { value: 0.3 })).toEqual([0.3]);
    const live: SignalEnv = { ...env, live: () => 0.8 };
    expect(evalSignal(node('sigMidi'), params('sigMidi', { value: 0.3 }), live, { t: 0, beat: 0 }, () => null)).toEqual([0.8]);
    const oscLive: SignalEnv = { ...env, live: () => 50 };
    expect(evalSignal(node('sigOsc'), params('sigOsc', { inMin: 0, inMax: 100 }), oscLive, { t: 0, beat: 0 }, () => null)[0]).toBeCloseTo(0.5);
  });

  it('frequency band follows a tone in its range, and releases slowly', () => {
    const sr = 48000;
    const samples = new Float32Array(sr * 2);
    // a 100 Hz tone for the first second, then silence
    for (let i = 0; i < sr; i++) samples[i] = 0.5 * Math.sin((2 * Math.PI * 100 * i) / sr);
    const audio = { samples, sampleRate: sr };
    const e2: SignalEnv = { ...env, audio };
    const band = (t: number, over: Record<string, number>) => evalSignal(node('sigBand'), params('sigBand', over), e2, { t, beat: t * 2 }, () => null)[0];
    expect(band(0.5, { lo: 60, hi: 150, release: 0 })).toBeGreaterThan(0.5);
    expect(band(0.5, { lo: 2000, hi: 4000, release: 0 })).toBeLessThan(0.05);
    expect(band(1.5, { lo: 60, hi: 150, release: 0 })).toBe(0);
    // with a 0.5 s release it is still falling 0.2 s after the tone stops
    expect(band(1.2, { lo: 60, hi: 150, release: 0.5 })).toBeGreaterThan(0.2);
  });

  it('a node can listen to a stem instead of the soundtrack', () => {
    const sr = 48000;
    const tone = new Float32Array(sr);
    for (let i = 0; i < sr; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 100 * i) / sr);
    const silent = { samples: new Float32Array(sr), sampleRate: sr };
    const e2: SignalEnv = { ...env, audio: silent, stems: new Map([[2, { samples: tone, sampleRate: sr }]]) };
    const p = params('sigBand', { lo: 60, hi: 150, release: 0 });
    const soundtrack = evalSignal(node('sigBand'), p, e2, { t: 0.5, beat: 1 }, () => null)[0];
    const stem = evalSignal(node('sigBand', { audioSource: 2 }), p, e2, { t: 0.5, beat: 1 }, () => null)[0];
    const missing = evalSignal(node('sigBand', { audioSource: 5 }), p, e2, { t: 0.5, beat: 1 }, () => null)[0];
    expect(soundtrack).toBe(0);
    expect(stem).toBeGreaterThan(0.5);
    expect(missing).toBe(0);
  });
});
