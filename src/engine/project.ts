// The project document: a single JSON-serializable tree shared by editor, player and renderer.
import type { AudioClip } from './audioMix';
import { RISO_SCREEN_ANGLES, RISO_SCREEN_DEFAULTS, upgradeFxCode, upgradePresetCode } from './fx2';
import { NODE_TYPES } from './graph/graph';
import type { HitSettings } from './hits';
import type { Modulator } from './modulation';

export const SCHEMA_VERSION = 4;

export type Interp = 'step' | 'linear' | 'smooth' | 'ramp';

export interface Keyframe {
  t: number; // seconds (global time)
  v: number;
  /** interpolation used from this key to the next one */
  interp: Interp;
}

export interface Curve {
  keys: Keyframe[];
}

/** Every param is stored as a number array: float = [x], vec3 = [x, y, z], ... */
export type ParamValues = Record<string, number[]>;

export interface GraphNode {
  id: string;
  type: string;
  name?: string;
  params: ParamValues;
  /** free-form per-node data, e.g. GLSL source for shader nodes */
  data: Record<string, unknown>;
  /** editor position for the node graph view */
  pos?: [number, number];
}

export interface GraphEdge {
  id: string;
  from: string; // node id
  fromPort: string;
  to: string; // node id
  toPort: string;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface Scene {
  id: string;
  name: string;
  graph: Graph;
}

/** 'crossfade' blends with the clip underneath (or black if none); 'fadeblack' always goes via black. */
export type TransitionType = 'cut' | 'crossfade' | 'fadeblack' | 'wipe' | 'flash' | 'zoom';
export const TRANSITIONS: TransitionType[] = ['cut', 'crossfade', 'fadeblack', 'wipe', 'flash', 'zoom'];
export const TRANSITION_LABELS: Record<TransitionType, string> = {
  cut: 'Cut',
  crossfade: 'Crossfade (to clip below / alpha)',
  fadeblack: 'Fade to/from black',
  wipe: 'Wipe',
  flash: 'Flash (white)',
  zoom: 'Zoom',
};

export const CLIP_BLEND_MODES = ['normal', 'alpha', 'add', 'screen', 'multiply'] as const;
export type ClipBlendMode = (typeof CLIP_BLEND_MODES)[number];
export const CLIP_BLEND_LABELS: Record<ClipBlendMode, string> = {
  normal: 'Normal',
  alpha: 'Alpha Over',
  add: 'Add',
  screen: 'Screen',
  multiply: 'Multiply',
};

export interface Clip {
  id: string;
  sceneId: string;
  start: number; // seconds
  duration: number; // seconds
  track: number; // higher tracks are composited over lower tracks
  blendMode?: ClipBlendMode;
  /** how this clip blends in over whatever is below it (or black) */
  transition?: { type: TransitionType; duration: number };
  /** how this clip blends out at its end (to the clip below, or black) */
  transitionOut?: { type: TransitionType; duration: number };
  /** scene-local time at the clip's start (in-point); trimming the left edge moves this so content stays put */
  offset?: number;
}

export type AssetKind = 'audio' | 'model' | 'image' | 'font' | 'other';

/** Metadata for a binary asset; the bytes live in the asset store (IndexedDB / project zip). */
export interface AssetRef {
  id: string;
  name: string;
  kind: AssetKind;
  mime: string;
  size: number;
}

export interface Project {
  version: number;
  /** notes: shown in the Scenes panel (starters explain what to try) */
  meta: { title: string; author: string; notes?: string };
  bpm: number;
  /** time in seconds of a downbeat (bar 1, beat 1); the beat grid is anchored here */
  beatOffset: number;
  beatsPerBar: number;
  /** total length in seconds (defaults to audio length once loaded) */
  duration: number;
  assets: AssetRef[];
  /** layered audio: clips on audio tracks, mixed into the soundtrack */
  audioClips: AudioClip[];
  scenes: Scene[];
  /** nodes outside any scene (audio bus, later master FX); automated under scope 'master' */
  master: GraphNode[];
  timeline: { clips: Clip[] };
  /** param automation, keyed by `sceneId/nodeId/param/component` */
  automation: Record<string, Curve>;
  /** param modulation from music / beat grid, keyed like automation */
  modulators?: Record<string, Modulator>;
  /** hit (kick) detection settings for uHit and the Hits modulator */
  hits?: HitSettings;
}

export const MASTER_SCOPE = 'master';

export function masterAudioNode(): GraphNode {
  return { id: 'audio', type: 'audio', name: 'Audio', params: { volume: [1], lowpass: [20000], highpass: [20], resonance: [0.7] }, data: {} };
}

/** Master video: a global fade over the final picture (animatable / modulatable). */
export function masterVideoNode(): GraphNode {
  return { id: 'video', type: 'video', name: 'Video', params: { fade: [0], fadeColor: [0, 0, 0] }, data: {} };
}

export function paramPath(sceneId: string, nodeId: string, param: string, component = 0): string {
  return `${sceneId}/${nodeId}/${param}/${component}`;
}

let idCounter = 0;
export function newId(prefix = 'id'): string {
  idCounter++;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Bring older project documents up to the current schema. */
export function migrateProject(raw: any): Project {
  if (!raw || typeof raw !== 'object') throw new Error('Not a project document');
  const p = structuredClone(raw);
  if (typeof p.version !== 'number') p.version = 0;
  if (p.version < 1) {
    p.meta ??= { title: 'Untitled', author: '' };
    p.bpm ??= 120;
    p.duration ??= 60;
    p.scenes ??= [];
    p.timeline ??= { clips: [] };
    p.automation ??= {};
    for (const s of p.scenes) {
      s.graph ??= { nodes: [], edges: [] };
      for (const n of s.graph.nodes) {
        n.params ??= {};
        n.data ??= {};
      }
    }
    p.version = 1;
  }
  if (p.version < 2) {
    p.beatOffset ??= 0;
    p.beatsPerBar ??= 4;
    p.assets ??= [];
    p.master ??= [masterAudioNode()];
    if (p.audio && !p.audio.assetId) delete p.audio; // v1 only stored a name, the bytes were never saved
    p.version = 2;
  }
  if (p.version < 3) {
    // v3: keys of scene params are in scene-local time (relative to the clip) instead of song time,
    // so moving a clip moves its animation. Convert using each scene's first clip.
    for (const s of p.scenes) {
      const first = p.timeline.clips.filter((c: Clip) => c.sceneId === s.id).sort((a: Clip, b: Clip) => a.start - b.start)[0];
      if (!first) continue;
      for (const [path, curve] of Object.entries(p.automation as Record<string, Curve>)) {
        if (path.startsWith(`${s.id}/`)) for (const k of curve.keys) k.t -= first.start;
      }
    }
    p.version = 3;
  }
  if (p.version < 4) {
    // v4: the single soundtrack becomes the first audio clip
    p.audioClips ??= [];
    if (p.audio?.assetId) p.audioClips.push({ id: newId('aclip'), assetId: p.audio.assetId, start: 0, offset: 0, duration: p.duration, track: 0, gain: 1, fadeIn: 0, fadeOut: 0 });
    delete p.audio;
    p.version = 4;
  }
  // additive defaults (no version bump needed)
  if (!p.master.some((n: GraphNode) => n.type === 'video')) p.master.push(masterVideoNode());
  for (const s of p.scenes)
    for (const n of s.graph.nodes) {
      if (n.params?.lineThickness === undefined) {
        const thickness = NODE_TYPES[n.type]?.params.find((spec) => spec.name === 'lineThickness');
        if (thickness) (n.params ??= {}).lineThickness = thickness.default.slice();
      }
      if (n.type === 'shader' && typeof n.data?.code === 'string') n.data.code = upgradePresetCode(n.data.code);
      if (typeof n.data?.fx === 'string' && typeof n.data.code === 'string') {
        n.data.code = upgradeFxCode(n.data.fx, n.data.code);
        // Persist these defaults so a migrated control can be keyframed before the first slider edit.
        if (n.data.fx === 'riso' && n.data.code.includes(RISO_SCREEN_ANGLES)) {
          RISO_SCREEN_DEFAULTS.forEach((angle, i) => { n.params[`screenAngle${i + 1}`] ??= [angle]; });
        }
      }
    }
  if (p.version > SCHEMA_VERSION) throw new Error(`Project schema v${p.version} is newer than this editor (v${SCHEMA_VERSION})`);
  return p as Project;
}

/** Clips active at time t, topmost first (higher track, then later start). */
export function activeClips(project: Project, t: number): Clip[] {
  return project.timeline.clips
    .filter((c) => t >= c.start && t < c.start + c.duration)
    .sort((a, b) => b.track - a.track || b.start - a.start);
}

/** Scene-local time inside a clip at song time t. */
export function clipLocalTime(clip: Clip, t: number): number {
  return t - clip.start + (clip.offset ?? 0);
}

/** Song time = scene-local time + this (for a given clip). */
export function clipTimeOffset(clip: Clip): number {
  return clip.start - (clip.offset ?? 0);
}

/**
 * The clip that maps a scene's local (keyframe) time to song time for editing:
 * the topmost clip of that scene under t, else the preferred clip if it shows that scene, else its first clip.
 */
export function referenceClip(project: Project, sceneId: string, t: number, preferClipId?: string | null): Clip | undefined {
  const mine = project.timeline.clips.filter((c) => c.sceneId === sceneId);
  const under = mine.filter((c) => t >= c.start && t < c.start + c.duration).sort((a, b) => b.track - a.track || b.start - a.start)[0];
  if (under) return under;
  const preferred = mine.find((c) => c.id === preferClipId);
  if (preferred) return preferred;
  return mine.sort((a, b) => a.start - b.start)[0];
}

/** Topmost clip active at time t, if any. */
export function activeClip(project: Project, t: number): Clip | undefined {
  return activeClips(project, t)[0];
}

/** End time of the last clip. */
export function timelineEnd(project: Project): number {
  return project.timeline.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
}

/** Where the production ends: the end of its last clip (music beyond that is not played/exported). */
export function productionEnd(project: Project): number {
  const end = timelineEnd(project);
  return end > 0 ? Math.min(end, project.duration) : project.duration;
}
