// VJ mode state and actions: what's on air, the queued scene, transitions, the beat clock, live audio,
// and the fullscreen output window (a second window running its own engine, fed over a BroadcastChannel).
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { tapTempo } from '../../engine/beat';
import type { TransitionType } from '../../engine/project';
import { canvas, engine, live as liveHook, transport } from '../runtime';
import { beginGesture, endGesture, useEditor } from '../store/store';
import { applyOverrides, beatNow, initialLiveState, nextBoundary, nowSec, programFrame, previewFrame, SILENT, VJ_CHANNEL, type LiveAudioFrame, type LiveState, type VJMessage } from './live';
import { LiveAudio, type Listen, type SourceKind } from './liveAudio';
import { DEFAULT_HITS } from '../../engine/hits';
import { midi } from '../live/midi';
import { clockAnchor } from '../live/midiClock';

/** Tempo ranges the detector may pick from (stops it locking onto double or half time). */
export const TEMPO_RANGES: Record<string, { label: string; min: number; max: number }> = {
  any: { label: 'any (80–175)', min: 80, max: 175 },
  slow: { label: 'slow (60–100)', min: 60, max: 100 },
  house: { label: 'house / techno (110–140)', min: 110, max: 140 },
  fast: { label: 'trance / hard (130–160)', min: 130, max: 160 },
  dnb: { label: 'DnB / jungle (155–185)', min: 155, max: 185 },
};

export type Quantize = 'off' | 'beat' | 'bar';

interface VJStore {
  mode: 'create' | 'vj';
  live: LiveState;
  quantize: Quantize;
  transition: TransitionType;
  transitionBeats: number;
  /** follow the detected tempo (off after tapping, until switched back on) */
  autoBpm: boolean;
  /** follow MIDI clock (tempo and beat; with Start / song position, bars too) */
  clockSync: boolean;
  /** a MIDI clock is coming in right now */
  clockLive: boolean;
  confidence: number;
  pendingTakeAt: number | null;
  audioKind: SourceKind;
  audioLabel: string;
  audioError: string;
  outputOpen: boolean;
  listen: Listen;
  threshold: number;
  tempoRange: string;
  /** detected tempo × this (½, 1, 2): pick the octave by ear */
  tempoScale: number;

  setMode(mode: 'create' | 'vj'): void;
  setPreview(sceneId: string): void;
  take(): void;
  cutTo(sceneId: string): void;
  cancelTake(): void;
  setFader(v: number): void;
  releaseFader(): void;
  setFaderType(t: TransitionType): void;
  toggleBlackout(): void;
  tap(): void;
  resync(): void;
  setBpm(bpm: number): void;
  setOffset(ms: number): void;
  setQuantize(q: Quantize): void;
  setTransition(t: TransitionType, beats?: number): void;
  setAutoBpm(on: boolean): void;
  setClockSync(on: boolean): void;
  setListen(l: Listen): void;
  setThreshold(v: number): void;
  setTempoRange(key: string): void;
  /** ×2 or ÷2 the tempo (auto keeps following at the new octave) */
  scaleTempo(f: number): void;
  /** move the beats earlier (-) / later (+) by ms */
  nudgePhase(ms: number): void;
  startInput(deviceId?: string): Promise<void>;
  startFile(file: File): Promise<void>;
  startProjectMusic(): void;
  stopAudio(): void;
  /** live tweaks: temporary slider values on top of the scene */
  setOverride(nodeId: string, name: string, value: number[]): void;
  clearOverrides(nodeId?: string, names?: string[]): void;
  /** write the live tweaks into the project (one undo step) and clear them */
  saveOverrides(): void;
  openOutput(): Promise<void>;
  closeOutput(): void;
}

export const liveAudio = new LiveAudio();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(VJ_CHANNEL) : null;
const post = (m: VJMessage) => channel?.postMessage(m);
let outputWin: Window | null = null;
const taps: number[] = [];

function patchLive(fn: (l: LiveState) => Partial<LiveState>): void {
  useVJ.setState((s: VJStore) => ({ live: { ...s.live, ...fn(s.live) } }));
}

export const useVJ: UseBoundStore<StoreApi<VJStore>> = create<VJStore>()((set, get) => ({
  mode: 'create',
  live: initialLiveState(),
  quantize: 'bar',
  transition: 'crossfade',
  transitionBeats: 4,
  autoBpm: true,
  clockSync: false,
  clockLive: false,
  confidence: 0,
  pendingTakeAt: null,
  audioKind: 'none',
  audioLabel: '',
  audioError: '',
  outputOpen: false,
  listen: 'kick',
  threshold: 0.35,
  tempoRange: 'any',
  tempoScale: 1,

  setMode: (mode) => {
    if (mode === get().mode) return;
    if (mode === 'vj') {
      transport.pause();
      const p = useEditor.getState().project;
      const first = p.scenes[0]?.id;
      const now = nowSec();
      set((s) => ({
        mode,
        live: {
          ...s.live,
          sessionStart: s.live.program ? s.live.sessionStart : now,
          overrides: s.live.overrides ?? {},
          bpm: s.live.program ? s.live.bpm : p.bpm,
          beatsPerBar: p.beatsPerBar,
          program: s.live.program ?? (first ? { sceneId: first, startedAt: now } : null),
          preview: s.live.preview ?? (p.scenes[1] ? { sceneId: p.scenes[1].id, startedAt: now } : first ? { sceneId: first, startedAt: now } : null),
        },
      }));
      const h = { ...DEFAULT_HITS, ...p.hits };
      liveAudio.listen = h.listen;
      liveAudio.threshold = h.threshold;
      set({ listen: h.listen, threshold: h.threshold });
      liveHook.tick = tick;
    } else {
      liveHook.tick = null;
      engine.paramOverrides.clear(); // Create mode shows the scene as saved
      set({ mode });
    }
  },

  setPreview: (sceneId) => {
    patchLive(() => ({ preview: { sceneId, startedAt: nowSec() } }));
    useEditor.getState().selectScene(sceneId);
  },

  take: () => {
    const { live, quantize } = get();
    if (!live.preview) return;
    const at = nextBoundary(live, nowSec(), quantize);
    if (at - nowSec() < 0.02) doTake(nowSec());
    else set({ pendingTakeAt: at });
  },
  cutTo: (sceneId) => {
    const now = nowSec();
    patchLive((l) => ({ from: null, transition: null, fader: 0, program: { sceneId, startedAt: now }, preview: l.program ?? l.preview }));
    set({ pendingTakeAt: null });
  },
  cancelTake: () => set({ pendingTakeAt: null }),

  setFader: (v) => patchLive(() => ({ fader: Math.max(0, Math.min(1, v)) })),
  releaseFader: () => {
    const l = get().live;
    if (l.fader >= 0.5 && l.preview) {
      // the preview is now on air (keeping its running time); the old program becomes the preview
      patchLive((x) => ({ program: x.preview, preview: x.program, fader: 0, from: null, transition: null }));
    } else patchLive(() => ({ fader: 0 }));
  },
  setFaderType: (t) => patchLive(() => ({ faderType: t })),
  toggleBlackout: () => patchLive((l) => ({ blackout: !l.blackout })),

  tap: () => {
    const now = nowSec();
    if (taps.length && now - taps[taps.length - 1] > 2) taps.length = 0;
    taps.push(now);
    if (taps.length > 12) taps.shift();
    const bpm = tapTempo(taps);
    // every tap also puts a beat exactly here
    patchLive((l) => {
      const b = bpm ?? l.bpm;
      const beatsSince = Math.round(((now - l.anchor) * b) / 60);
      return { bpm: b, anchor: now - (beatsSince * 60) / b, offsetMs: l.offsetMs };
    });
    if (bpm) set({ autoBpm: false });
  },
  resync: () => {
    // now is the first beat of a bar
    const now = nowSec();
    patchLive((l) => ({ anchor: now + l.offsetMs / 1000 }));
  },
  setBpm: (bpm) => {
    const now = nowSec();
    // keep the current beat position while changing tempo
    patchLive((l) => {
      const b = beatNow(l, now);
      const nb = Math.max(40, Math.min(300, bpm));
      return { bpm: nb, anchor: now - l.offsetMs / 1000 - (b * 60) / nb };
    });
  },
  setOffset: (ms) => patchLive(() => ({ offsetMs: ms })),
  setQuantize: (quantize) => set({ quantize }),
  setTransition: (transition, beats) => set((s) => ({ transition, transitionBeats: beats ?? s.transitionBeats })),
  setAutoBpm: (autoBpm) => set({ autoBpm }),
  setClockSync: (clockSync) => {
    if (clockSync) void midi.enable();
    set({ clockSync, ...(clockSync ? { autoBpm: false } : {}) });
  },
  setListen: (listen) => {
    liveAudio.listen = listen;
    liveAudio.tracker.reset();
    set({ listen });
  },
  setThreshold: (threshold) => {
    liveAudio.threshold = threshold;
    set({ threshold });
  },
  setTempoRange: (tempoRange) => {
    const r = TEMPO_RANGES[tempoRange] ?? TEMPO_RANGES.any;
    liveAudio.tracker.minBpm = r.min;
    liveAudio.tracker.maxBpm = r.max;
    pendingBpm = null;
    set({ tempoRange, tempoScale: 1 });
  },
  scaleTempo: (f) => {
    const s = get();
    const scale = Math.max(0.25, Math.min(4, s.tempoScale * f));
    set({ tempoScale: scale });
    s.setBpm(s.live.bpm * f);
  },
  nudgePhase: (ms) => patchLive((l) => ({ anchor: l.anchor + ms / 1000 })),

  startInput: async (deviceId) => {
    try {
      await liveAudio.startInput(deviceId);
      set({ audioKind: liveAudio.kind, audioLabel: liveAudio.label, audioError: '', autoBpm: true });
    } catch (e) {
      set({ audioKind: 'none', audioLabel: '', audioError: (e as Error).message || 'Could not open the audio input' });
    }
  },
  startFile: async (file) => {
    try {
      await liveAudio.startFile(file, file.name);
      set({ audioKind: liveAudio.kind, audioLabel: liveAudio.label, audioError: '', autoBpm: true });
    } catch (e) {
      set({ audioError: (e as Error).message });
    }
  },
  startProjectMusic: () => {
    const buf = transport.audioBuffer;
    if (!buf) return set({ audioError: 'The project has no music loaded' });
    liveAudio.startBuffer(buf, 'Project music');
    set({ audioKind: liveAudio.kind, audioLabel: liveAudio.label, audioError: '', autoBpm: true });
  },
  stopAudio: () => {
    liveAudio.stop();
    set({ audioKind: 'none', audioLabel: '' });
  },

  setOverride: (nodeId, name, value) => patchLive((l) => ({ overrides: { ...l.overrides, [nodeId]: { ...l.overrides[nodeId], [name]: value } } })),
  clearOverrides: (nodeId, names) =>
    patchLive((l) => {
      if (!nodeId) return { overrides: {} };
      const next = { ...l.overrides };
      if (!names) delete next[nodeId];
      else {
        const o = { ...next[nodeId] };
        for (const n of names) delete o[n];
        if (Object.keys(o).length) next[nodeId] = o;
        else delete next[nodeId];
      }
      return { overrides: next };
    }),
  saveOverrides: () => {
    const ov = get().live.overrides;
    const st = useEditor.getState();
    beginGesture();
    for (const [id, values] of Object.entries(ov)) st.setParams(id, values, 0);
    endGesture();
    patchLive(() => ({ overrides: {} }));
  },
  openOutput: async () => {
    if (outputWin && !outputWin.closed) {
      outputWin.focus();
      return;
    }
    let features = 'width=1280,height=720';
    // Chrome: put the window on another screen (asks for permission once)
    try {
      const w = window as unknown as { getScreenDetails?: () => Promise<{ screens: { availLeft: number; availTop: number; availWidth: number; availHeight: number; isPrimary: boolean }[]; currentScreen: { availLeft: number } }> };
      if (w.getScreenDetails) {
        const d = await w.getScreenDetails();
        const other = d.screens.find((s) => s.availLeft !== d.currentScreen.availLeft) ?? null;
        if (other) features = `left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
      }
    } catch {
      // permission refused or unsupported: a normal window the user drags to the projector
    }
    outputWin = window.open(`${location.pathname}?vjout=1`, 'demotool-vj-output', features);
    set({ outputOpen: !!outputWin });
  },
  closeOutput: () => {
    outputWin?.close();
    outputWin = null;
    set({ outputOpen: false });
  },
}));

function doTake(at: number) {
  const { transition, transitionBeats } = useVJ.getState();
  useVJ.setState({ pendingTakeAt: null });
  patchLive((l) => {
    if (!l.preview) return {};
    const dur = transition === 'cut' ? 0 : (transitionBeats * 60) / l.bpm;
    return {
      from: dur > 0 ? l.program : null,
      transition: dur > 0 ? { type: transition, startAt: at, duration: dur } : null,
      program: { sceneId: l.preview.sceneId, startedAt: at },
      preview: l.program ?? l.preview,
      fader: 0,
    };
  });
}

// ---------- per-frame (driven by the runtime's render loop while in VJ mode) ----------
let programMonitor: CanvasRenderingContext2D | null = null;
/** The 2D canvas that shows the program on the laptop (same pixel size as the engine canvas). */
export function setProgramMonitor(c: HTMLCanvasElement | null): void {
  programMonitor = c?.getContext('2d') ?? null;
}

export const meters = { level: 0, beat: 0, fade: 0, audio: SILENT as LiveAudioFrame, listeners: new Set<() => void>() };
let fade = 0;
let lastFrameAt = 0;
let lastEstimateAt = 0;
let lastUiAt = 0;
let pendingBpm: number | null = null;

function tick() {
  const now = nowSec();
  const dt = lastFrameAt ? Math.min(0.1, now - lastFrameAt) : 1 / 60;
  lastFrameAt = now;
  const st = useVJ.getState();
  const audio = liveAudio.frame(now);

  // quantised take lands on its beat / bar
  if (st.pendingTakeAt !== null && now >= st.pendingTakeAt) doTake(st.pendingTakeAt);
  const l = useVJ.getState().live;
  if (l.transition && now >= l.transition.startAt + l.transition.duration) patchLive(() => ({ from: null, transition: null }));

  // follow MIDI clock: it wins over the detected tempo while it is coming in
  const clockLive = st.clockSync && midi.clock.live(now);
  if (clockLive !== st.clockLive) useVJ.setState({ clockLive });
  if (clockLive) {
    const lock = midi.clock.lock();
    if (lock) {
      const cur = useVJ.getState().live;
      useVJ.setState({ live: { ...cur, bpm: lock.bpm, anchor: clockAnchor(lock, midi.clock.positioned, cur.anchor) } });
    }
  }

  // follow the detected tempo: small drifts are eased in, a new tempo must show up twice in a row
  if (!clockLive && now - lastEstimateAt > 0.5 && liveAudio.kind !== 'none') {
    lastEstimateAt = now;
    const est = liveAudio.tracker.estimate();
    useVJ.setState({ confidence: est?.confidence ?? 0 });
    if (est && st.autoBpm && est.confidence > 0.25) {
      const cur = useVJ.getState().live;
      const target = est.bpm * st.tempoScale;
      let bpm = cur.bpm;
      if (Math.abs(target - bpm) / bpm > 0.04) {
        if (pendingBpm !== null && Math.abs(pendingBpm - target) / target < 0.03) (bpm = target), (pendingBpm = null);
        else pendingBpm = target;
      } else bpm += (target - bpm) * 0.3;
      // nudge the phase towards the detected beat (keeps the bar count; Resync sets the downbeat)
      const b = ((est.beatTime - cur.anchor - cur.offsetMs / 1000) * bpm) / 60;
      const err = b - Math.round(b);
      const anchor = cur.anchor + ((err * 60) / bpm) * 0.35;
      useVJ.setState({ live: { ...cur, bpm, anchor } });
    }
  }

  const live = useVJ.getState().live;
  fade += ((live.blackout ? 1 : 0) - fade) * Math.min(1, dt * 8);
  if (Math.abs(fade - (live.blackout ? 1 : 0)) < 0.002) fade = live.blackout ? 1 : 0;
  post({ type: 'audio', audio, fade });

  const project = useEditor.getState().project;
  applyOverrides(engine, live.overrides);
  // program monitor: render the program, copy it to the 2D monitor; then the preview stays on the canvas
  if (programMonitor) {
    engine.renderLive(programFrame(project, live, now, audio, fade));
    const c = programMonitor.canvas;
    if (c.width !== canvas.width || c.height !== canvas.height) (c.width = canvas.width), (c.height = canvas.height);
    programMonitor.drawImage(canvas, 0, 0);
  }
  engine.renderLive(previewFrame(project, live, now, audio));

  meters.level = liveAudio.level;
  meters.beat = beatNow(live, now);
  meters.fade = fade;
  meters.audio = audio;
  if (now - lastUiAt > 1 / 30) {
    lastUiAt = now;
    meters.listeners.forEach((fn) => fn());
  }
  if (outputWin && outputWin.closed) {
    outputWin = null;
    useVJ.setState({ outputOpen: false });
  }
}

// keep the output window in sync: state on change, project on change (throttled), everything on hello
let projectTimer: ReturnType<typeof setTimeout> | null = null;
useVJ.subscribe((s, prev) => {
  if (s.live !== prev.live) post({ type: 'state', state: s.live });
});
useEditor.subscribe((s, prev) => {
  if (s.project === prev.project || useVJ.getState().mode !== 'vj') return;
  if (projectTimer) clearTimeout(projectTimer);
  projectTimer = setTimeout(() => post({ type: 'project', project: useEditor.getState().project }), 120);
});
if (channel) {
  channel.onmessage = (e: MessageEvent<VJMessage>) => {
    if (e.data.type === 'hello') {
      post({ type: 'project', project: useEditor.getState().project });
      post({ type: 'state', state: useVJ.getState().live });
      useVJ.setState({ outputOpen: true });
    } else if (e.data.type === 'bye') useVJ.setState({ outputOpen: false });
  };
}
