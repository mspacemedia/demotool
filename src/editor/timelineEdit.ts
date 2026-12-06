// Pure timeline edits on a snapshot of the clips taken when a drag starts: moving a group of selected clips,
// and ripple trims, where every clip after the trimmed one (on every track) moves with its end.
import type { Clip } from '../engine/project';

export type ClipPatch = Partial<Omit<Clip, 'id'>>;
export type ClipPatches = Record<string, ClipPatch>;

/** Shortest a clip can be trimmed to (seconds). */
export const MIN_CLIP = 0.05;
const EPS = 1e-6;

/**
 * Move `ids` together so the grabbed clip lands at `start` / `track`; the others keep their distance in time
 * and tracks. The group stops at time 0 and at the top track.
 */
export function moveGroup(clips: Clip[], ids: string[], grabbedId: string, start: number, track: number): ClipPatches {
  const group = clips.filter((c) => ids.includes(c.id));
  const grabbed = group.find((c) => c.id === grabbedId);
  if (!grabbed) return {};
  const dt = Math.max(start - grabbed.start, -Math.min(...group.map((c) => c.start)));
  const dTrack = Math.max(track - grabbed.track, -Math.min(...group.map((c) => c.track)));
  const out: ClipPatches = {};
  for (const c of group) out[c.id] = { start: c.start + dt, track: c.track + dTrack };
  return out;
}

/**
 * The clips a ripple edit of `edited` moves: those that start after it does and run past its (old) end, on any
 * track. That is everything after it, plus clips that overlap its end (a crossfade on another track); clips
 * inside it (an overlay title) and clips that began before it stay.
 */
function after(clips: Clip[], edited: Clip): Clip[] {
  const end = edited.start + edited.duration;
  return clips.filter((c) => c.id !== edited.id && c.start > edited.start + EPS && c.start + c.duration > end + EPS);
}

/**
 * Trim a clip's end to `end`. With ripple, the clips after it (see `after`) move by the
 * same amount, so the gaps after it stay the same.
 */
export function trimEnd(clips: Clip[], id: string, end: number, ripple: boolean): ClipPatches {
  const c = clips.find((x) => x.id === id);
  if (!c) return {};
  const oldEnd = c.start + c.duration;
  const newEnd = Math.max(c.start + MIN_CLIP, end);
  const out: ClipPatches = { [id]: { duration: newEnd - c.start } };
  if (ripple) for (const o of after(clips, c)) out[o.id] = { start: o.start + (newEnd - oldEnd) };
  return out;
}

/**
 * Trim a clip's in-point to `start`; its content stays put in song time (the offset follows). With ripple the
 * clip keeps its start instead, its content slides under it, and everything after moves by the length
 * taken off (or added).
 */
export function trimStart(clips: Clip[], id: string, start: number, ripple: boolean): ClipPatches {
  const c = clips.find((x) => x.id === id);
  if (!c) return {};
  const end = c.start + c.duration;
  const s = Math.min(end - MIN_CLIP, Math.max(0, start));
  const d = s - c.start; // > 0: shorter
  const offset = (c.offset ?? 0) + d;
  if (!ripple) return { [id]: { start: s, duration: end - s, offset } };
  const out: ClipPatches = { [id]: { duration: c.duration - d, offset } };
  for (const o of after(clips, c)) out[o.id] = { start: o.start - d };
  return out;
}

/** Clips overlapping the time range [t0, t1] and the track range [tr0, tr1] (a box selection). */
export function clipsInBox(clips: Clip[], t0: number, t1: number, tr0: number, tr1: number): string[] {
  const [a, b] = t0 <= t1 ? [t0, t1] : [t1, t0];
  const [lo, hi] = tr0 <= tr1 ? [tr0, tr1] : [tr1, tr0];
  return clips.filter((c) => c.track >= lo && c.track <= hi && c.start < b && c.start + c.duration > a).map((c) => c.id);
}
