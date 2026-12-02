import { describe, expect, it } from 'vitest';
import { modSignal } from './modulation';
import { isTrackerFile, renderModule, TrackerSync } from './tracker';

/**
 * A tiny 4-channel ProTracker module, built byte by byte: one looping square-wave sample, one pattern
 * (64 rows) played once, a note every `every` rows. Default speed 6 / tempo 125 = 125 BPM at 4 rows a beat.
 * Channel 2 plays sample 2 ("snare") every 16 rows, from row 8.
 */
export function makeTestMod(title = 'test tune', every = 4, speed = 6): Uint8Array {
  const sampleWords = 16;
  const out = new Uint8Array(1084 + 64 * 4 * 4 + sampleWords * 4);
  const text = (s: string, at: number, len: number) => {
    for (let i = 0; i < Math.min(len, s.length); i++) out[at + i] = s.charCodeAt(i);
  };
  const be16 = (v: number, at: number) => ((out[at] = v >> 8), (out[at + 1] = v & 255));
  text(title, 0, 20);
  // sample 1: name, length (words), finetune, volume, loop start, loop length
  text('square', 20, 22);
  be16(sampleWords, 42);
  out[45] = 64;
  be16(0, 46);
  be16(sampleWords, 48);
  text('snare', 50, 22);
  be16(sampleWords, 72);
  out[75] = 64;
  be16(sampleWords, 78);
  out[950] = 1; // song length: one order
  out[951] = 127;
  out[952] = 0; // order 0 = pattern 0
  text('M.K.', 1080, 4);
  const period = 428; // C-2
  for (let row = 0; row < 64; row++) {
    const at = 1084 + row * 16;
    if (row === 0 && speed !== 6) (out[at + 2] = 0x0f), (out[at + 3] = speed); // Fxx: set speed
    if (row % 16 === 8) (out[at + 4] = period >> 8), (out[at + 5] = period & 255), (out[at + 6] = 2 << 4);
    if (row % every) continue;
    out[at] = (1 & 0xf0) | (period >> 8);
    out[at + 1] = period & 255;
    out[at + 2] = ((1 & 0x0f) << 4) | (row === 0 && speed !== 6 ? 0x0f : 0);
  }
  const data = 1084 + 64 * 16;
  for (let i = 0; i < sampleWords * 4; i++) out[data + i] = i % (sampleWords * 2) < sampleWords ? 0x50 : 0xb0;
  return out;
}

const lib = () => import('chiptune3/libopenmpt.worklet.js').then((m) => m.default());

describe('tracker modules', () => {
  it('recognises module file names', () => {
    expect(isTrackerFile('tune.xm')).toBe(true);
    expect(isTrackerFile('Tune.IT')).toBe(true);
    expect(isTrackerFile('mod.spacedebris')).toBe(true);
    expect(isTrackerFile('song.mp3')).toBe(false);
    expect(isTrackerFile('mod')).toBe(false);
  });

  it('renders a module to PCM with its tempo and title', async () => {
    const m = renderModule(await lib(), makeTestMod(), 48000);
    // 64 rows × 6 ticks × 2.5/125 s = 7.68 s
    // (plus libopenmpt's short release tail after the last row)
    expect(m.left.length / 48000 - 7.68).toBeGreaterThanOrEqual(0);
    expect(m.left.length / 48000 - 7.68).toBeLessThan(0.2);
    expect(m.bpm).toBeCloseTo(125, 0);
    expect(m.title).toBe('test tune');
    expect(m.format.length).toBeGreaterThan(0);
    let peak = 0;
    for (const v of m.left) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.05);
  }, 30000);

  it('follows the module speed', async () => {
    // speed 3 plays the rows twice as fast
    const m = renderModule(await lib(), makeTestMod('fast', 4, 3), 44100);
    expect(m.left.length / 44100 - 3.84).toBeGreaterThanOrEqual(0);
    expect(m.left.length / 44100 - 3.84).toBeLessThan(0.2);
    expect(m.bpm).toBeCloseTo(250, 0);
  }, 30000);

  it('rejects files that are not modules', async () => {
    const mpt = await lib();
    expect(() => renderModule(mpt, new TextEncoder().encode('definitely not music'), 48000)).toThrow(/libopenmpt/);
  }, 30000);

  it('records the notes and pattern starts it played', async () => {
    const { tracker } = renderModule(await lib(), makeTestMod(), 48000);
    expect(tracker.channels).toBe(4);
    expect(tracker.instruments.slice(0, 2)).toEqual(['square', 'snare']);
    const ch1 = tracker.notes.filter((e) => e.ch === 1);
    const ch2 = tracker.notes.filter((e) => e.ch === 2);
    expect(ch1.length).toBe(16);
    expect(ch2.length).toBe(4);
    expect(ch2.every((e) => e.inst === 2)).toBe(true);
    // a row lasts 6 ticks × 20 ms = 0.12 s; times are caught to within one 128-frame read
    ch1.forEach((e, i) => expect(Math.abs(e.t - i * 4 * 0.12)).toBeLessThan(0.004));
    expect(Math.abs(ch2[0].t - 8 * 0.12)).toBeLessThan(0.004);
    expect(tracker.patterns).toEqual([0]);
  }, 30000);

  it('maps module events onto the song through the clips, with filters', async () => {
    const { tracker } = renderModule(await lib(), makeTestMod(), 48000);
    // the module starts at 10 s, with its first 1.9 s trimmed off
    const sync = new TrackerSync([{ assetId: 'm', start: 10, offset: 1.9, duration: 4 }], (id) => (id === 'm' ? tracker : undefined));
    const snare = sync.times({ kind: 'note', instrument: 2 });
    // snares at 0.96, 2.88, 4.8, 6.72 s of the module: 2.88 and 4.8 fall inside the clip
    expect(snare.map((t) => +t.toFixed(2))).toEqual([10.98, 12.9]);
    expect(sync.times({ kind: 'note', channel: 2 })).toEqual(snare);
    // ch1 every 0.48 s in [1.9, 5.9): 1.92 … 5.76 = 9 rows (the snares share rows 2.88 and 4.8)
    expect(sync.times({ kind: 'note' }).length).toBe(9);
    expect(sync.age({ kind: 'note', instrument: 2 }, 11.48)).toBeCloseTo(0.5, 2);
    expect(sync.age({ kind: 'note', instrument: 2 }, 10.5)).toBe(Infinity);
    expect(sync.instrumentsUsed.map(([i]) => i)).toEqual([1, 2]);
    // a tracker modulator pulses on the snare only
    const m = { source: 'note' as const, amount: 1, instrument: 2, sharpness: 4 };
    expect(modSignal(m, { fft: [0, 0, 0, 0], beat: 0, beatsPerBar: 4, trackerAge: (f) => sync.age(f, 10.98) })).toBeCloseTo(1, 3);
    expect(modSignal(m, { fft: [0, 0, 0, 0], beat: 0, beatsPerBar: 4, trackerAge: (f) => sync.age(f, 12.0) })).toBeLessThan(0.01);
    expect(modSignal(m, { fft: [0, 0, 0, 0], beat: 0, beatsPerBar: 4 })).toBe(0);
  }, 30000);
});
