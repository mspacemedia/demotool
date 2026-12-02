// Layered audio: audio clips on audio tracks, mixed (with gain, fades and in-points) into ONE buffer.
// Everything else (playback, beat detection, uFFT / audio textures, video export, the HTML player) uses that mix,
// so they all hear exactly the same thing. Clips marked "analysis only" are left out of it: each track's
// analysis-only clips become a stem that signal nodes can listen to (renderStems).

import { analysisFrom, type AnalysisSource } from './audio';

export interface AudioClip {
  id: string;
  assetId: string;
  /** song time where the clip starts */
  start: number;
  /** seconds into the audio file at the clip start (in-point) */
  offset: number;
  duration: number;
  track: number;
  /** linear gain (1 = unchanged) */
  gain: number;
  /** seconds; overlapping a fade-out with the next clip's fade-in crossfades between them */
  fadeIn: number;
  fadeOut: number;
  /** muted: only analysed (a stem for signal nodes), not heard or exported */
  analysisOnly?: boolean;
}

/** The clips that are heard (analysis-only stems left out). */
export const playbackClips = (clips: AudioClip[]) => clips.filter((c) => !c.analysisOnly);

/** Tracks that hold analysis-only clips (stems), in order. */
export const stemTracks = (clips: AudioClip[]) => [...new Set(clips.filter((c) => c.analysisOnly).map((c) => c.track))].sort((a, b) => a - b);

/** End of the last audio clip (0 if none). */
export function audioEnd(clips: AudioClip[]): number {
  return clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
}

/**
 * Mix the audio clips into one stereo buffer of `length` seconds.
 * Fades use equal-power curves, so a fade-out overlapping a fade-in keeps the loudness steady.
 */
export async function renderAudioTimeline(clips: AudioClip[], buffers: Map<string, AudioBuffer>, length: number, sampleRate: number): Promise<AudioBuffer> {
  const frames = Math.max(1, Math.ceil(length * sampleRate));
  const ctx = new OfflineAudioContext(2, frames, sampleRate);
  const curveIn = new Float32Array(64).map((_, i) => Math.sin((i / 63) * Math.PI * 0.5));
  const curveOut = new Float32Array(64).map((_, i) => Math.cos((i / 63) * Math.PI * 0.5));
  for (const c of clips) {
    const buf = buffers.get(c.assetId);
    if (!buf || c.duration <= 0 || c.start >= length) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    const gain = Math.max(0, c.gain);
    const end = c.start + c.duration;
    const fi = Math.min(Math.max(0, c.fadeIn), c.duration);
    const fo = Math.min(Math.max(0, c.fadeOut), c.duration - fi);
    g.gain.setValueAtTime(fi > 0 ? 0 : gain, 0);
    if (fi > 0) g.gain.setValueCurveAtTime(curveIn.map((v) => v * gain), c.start, fi);
    if (fo > 0) g.gain.setValueCurveAtTime(curveOut.map((v) => v * gain), end - fo, fo);
    src.connect(g).connect(ctx.destination);
    // start() with an offset past the file end just plays silence; negative starts are clipped by the offline ctx
    const when = Math.max(0, c.start);
    const skip = c.offset + (when - c.start);
    src.start(when, Math.max(0, skip), Math.max(0, end - when));
  }
  return ctx.startRendering();
}

/** Each track's analysis-only clips mixed into a stem and analysed (for signal nodes that listen to a stem). */
export async function renderStems(clips: AudioClip[], buffers: Map<string, AudioBuffer>, length: number, sampleRate: number): Promise<Map<number, AnalysisSource>> {
  const out = new Map<number, AnalysisSource>();
  for (const track of stemTracks(clips)) {
    const mix = await renderAudioTimeline(
      clips.filter((c) => c.analysisOnly && c.track === track),
      buffers,
      length,
      sampleRate,
    );
    const src = analysisFrom(mix);
    // stems are only analysed for levels: drop the stereo channels to save memory
    out.set(track, { samples: src.samples, sampleRate: src.sampleRate });
  }
  return out;
}
