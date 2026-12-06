import { describe, expect, it } from 'vitest';
import type { Clip } from '../engine/project';
import { clipsInBox, moveGroup, trimEnd, trimStart } from './timelineEdit';

const clip = (id: string, start: number, duration: number, track = 0, offset?: number): Clip => ({ id, sceneId: 's', start, duration, track, ...(offset !== undefined ? { offset } : {}) });

// a: 0-10 on track 0, b: 10-20 on track 0, c: 12-16 on track 1, d: 5-15 on track 1 (spans a's end)
const clips = () => [clip('a', 0, 10), clip('b', 10, 10), clip('c', 12, 4, 1), clip('d', 5, 10, 1)];

describe('moveGroup', () => {
  it('moves the selection by the grabbed clip offset, in time and tracks', () => {
    expect(moveGroup(clips(), ['b', 'c'], 'b', 14, 1)).toEqual({ b: { start: 14, track: 1 }, c: { start: 16, track: 2 } });
  });

  it('stops the whole group at time 0 and the top track', () => {
    expect(moveGroup(clips(), ['b', 'd'], 'b', 0, 0)).toEqual({ b: { start: 5, track: 0 }, d: { start: 0, track: 1 } });
    expect(moveGroup(clips(), ['b', 'c'], 'c', 12, 0)).toEqual({ b: { start: 10, track: 0 }, c: { start: 12, track: 1 } });
  });
});

describe('trimEnd', () => {
  it('only resizes without ripple', () => {
    expect(trimEnd(clips(), 'a', 12, false)).toEqual({ a: { duration: 12 } });
  });

  it('with ripple moves the clips after it on all tracks, including one overlapping its end (a crossfade)', () => {
    expect(trimEnd(clips(), 'a', 12, true)).toEqual({ a: { duration: 12 }, b: { start: 12 }, c: { start: 14 }, d: { start: 7 } });
    expect(trimEnd(clips(), 'a', 8, true)).toEqual({ a: { duration: 8 }, b: { start: 8 }, c: { start: 10 }, d: { start: 3 } });
  });

  it('with ripple leaves clips inside the trimmed one (an overlay) and clips that began before it', () => {
    const cs = [...clips(), clip('title', 2, 6, 2), clip('bg', 0, 30, 3)];
    const moved = Object.keys(trimEnd(cs, 'b', 22, true)).sort();
    // b 10-20: c (12-16) sits inside it, a and d began before it, bg starts with a at 0
    expect(moved).toEqual(['b']);
    expect(Object.keys(trimEnd(cs, 'a', 12, true)).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps a minimum length', () => {
    expect(trimEnd(clips(), 'a', -5, true).a).toEqual({ duration: 0.05 });
  });
});

describe('trimStart', () => {
  it('moves the in-point and keeps content in place without ripple', () => {
    expect(trimStart(clips(), 'b', 12, false)).toEqual({ b: { start: 12, duration: 8, offset: 2 } });
  });

  it('with ripple keeps the clip start and pulls the clips after it in', () => {
    expect(trimStart(clips(), 'a', 2, true)).toEqual({ a: { duration: 8, offset: 2 }, b: { start: 8 }, c: { start: 10 }, d: { start: 3 } });
  });

  it('with ripple, extending the in-point pushes later clips out', () => {
    expect(trimStart([clip('x', 4, 4, 0, 4), clip('y', 8, 2)], 'x', 1, true)).toEqual({ x: { duration: 7, offset: 1 }, y: { start: 11 } });
  });
});

describe('clipsInBox', () => {
  it('selects clips overlapping the box, whichever way it was dragged', () => {
    expect(clipsInBox(clips(), 14, 9, 1, 0).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(clipsInBox(clips(), 16.5, 18, 0, 1)).toEqual(['b']);
  });
});
