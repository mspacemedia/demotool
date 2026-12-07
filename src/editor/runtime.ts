// Long-lived, non-React runtime objects for the editor: engine, transport, audio, render loop.
import { analysisFrom, downmix, waveformPeaks, type AnalysisSource } from '../engine/audio';
import type { BeatAnalysis } from '../engine/beat';
import { Engine } from '../engine/engine';
import { setRapierLoader } from '../engine/physics/rapier';
import { setRapier2DLoader } from '../engine/physics/rapier2d';
import { decodeMusic, moduleInfo, setOpenmptLoader, TrackerSync } from '../engine/tracker';
import { resolveParams } from '../engine/params';
import { modelMotions } from '../engine/modelMotion';
import { MASTER_SCOPE, type AssetRef } from '../engine/project';
import { beatAt, snapToBeat, timeOfBeat, Transport } from '../engine/transport';
import { audioEnd, playbackClips, renderAudioTimeline, renderStems } from '../engine/audioMix';
import { DEFAULT_HITS, hitStrength, hitTimes } from '../engine/hits';
import { getAsset, putAsset } from './io/assets';
import { AssetLoader } from './io/assetLoader';
import { initPersistence } from './io/persist';
import { useEditor } from './store/store';
import { useView } from './store/view';

// the physics engine (~4 MB of WebAssembly) is only fetched when a scene uses physics
setRapierLoader(() => import('@dimforge/rapier3d-compat'));
// its 2D build (~1.5 MB) on the first Physics 2D node
setRapier2DLoader(() => import('@dimforge/rapier2d-compat'));
// the tracker player (~1.5 MB) likewise, on the first .mod / .xm / .s3m / .it
setOpenmptLoader(() => import('chiptune3/libopenmpt.worklet.js').then((m) => m.default()));

export const canvas = document.createElement('canvas');
canvas.className = 'viewport-canvas';
export const engine = new Engine(canvas);
export const transport = new Transport();

export let analysis: AnalysisSource | null = null;
export let peaks: Float32Array | null = null;

// time subscriptions (kept outside React state so the render loop never triggers re-renders)
type Listener = (t: number) => void;
const listeners = new Set<Listener>();
const outputListeners = new Set<Listener>();

/** Read the completed frame before viewport helpers draw over it. */
export function onOutputFrame(fn: Listener): () => void {
  outputListeners.add(fn);
  return () => { outputListeners.delete(fn); };
}

export function onTime(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

engine.onCompile = (nodeId, res) => {
  // defer: onCompile can fire during a store-driven setProject
  queueMicrotask(() => useEditor.getState().setCompileErrors(nodeId, res.errors));
};

export const assetLoader = new AssetLoader(engine);
assetLoader.onModelLoaded = () => reconcileClipNames();
assetLoader.onError = (a, err) => setAudioStatus(false, `${a.name}: ${err.message}`);

/** Keep the animation picker and progress parameters in sync with each linked model asset. */
function reconcileClipNames() {
  const st = useEditor.getState();
  for (const scene of st.project.scenes) {
    for (const n of scene.graph.nodes) {
      if (n.type !== 'model') continue;
      const info = assetLoader.modelInfo.get(String(n.data.assetId ?? ''));
      if (!info) continue;
      const needsParams = modelMotions(info.clipNames).some(({ drive, progress }) => !n.params[drive] || !n.params[progress]);
      if (needsParams || JSON.stringify(n.data.clipNames ?? []) !== JSON.stringify(info.clipNames)) {
        st.setNodeData(n.id, { clipNames: info.clipNames }, { silent: true });
      }
    }
  }
}

/** when the project last changed (scenes are warmed once edits settle) */
let projectChangedAt = 0;

function syncProject() {
  const { project } = useEditor.getState();
  projectChangedAt = performance.now();
  engine.setProject(project);
  assetLoader.sync(project.assets);
  queueMicrotask(reconcileClipNames);
  transport.duration = project.duration;
  scheduleMix();
}
useEditor.subscribe((s, prev) => {
  if (s.project !== prev.project) syncProject();
  // selecting a scene shows it: if the playhead isn't on one of its clips, jump to its first clip
  if (s.selectedSceneId !== prev.selectedSceneId && s.selectedSceneId) {
    const t = transport.time();
    const clips = s.project.timeline.clips.filter((c) => c.sceneId === s.selectedSceneId).sort((a, b) => a.start - b.start);
    if (clips.length && !clips.some((clip) => t >= clip.start && t < clip.start + clip.duration)) {
      const clip = clips.find((item) => item.id === s.selectedClipId) ?? clips[0];
      transport.seek(clip.start + Math.min(0.5, clip.duration / 2));
    }
  }
});

// ---------- audio ----------
export const audioStatus = { busy: false, message: '', listeners: new Set<() => void>() };
function setAudioStatus(busy: boolean, message: string) {
  audioStatus.busy = busy;
  audioStatus.message = message;
  audioStatus.listeners.forEach((fn) => fn());
}

/** Decoded audio per asset, and per-asset peaks for drawing audio clips. */
export const audioBuffers = new Map<string, AudioBuffer>();
/** note / pattern events of the module clips in song time (null = no module in the music) */
export const trackerState = { sync: null as TrackerSync | null };
export const assetPeaks = new Map<string, Float32Array>();
const decoding = new Map<string, Promise<AudioBuffer | null>>();

function decodeAsset(id: string): Promise<AudioBuffer | null> {
  let pr = decoding.get(id);
  if (!pr) {
    pr = (async () => {
      const blob = await getAsset(id);
      if (!blob) return null;
      try {
        const name = useEditor.getState().project.assets.find((a) => a.id === id)?.name ?? '';
        const buf = await decodeMusic(transport.ctx, name, await blob.arrayBuffer());
        audioBuffers.set(id, buf);
        assetPeaks.set(id, waveformPeaks(downmix(buf), 4000));
        return buf;
      } catch (err) {
        console.error(err);
        setAudioStatus(false, `Could not decode audio: ${(err as Error).message}`);
        return null;
      }
    })();
    decoding.set(id, pr);
  }
  return pr;
}

let mixKey = '';
let mixTimer = 0;
let mixGen = 0;

/** Re-mix the audio clips when they change (debounced so dragging clips stays smooth). */
function scheduleMix(): void {
  const p = useEditor.getState().project;
  const key = JSON.stringify([p.audioClips, Math.round(p.duration * 1000)]);
  if (key === mixKey) return;
  mixKey = key;
  window.clearTimeout(mixTimer);
  mixTimer = window.setTimeout(() => void rebuildMix(), 150);
}

/** Mix all audio clips into the soundtrack used by playback, analysis (uFFT, audio textures) and export. */
export async function rebuildMix(): Promise<void> {
  window.clearTimeout(mixTimer);
  const gen = ++mixGen;
  const p = useEditor.getState().project;
  mixKey = JSON.stringify([p.audioClips, Math.round(p.duration * 1000)]);
  if (!p.audioClips.length) {
    trackerState.sync = null;
    engine.setTracker(null);
    analysis = null;
    peaks = null;
    engine.setAudio(null);
    engine.setStems(new Map());
    transport.setBuffer(null);
    transport.duration = p.duration;
    scheduleHits();
    return;
  }
  setAudioStatus(true, 'Mixing audio…');
  await Promise.all([...new Set(p.audioClips.map((c) => c.assetId))].map(decodeAsset));
  if (gen !== mixGen) return;
  const length = Math.max(p.duration, audioEnd(p.audioClips));
  const mix = await renderAudioTimeline(playbackClips(p.audioClips), audioBuffers, length, transport.ctx.sampleRate);
  const stems = await renderStems(p.audioClips, audioBuffers, length, transport.ctx.sampleRate);
  if (gen !== mixGen) return;
  engine.setStems(stems);
  const sync = new TrackerSync(p.audioClips, (id) => moduleInfo.get(audioBuffers.get(id)!)?.tracker);
  trackerState.sync = sync.empty ? null : sync;
  engine.setTracker(trackerState.sync);
  analysis = analysisFrom(mix);
  peaks = waveformPeaks(analysis.samples, 8000);
  engine.setAudio(analysis);
  transport.setBuffer(mix);
  transport.duration = useEditor.getState().project.duration;
  setAudioStatus(false, '');
  scheduleHits();
}

// ---------- hits (kicks above the threshold) ----------
/** Hit strength of the soundtrack (HIT_RATE per second) and the hit times, for the timeline and the engine. */
export const hitData = { strength: null as Float32Array | null, times: [] as number[], listeners: new Set<() => void>() };
let hitStrengthKey = '';
let hitTimer = 0;
function updateHits() {
  const h = { ...DEFAULT_HITS, ...useEditor.getState().project.hits };
  if (!analysis) {
    hitData.strength = null;
    hitData.times = [];
    hitStrengthKey = '';
    engine.setHits(null);
  } else if (h.source === 'tracker' && trackerState.sync) {
    // exact: the module's own notes
    hitData.strength = null;
    hitStrengthKey = '';
    hitData.times = trackerState.sync.times({ kind: 'note', channel: h.channel, instrument: h.instrument });
    engine.setHits(hitData.times);
  } else {
    const key = `${analysis.samples.length}|${analysis.sampleRate}|${h.listen}|${mixKey}`;
    if (key !== hitStrengthKey) {
      hitData.strength = hitStrength(analysis.samples, analysis.sampleRate, h.listen);
      hitStrengthKey = key;
    }
    hitData.times = hitTimes(hitData.strength!, h.threshold);
    engine.setHits(hitData.times);
  }
  hitData.listeners.forEach((fn) => fn());
}
/** Recompute after the mix or the settings change (deferred: a whole song takes a moment). */
export function scheduleHits(): void {
  window.clearTimeout(hitTimer);
  hitTimer = window.setTimeout(updateHits, 30);
}
useEditor.subscribe((s, prev) => {
  if (s.project.hits !== prev.project.hits) scheduleHits();
});

/** Run tempo/downbeat detection off the main thread. */
export function detectTempo(): Promise<BeatAnalysis | null> {
  if (!analysis) return Promise.resolve(null);
  const src = analysis;
  setAudioStatus(true, 'Detecting tempo…');
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./io/beatWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<BeatAnalysis>) => {
      worker.terminate();
      setAudioStatus(false, '');
      resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      setAudioStatus(false, `Tempo detection failed: ${e.message}`);
      resolve(null);
    };
    worker.postMessage({ samples: src.samples, sampleRate: src.sampleRate, beatsPerBar: useEditor.getState().project.beatsPerBar });
  });
}

export const lastDetection: { result: BeatAnalysis | null } = { result: null };

/** Import a music file as an asset and put it on the timeline. */
export async function loadAudioFile(file: File): Promise<void> {
  const ref = await putAsset(file, file.name);
  useEditor.getState().addAsset(ref);
  await addAudioToTimeline(ref);
}

/**
 * Put an audio asset on an audio track: at 0 when it is the first music, else at the playhead (snapped).
 * The first music also sets the beat grid (tempo + downbeat detection).
 */
export async function addAudioToTimeline(ref: AssetRef): Promise<void> {
  const buf = await decodeAsset(ref.id);
  if (!buf) return;
  const st = useEditor.getState();
  const first = st.project.audioClips.length === 0;
  const p = st.project;
  const start = first ? 0 : Math.max(0, snapToBeat(transport.time(), p.bpm, p.beatOffset));
  st.addAudioClip(ref.id, start, buf.duration);
  await rebuildMix();
  const mod = moduleInfo.get(buf);
  if (first && mod) {
    // a module knows its own tempo, and starts on a downbeat
    useEditor.getState().setBeat({ bpm: mod.bpm, beatOffset: start });
  } else if (first) {
    const res = await detectTempo();
    if (res) {
      lastDetection.result = res;
      useEditor.getState().setBeat({ bpm: res.bpm, beatOffset: res.offset });
    }
  }
}

// ---------- metronome ----------
let nextClickBeat = Number.NaN;
function scheduleMetronome(t: number) {
  const { metronome } = useView.getState();
  if (!metronome || !transport.isPlaying) {
    nextClickBeat = Number.NaN;
    return;
  }
  const { bpm, beatOffset, beatsPerBar } = useEditor.getState().project;
  const lookahead = 0.12;
  if (Number.isNaN(nextClickBeat) || Math.abs(timeOfBeat(nextClickBeat, bpm, beatOffset) - t) > 1) nextClickBeat = Math.ceil(beatAt(t, bpm, beatOffset));
  for (;;) {
    const bt = timeOfBeat(nextClickBeat, bpm, beatOffset);
    if (bt > t + lookahead) break;
    if (bt >= t - 0.01) {
      const when = transport.ctx.currentTime + Math.max(0, bt - t);
      const downbeat = ((nextClickBeat % beatsPerBar) + beatsPerBar) % beatsPerBar === 0;
      const osc = transport.ctx.createOscillator();
      const g = transport.ctx.createGain();
      osc.frequency.value = downbeat ? 1760 : 1100;
      g.gain.setValueAtTime(0.25, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
      osc.connect(g).connect(transport.ctx.destination);
      osc.start(when);
      osc.stop(when + 0.06);
    }
    nextClickBeat++;
  }
}

// ---------- loop ----------
export const stats = { fps: 0 };
let frames = 0;
let lastFpsAt = performance.now();

function applyMasterParams(t: number) {
  const p = useEditor.getState().project;
  const audio = p.master.find((n) => n.type === 'audio');
  const f = engine.lastFrame;
  if (audio) transport.setFx(resolveParams(p, MASTER_SCOPE, audio, t, { fft: f.fft, beat: f.beat, beatsPerBar: p.beatsPerBar, hitAge: f.hitAge, trackerAge: f.trackerAge }));
}

/** While a video export runs it owns the engine; the live loop stands by. */
let exporting = false;
export function setExporting(on: boolean): void {
  exporting = on;
}

/** VJ mode takes over the render loop while active (see vj/vjStore.ts). */
export const live: { tick: (() => void) | null } = { tick: null };

/** One scene a frame, before the frame: draw scenes ahead of their first real frame, so transitions into them don't stall. */
function warmUpScenes(t: number) {
  if (performance.now() - projectChangedAt > 500) engine.warmUp(t);
}

function loop() {
  if (exporting) {
    requestAnimationFrame(loop);
    return;
  }
  if (live.tick) {
    warmUpScenes(Number.NaN);
    live.tick();
    frames++;
    const now = performance.now();
    if (now - lastFpsAt > 500) {
      stats.fps = (frames * 1000) / (now - lastFpsAt);
      frames = 0;
      lastFpsAt = now;
    }
    requestAnimationFrame(loop);
    return;
  }
  const t = transport.time();
  warmUpScenes(t);
  engine.renderAt(t, engine.editorView ? useEditor.getState().selectedSceneId : undefined);
  for (const fn of outputListeners) fn(t);
  applyMasterParams(t);
  scheduleMetronome(t);
  for (const fn of listeners) fn(t);
  frames++;
  const now = performance.now();
  if (now - lastFpsAt > 500) {
    stats.fps = (frames * 1000) / (now - lastFpsAt);
    frames = 0;
    lastFpsAt = now;
  }
  requestAnimationFrame(loop);
}

/** What startup opened (the start screen decides from this whether to show itself). */
export const startup = { opened: 'blank' as 'last' | 'blank' | 'demo', firstVisit: false };

export const ready = (async () => {
  Object.assign(startup, await initPersistence());
  syncProject();
  requestAnimationFrame(loop);
})();
