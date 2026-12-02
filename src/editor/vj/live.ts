// VJ mode: the live state shared by the editor window and the fullscreen output window, and the pure
// functions that turn it into an engine frame. Both windows compute the frame from the same state and the
// same wall clock (epoch time), so they agree without streaming every frame's scene times.
import type { LiveFrame, LiveScene } from '../../engine/engine';
import type { Project, TransitionType } from '../../engine/project';

/** Seconds on a clock shared by every window of this origin. */
export const nowSec = (): number => (performance.timeOrigin + performance.now()) / 1000;

export interface OnAir {
  sceneId: string;
  /** clock time (nowSec) the scene's time started from */
  startedAt: number;
}

export interface LiveState {
  program: OnAir | null;
  preview: OnAir | null;
  /** during an automatic transition: the scene being left, and when / how long */
  from: OnAir | null;
  transition: { type: TransitionType; startAt: number; duration: number } | null;
  /** manual crossfader: 0 = program, 1 = preview */
  fader: number;
  faderType: TransitionType;
  blackout: boolean;
  /** beat clock: beat = (now - anchor) * bpm / 60 */
  bpm: number;
  anchor: number;
  beatsPerBar: number;
  /** shift the beat clock (ms): positive = visuals hit later */
  offsetMs: number;
  /** clock time VJ mode started (uTime runs from here) */
  sessionStart: number;
  /** live slider tweaks per node (never written to the project unless saved) */
  overrides: Record<string, Record<string, number[]>>;
}

/** Make an engine use exactly these live overrides. */
export function applyOverrides(engine: { paramOverrides: Map<string, Record<string, number[]>> }, overrides: LiveState['overrides'] | undefined): void {
  engine.paramOverrides.clear();
  for (const [id, o] of Object.entries(overrides ?? {})) engine.paramOverrides.set(id, o);
}

export interface LiveAudioFrame {
  fft: [number, number, number, number];
  /** Shadertoy audio texture bytes (512 spectrum + 512 waveform), or null for silence */
  tex: Uint8Array | null;
  /** clock time of the last live hit (-Infinity = none) */
  lastHit?: number;
}

export const SILENT: LiveAudioFrame = { fft: [0, 0, 0, 0], tex: null, lastHit: -Infinity };
const ageAt = (audio: LiveAudioFrame, now: number) => (audio.lastHit !== undefined && Number.isFinite(audio.lastHit) ? Math.max(0, now - audio.lastHit) : Infinity);

export function initialLiveState(bpm = 120, beatsPerBar = 4): LiveState {
  const now = nowSec();
  return { program: null, preview: null, from: null, transition: null, fader: 0, faderType: 'crossfade', blackout: false, bpm, anchor: now, beatsPerBar, offsetMs: 0, sessionStart: now, overrides: {} };
}

export function beatNow(s: Pick<LiveState, 'bpm' | 'anchor' | 'offsetMs'>, now: number): number {
  return ((now - s.offsetMs / 1000 - s.anchor) * s.bpm) / 60;
}

/** Clock time of the next beat (quantize 'beat') or bar ('bar') boundary after now. */
export function nextBoundary(s: LiveState, now: number, quantize: 'off' | 'beat' | 'bar'): number {
  if (quantize === 'off') return now;
  const b = beatNow(s, now);
  const step = quantize === 'bar' ? s.beatsPerBar : 1;
  const target = Math.ceil(b / step - 1e-6) * step;
  return s.anchor + s.offsetMs / 1000 + (target * 60) / s.bpm;
}

const WRAP_SECONDS = 1800; // keep GPU float time small: wrap every ~30 min, on a bar

/** A scene's time since it went on air (wrapped on a bar), and its keyframe time (keys loop on bars). */
export function sceneTimes(project: Project, sceneId: string, startedAt: number, now: number, bpm: number, beatsPerBar: number): LiveScene {
  const bar = (60 / bpm) * beatsPerBar;
  const wrap = Math.max(1, Math.ceil(WRAP_SECONDS / bar)) * bar;
  const local = Math.max(0, now - startedAt) % wrap;
  // keyframed scenes loop their keys every whole number of bars covering the last key
  let lastKey = 0;
  const prefix = `${sceneId}/`;
  for (const [path, curve] of Object.entries(project.automation)) {
    if (!path.startsWith(prefix)) continue;
    for (const k of curve.keys) lastKey = Math.max(lastKey, k.t);
  }
  const keyT = lastKey > 0 ? local % (Math.max(1, Math.ceil(lastKey / bar - 1e-6)) * bar) : local;
  return { sceneId, local, keyT };
}

const sceneExists = (p: Project, id: string | undefined) => !!id && p.scenes.some((s) => s.id === id);

/** What goes to the projector: program, or a transition / manual fade between two scenes. */
export function programFrame(project: Project, s: LiveState, now: number, audio: LiveAudioFrame, fade: number): LiveFrame {
  const times = (o: OnAir) => sceneTimes(project, o.sceneId, o.startedAt, now, s.bpm, s.beatsPerBar);
  const base = { t: (now - s.sessionStart) % 3600, beat: beatNow(s, now), fft: audio.fft, audioTex: audio.tex, hitAge: ageAt(audio, now), fade, fadeColor: [0, 0, 0] as [number, number, number] };
  const prog = s.program && sceneExists(project, s.program.sceneId) ? s.program : null;
  // automatic transition in progress
  if (s.transition && s.from && sceneExists(project, s.from.sceneId) && prog) {
    const m = s.transition.duration > 0 ? (now - s.transition.startAt) / s.transition.duration : 1;
    if (m < 1) return { ...base, a: times(s.from), b: times(prog), mix: Math.max(0, m), type: s.transition.type };
  }
  // manual crossfader towards preview
  if (s.fader > 0 && s.preview && sceneExists(project, s.preview.sceneId)) {
    return { ...base, a: prog ? times(prog) : null, b: times(s.preview), mix: s.fader, type: s.faderType };
  }
  return { ...base, a: null, b: prog ? times(prog) : null, mix: 1, type: 'cut' };
}

/** The preview monitor: the queued scene on its own. */
export function previewFrame(project: Project, s: LiveState, now: number, audio: LiveAudioFrame): LiveFrame {
  const p = s.preview && sceneExists(project, s.preview.sceneId) ? s.preview : null;
  return {
    t: (now - s.sessionStart) % 3600,
    beat: beatNow(s, now),
    fft: audio.fft,
    audioTex: audio.tex,
    hitAge: ageAt(audio, now),
    a: null,
    b: p ? sceneTimes(project, p.sceneId, p.startedAt, now, s.bpm, s.beatsPerBar) : null,
    mix: 1,
    type: 'cut',
    fade: 0,
    fadeColor: [0, 0, 0],
  };
}

// ---------- messages between the editor and the output window ----------
export const VJ_CHANNEL = 'demotool-vj';
export type VJMessage =
  | { type: 'hello' }
  | { type: 'bye' }
  | { type: 'project'; project: Project }
  | { type: 'state'; state: LiveState }
  | { type: 'audio'; audio: LiveAudioFrame; fade: number };
