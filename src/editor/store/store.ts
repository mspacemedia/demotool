import type { Draft } from 'immer';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { removeKey, setKey } from '../../engine/curves';
import { nodeCode, outputSource, paramSpecs, syncParams } from '../../engine/graph/graph';
import { resolveParams } from '../../engine/params';
import type { ParamSpec } from '../../engine/paramSpec';
import * as ops from '../../engine/graph/ops';
import * as links from '../../engine/graph/links';
import * as points from '../../engine/graph/points';
import { convertToPath } from '../../engine/shape2d/convert';
import type { Scene } from '../../engine/project';
import { MASTER_SCOPE, newId, paramPath, timelineEnd, type AssetRef, type Clip, type Curve, type GraphNode, type Project } from '../../engine/project';
import type { AudioClip } from '../../engine/audioMix';
import type { Modulator } from '../../engine/modulation';
import type { ShaderError } from '../../engine/shaders/glsl';
import { presetByKey } from '../../engine/shaderLibrary';
import { deformPresetByKey } from '../../engine/deformPresets';
import { DEFAULT_HITS, type HitSettings } from '../../engine/hits';
import { parseUniforms } from '../../engine/shaders/glsl';
import { defaultProject, newShaderScene } from '../../engine/templates';

export interface CopiedParam {
  spec: ParamSpec;
  value: number[];
}

export interface EditorState {
  project: Project;
  selectedSceneId: string | null;
  selectedNodeId: string | null;
  selectedClipId: string | null;
  /** more clips selected on the timeline besides selectedClipId (which the Inspector shows); only meaningful while it is set */
  extraClipIds: string[];
  selectedAudioClipId: string | null;
  /** automation path shown in the curve editor */
  selectedCurve: string | null;
  compileErrors: Record<string, ShaderError[]>;
  canUndo: boolean;
  canRedo: boolean;
  copiedParams: CopiedParam[];

  setProject(p: Project): void;
  undo(): void;
  redo(): void;

  selectScene(id: string): void;
  selectNode(id: string | null): void;
  selectClip(id: string | null): void;
  selectCurve(path: string | null): void;

  /** set a node's GLSL: fragment code for shaders, vertex deform code for meshes/text/models */
  setNodeCode(nodeId: string, code: string): void;
  setNodeData(nodeId: string, patch: Record<string, unknown>, opts?: { silent?: boolean }): void;
  /** Set the text of several text nodes at once, as one undo step (Story editor's Replace all). */
  setTexts(texts: Record<string, string>, label?: string): void;
  renameNode(nodeId: string, name: string): void;
  addEffect(sceneId: string, fxKey: string): void;
  moveEffect(sceneId: string, nodeId: string, dir: -1 | 1): void;
  addObject(sceneId: string, type: ops.ObjectType, data?: Record<string, unknown>, name?: string): void;
  /** Put an object into a new Array node (copies of it) */
  makeArray(sceneId: string, objectId: string): void;
  ensure3D(sceneId: string): void;
  /** Make a Render 2D the scene's picture (the old picture becomes its background) */
  ensure2D(sceneId: string): void;
  removeNode(nodeId: string): void;
  /** node-graph editing */
  addNode(sceneId: string, type: string, opts?: { name?: string; data?: Record<string, unknown>; pos?: [number, number] }): void;
  setNodePos(nodeId: string, pos: [number, number]): void;
  /** control points of a Spline / Path 2D: insert (values by the point's param names, in order), remove, reverse; later points' keys move with them */
  insertPoint(nodeId: string, at: number, values: number[][], mode?: number): void;
  removePoint(nodeId: string, at: number): void;
  reversePoints(nodeId: string): void;
  /** replace a Rectangle / Ellipse / Polygon / Star / Line with a Path 2D of the same outline (keeps id, wires, look) */
  convertToPath(nodeId: string): void;
  connectPorts(sceneId: string, from: string, fromPort: string, to: string, toPort: string): void;
  disconnectEdge(sceneId: string, edgeId: string): void;
  tidyGraph(sceneId: string): void;
  setParam(nodeId: string, name: string, value: number[], t: number): void;
  /** set several params in one undo step (auto-keys animated ones at t, like setParam) */
  setParams(nodeId: string, values: Record<string, number[]>, t: number, label?: string): void;
  /** Capture evaluated parameter values at the source's local time. */
  copyParams(nodeId: string, t: number, names?: readonly string[]): number;
  /** Key compatible values at the destination's local time, in one undo step. */
  pasteParams(nodeId: string, t: number, names?: readonly string[]): number;
  /** copy a node (params, code, automation, modulators, wiring) and select the copy; returns its id */
  duplicateNode(nodeId: string): string | null;
  /** copy nodes to the node clipboard */
  copyNodes(sceneId: string, nodeIds: string[]): boolean;
  /** paste the node clipboard into scenes, as independent copies or linked (shared settings) */
  pasteNodes(sceneIds: string[], mode: 'copy' | 'link'): void;
  /** stop a node sharing its settings with its linked copies */
  unlinkNode(nodeId: string): void;
  toggleKey(sceneId: string, nodeId: string, name: string, t: number, current: number[]): void;
  /** Recording (MIDI / OSC): replace the keys of one param component between from and to with these (linear). */
  recordKeys(sceneId: string, nodeId: string, name: string, component: number, from: number, to: number, keys: [number, number][]): void;
  setCurves(curves: Record<string, Curve>): void;
  /** back to the spec default, removing keyframes and modulators (all params when names is omitted) */
  resetParams(nodeId: string, names?: string[]): void;
  /** set/clear the music/beat modulator on each component path */
  setModulator(paths: string[], mod: Modulator | null): void;

  /** add a scene (with a clip at the end of the timeline); `code` starts its shader with that GLSL */
  addScene(kind?: 'shader' | '3d' | '2d', presetKey?: string, opts?: { code?: string; name?: string; channels?: unknown[] }): void;
  /** replace a shader node's code (and default channels) with a library preset, as one undo step */
  applyPreset(nodeId: string, presetKey: string): void;
  /** add a ready-made scene (e.g. a Shadertoy import) with a clip at the end of the timeline, and select it */
  importScene(scene: Scene, duration?: number): void;
  renameScene(id: string, name: string): void;
  deleteScene(id: string): void;
  /** copy a scene (nodes, wiring, automation, modulators) and select the copy */
  duplicateScene(id: string): void;
  /** move a scene up (-1) or down (+1) in the list */
  moveScene(id: string, dir: -1 | 1): void;

  addClip(sceneId: string, start: number, duration: number, track: number): void;
  updateClip(id: string, patch: Partial<Omit<Clip, 'id'>>): void;
  /** put a scene on the timeline at `start` (4 bars long) on the first track that is free there */
  placeClip(sceneId: string, start: number): void;
  deleteClip(id: string): void;
  /** patch several clips at once (group moves, ripple edits) */
  updateClips(patches: Record<string, Partial<Omit<Clip, 'id'>>>): void;
  deleteClips(ids: string[]): void;
  /** the timeline selection: `primary` is shown in the Inspector, `extra` are selected with it */
  setClipSelection(primary: string | null, extra: string[]): void;

  setBeat(b: { bpm?: number; beatOffset?: number; beatsPerBar?: number }): void;
  setHits(h: Partial<HitSettings>): void;
  setDuration(d: number): void;
  setMeta(m: Partial<Project['meta']>): void;
  addAsset(ref: AssetRef): void;
  removeAsset(id: string): void;
  /** layered audio */
  addAudioClip(assetId: string, start: number, duration: number): void;
  updateAudioClip(id: string, patch: Partial<Omit<AudioClip, 'id'>>): void;
  deleteAudioClip(id: string): void;
  selectAudioClip(id: string | null): void;

  setCompileErrors(nodeId: string, errs: ShaderError[]): void;
}

// ---------- history ----------
// Project documents are immutable (immer), so snapshots share structure and are cheap.
const past: Project[] = [];
let future: Project[] = [];
let lastLabel = '';
let lastTime = 0;
let gestureDepth = 0;
let gestureRecorded = false;
const MAX_HISTORY = 300;
const COALESCE_MS = 800;

/** Group every edit until endGesture() into one undo step (e.g. a drag). */
export function beginGesture(): void {
  if (gestureDepth++ === 0) gestureRecorded = false;
}
export function endGesture(): void {
  gestureDepth = Math.max(0, gestureDepth - 1);
  if (gestureDepth === 0) lastLabel = '';
}

function record(prev: Project, label: string): void {
  const now = performance.now();
  if (gestureDepth > 0) {
    if (gestureRecorded) return;
    gestureRecorded = true;
  } else if (label && label === lastLabel && now - lastTime < COALESCE_MS) {
    lastTime = now; // repeated edits of the same thing (typing, slider drags) merge
    return;
  }
  past.push(prev);
  if (past.length > MAX_HISTORY) past.shift();
  future = [];
  lastLabel = label;
  lastTime = now;
}

export function clearHistory(): void {
  past.length = 0;
  future = [];
  lastLabel = '';
}

// ---------- helpers ----------
/** Find a node in any scene or in the master scope; `sceneId` is the automation scope. */
export function findNode(p: Project, nodeId: string): { node: GraphNode; sceneId: string } | undefined {
  for (const s of p.scenes) {
    const node = s.graph.nodes.find((n) => n.id === nodeId);
    if (node) return { node, sceneId: s.id };
  }
  const m = p.master.find((n) => n.id === nodeId);
  if (m) return { node: m, sceneId: MASTER_SCOPE };
}

/** The node to show when a scene is selected: the one that feeds Output (through any effects), not just
 * the first shader in the list (scenes can contain unused nodes). */
function firstShader(p: Project, sceneId: string | null): string | null {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return null;
  const src = ops.effectChain(s as Scene).source;
  if (src && src.type !== 'output') return src.id;
  return s.graph.nodes.find((n) => n.type === 'shader')?.id ?? null;
}

/** Nodes copied with Ctrl+C / Copy in the graph (session only). */
export const nodeClipboard = { current: null as links.NodeClipboard | null, listeners: new Set<() => void>() };

function compatibleParam(source: ParamSpec, target: ParamSpec): boolean {
  const options = target.options;
  return source.type === target.type && source.size === target.size
    && !!source.toggle === !!target.toggle && !!source.color === !!target.color && source.unit === target.unit
    && (source.options === options || !!source.options && !!options && source.options.length === options.length
      && source.options.every((option, i) => option === options[i]));
}

/** Match against the destination's specs so the checklist and the edit use the same rules. */
export function matchingCopiedParams(node: GraphNode, copied: CopiedParam[]): CopiedParam[] {
  const byName = new Map(copied.map((entry) => [entry.spec.name, entry]));
  return paramSpecs(node).flatMap((spec) => {
    const entry = byName.get(spec.name);
    return entry && compatibleParam(entry.spec, spec) && entry.value.length === spec.size && entry.value.every(Number.isFinite)
      ? [{ spec, value: entry.value }]
      : [];
  });
}

const initial = defaultProject();

export const useEditor = create<EditorState>()(
  immer((set, get) => {
    /** Mutate the project as one (possibly coalesced) undo step. */
    const edit = (label: string, fn: (p: Draft<Project>, s: Draft<EditorState>) => void) => {
      const prev = get().project;
      set((s) => {
        fn(s.project, s);
      });
      if (get().project !== prev) {
        // linked nodes: an edit to one reaches every linked copy (same undo step)
        const after = get().project;
        set((s) => {
          links.syncLinked(s.project as Project, prev, after);
        });
        record(prev, label);
        set((s) => {
          s.canUndo = past.length > 0;
          s.canRedo = false;
        });
      }
    };

    /** Keep selections pointing at things that exist. */
    const fixSelection = (s: Draft<EditorState>) => {
      const p = s.project;
      if (!p.scenes.some((x) => x.id === s.selectedSceneId)) s.selectedSceneId = p.scenes[0]?.id ?? null;
      if (!findNode(p as Project, s.selectedNodeId ?? '')) s.selectedNodeId = firstShader(p as Project, s.selectedSceneId);
      if (!p.timeline.clips.some((c) => c.id === s.selectedClipId)) s.selectedClipId = null;
      s.extraClipIds = s.selectedClipId ? s.extraClipIds.filter((id) => id !== s.selectedClipId && p.timeline.clips.some((c) => c.id === id)) : [];
      if (!p.audioClips.some((c) => c.id === s.selectedAudioClipId)) s.selectedAudioClipId = null;
    };

    const restore = (p: Project) =>
      set((s) => {
        s.project = p;
        fixSelection(s);
        s.canUndo = past.length > 0;
        s.canRedo = future.length > 0;
      });

    return {
      project: initial,
      selectedSceneId: initial.scenes[0]?.id ?? null,
      selectedNodeId: firstShader(initial, initial.scenes[0]?.id ?? null),
      selectedClipId: null,
      extraClipIds: [],
      selectedAudioClipId: null,
      selectedCurve: null,
      compileErrors: {},
      canUndo: false,
      canRedo: false,
      copiedParams: [],

      setProject: (p) => {
        clearHistory();
        set((s) => {
          s.project = p;
          s.selectedSceneId = p.scenes[0]?.id ?? null;
          s.selectedNodeId = firstShader(p, s.selectedSceneId);
          s.selectedClipId = null;
          s.extraClipIds = [];
          s.selectedCurve = null;
          s.compileErrors = {};
          s.canUndo = false;
          s.canRedo = false;
        });
      },
      undo: () => {
        const prev = past.pop();
        if (!prev) return;
        future.push(get().project);
        lastLabel = '';
        restore(prev);
      },
      redo: () => {
        const next = future.pop();
        if (!next) return;
        past.push(get().project);
        lastLabel = '';
        restore(next);
      },

      selectScene: (id) =>
        set((s) => {
          s.selectedSceneId = id;
          s.selectedNodeId = firstShader(s.project as Project, id);
        }),
      selectNode: (id) =>
        set((s) => {
          s.selectedNodeId = id;
        }),
      selectClip: (id) =>
        set((s) => {
          s.selectedClipId = id;
          s.extraClipIds = [];
          if (id) s.selectedAudioClipId = null;
          const clip = s.project.timeline.clips.find((c) => c.id === id);
          if (clip && clip.sceneId !== s.selectedSceneId) {
            s.selectedSceneId = clip.sceneId;
            s.selectedNodeId = firstShader(s.project as Project, clip.sceneId);
          }
        }),
      selectCurve: (path) =>
        set((s) => {
          s.selectedCurve = path;
        }),

      setNodeCode: (nodeId, code) =>
        edit(`code:${nodeId}`, (p) => {
          const f = findNode(p as Project, nodeId);
          const nc = f && nodeCode(f.node as GraphNode);
          if (!f || !nc) return;
          f.node.data[nc.field] = code;
          f.node.params = syncParams(paramSpecs(f.node as GraphNode), f.node.params);
        }),
      setNodeData: (nodeId, patch, opts) => {
        const apply = (p: Draft<Project>) => {
          const f = findNode(p as Project, nodeId);
          if (!f) return;
          Object.assign(f.node.data, patch);
          f.node.params = syncParams(paramSpecs(f.node as GraphNode), f.node.params);
        };
        if (opts?.silent) set((s) => apply(s.project));
        else edit(`data:${nodeId}:${Object.keys(patch).join(',')}`, apply);
      },
      setTexts: (texts, label) =>
        edit(label ?? `texts:${Date.now()}`, (p) => {
          for (const [nodeId, text] of Object.entries(texts)) {
            const f = findNode(p as Project, nodeId);
            if (f) f.node.data.text = text;
          }
        }),
      renameNode: (nodeId, name) =>
        edit(`rename:${nodeId}`, (p) => {
          const f = findNode(p as Project, nodeId);
          if (f) f.node.name = name;
        }),
      addEffect: (sceneId, fxKey) =>
        edit('', (p, s) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) s.selectedNodeId = ops.insertEffect(sc as Scene, fxKey, p.assets).id;
        }),
      moveEffect: (sceneId, nodeId, dir) =>
        edit('', (p) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) ops.moveEffect(sc as Scene, nodeId, dir);
        }),
      addObject: (sceneId, type, data, name) =>
        edit('', (p, s) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) s.selectedNodeId = ops.addObject(sc as Scene, type, data, name).id;
        }),
      makeArray: (sceneId, objectId) =>
        edit('', (p, s) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          const arr = sc && ops.wrapInArray(sc as Scene, objectId);
          if (arr) s.selectedNodeId = arr.id;
        }),
      ensure3D: (sceneId) =>
        edit('', (p, s) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) s.selectedNodeId = ops.ensureRender3D(sc as Scene).id;
        }),
      ensure2D: (sceneId) =>
        edit('', (p, s) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) s.selectedNodeId = ops.ensureRender2D(sc as Scene).id;
        }),
      addNode: (sceneId, type, opts) =>
        edit('', (p, s) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (!sc) return;
          const node = ops.makeNode(type, opts);
          sc.graph.nodes.push(node);
          s.selectedNodeId = node.id;
        }),
      insertPoint: (nodeId, at, values, mode) =>
        edit('', (p) => {
          const f = findNode(p as Project, nodeId);
          if (f) points.insertPoint(p as Project, f.sceneId, f.node as GraphNode, at, values, mode);
        }),
      removePoint: (nodeId, at) =>
        edit('', (p) => {
          const f = findNode(p as Project, nodeId);
          if (f) points.removePoint(p as Project, f.sceneId, f.node as GraphNode, at);
        }),
      convertToPath: (nodeId) =>
        edit('', (p) => {
          const sc = p.scenes.find((x) => x.graph.nodes.some((n) => n.id === nodeId));
          if (sc) convertToPath(p as Project, sc as Scene, nodeId);
        }),
      reversePoints: (nodeId) =>
        edit('', (p) => {
          const f = findNode(p as Project, nodeId);
          if (f) points.reversePoints(p as Project, f.sceneId, f.node as GraphNode);
        }),
      setNodePos: (nodeId, pos) =>
        edit(`pos:${nodeId}`, (p) => {
          const f = findNode(p as Project, nodeId);
          if (f) f.node.pos = pos;
        }),
      connectPorts: (sceneId, from, fromPort, to, toPort) =>
        edit('', (p) => {
          const sc = p.scenes.find((x) => x.id === sceneId) as Scene | undefined;
          if (sc && ops.canConnect(sc, from, fromPort, to, toPort)) ops.connect(sc, from, fromPort, to, toPort);
        }),
      disconnectEdge: (sceneId, edgeId) =>
        edit('', (p) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) sc.graph.edges = sc.graph.edges.filter((e) => e.id !== edgeId);
        }),
      tidyGraph: (sceneId) =>
        edit('', (p) => {
          const sc = p.scenes.find((x) => x.id === sceneId);
          if (sc) ops.autoLayout(sc as Scene);
        }),
      removeNode: (nodeId) =>
        edit('', (p, s) => {
          for (const sc of p.scenes) {
            if (!sc.graph.nodes.some((n) => n.id === nodeId)) continue;
            ops.removeNode(sc as Scene, nodeId);
            for (const k of Object.keys(p.automation)) if (k.startsWith(`${sc.id}/${nodeId}/`)) delete p.automation[k];
          }
          if (s.selectedNodeId === nodeId) s.selectedNodeId = null;
          fixSelection(s);
        }),
      setParams: (nodeId, values, t, label = '') =>
        edit(label, (p) => {
          const f = findNode(p as Project, nodeId);
          if (!f) return;
          for (const [name, value] of Object.entries(values)) {
            f.node.params[name] = value;
            value.forEach((v, c) => {
              const path = paramPath(f.sceneId, nodeId, name, c);
              const curve = p.automation[path];
              if (curve) p.automation[path] = setKey(curve, t, v, 'smooth', 1e-3);
            });
          }
        }),
      copyParams: (nodeId, t, names) => {
        const project = get().project;
        const found = findNode(project, nodeId);
        if (!found || !Number.isFinite(t)) return 0;
        const { sceneId, node } = found;
        const resolved = resolveParams(project, sceneId, node, t);
        const copied = paramSpecs(node)
          .filter((spec) => !names || names.includes(spec.name))
          .map((spec) => ({
            spec: { ...spec, default: spec.default.slice(), options: spec.options?.slice() },
            value: (resolved[spec.name] ?? spec.default).slice(),
          }));
        set((s) => { s.copiedParams = copied; });
        return copied.length;
      },
      pasteParams: (nodeId, t, names) => {
        const copied = get().copiedParams;
        if (!copied.length || !Number.isFinite(t)) return 0;
        const picked = names && new Set(names);
        let count = 0;
        edit('', (p) => {
          const found = findNode(p as Project, nodeId);
          if (!found) return;
          const { sceneId, node } = found;
          for (const { spec, value } of matchingCopiedParams(node, copied)) {
            if (picked && !picked.has(spec.name)) continue;
            node.params[spec.name] ??= spec.default.slice();
            const interp = spec.toggle || spec.options ? 'step' : 'smooth';
            value.forEach((v, c) => {
              const path = paramPath(sceneId, nodeId, spec.name, c);
              p.automation[path] = setKey(p.automation[path], t, v, interp, 1e-3);
            });
            count++;
          }
        });
        return count;
      },
      duplicateNode: (nodeId) => {
        let id: string | null = null;
        edit('', (p, s) => {
          const f = findNode(p as Project, nodeId);
          if (!f || f.node.type === 'output') return;
          const sc = p.scenes.find((x) => x.id === f.sceneId)!;
          const src = f.node as GraphNode;
          const copy: GraphNode = JSON.parse(JSON.stringify({ ...src, id: newId('node') }));
          delete copy.data.linkId; // a duplicate is its own node
          const base = (src.name ?? src.type).replace(/.d{3}$/, '');
          let n = 1;
          const names = new Set(sc.graph.nodes.map((x) => x.name));
          while (names.has(`${base}.${String(n).padStart(3, '0')}`)) n++;
          copy.name = `${base}.${String(n).padStart(3, '0')}`;
          if (copy.pos) copy.pos = [copy.pos[0] + 30, copy.pos[1] + 30];
          sc.graph.nodes.push(copy);
          // same wiring: objects go into the same Render 3D, inputs are shared
          for (const e of sc.graph.edges.filter((e) => (e.from === src.id && e.toPort === 'objects') || e.to === src.id)) {
            sc.graph.edges.push({ ...JSON.parse(JSON.stringify(e)), id: newId('edge'), from: e.from === src.id ? copy.id : e.from, to: e.to === src.id ? copy.id : e.to });
          }
          const prefix = `${f.sceneId}/${src.id}/`;
          for (const [k, v] of Object.entries(p.automation)) if (k.startsWith(prefix)) p.automation[`${f.sceneId}/${copy.id}/${k.slice(prefix.length)}`] = JSON.parse(JSON.stringify(v));
          if (p.modulators) for (const [k, v] of Object.entries(p.modulators)) if (k.startsWith(prefix)) p.modulators[`${f.sceneId}/${copy.id}/${k.slice(prefix.length)}`] = JSON.parse(JSON.stringify(v));
          s.selectedNodeId = copy.id;
          id = copy.id;
        });
        return id;
      },
      copyNodes: (sceneId, nodeIds) => {
        const clip = links.copyNodes(get().project, sceneId, nodeIds);
        if (clip) {
          nodeClipboard.current = clip;
          nodeClipboard.listeners.forEach((fn) => fn());
        }
        return !!clip;
      },
      pasteNodes: (sceneIds, mode) => {
        const clip = nodeClipboard.current;
        if (!clip) return;
        edit('', (p, s) => {
          let last: string | undefined;
          for (const id of sceneIds) {
            const sc = p.scenes.find((x) => x.id === id);
            if (!sc) continue;
            const added = links.pasteNodes(p as Project, sc as Scene, clip, mode);
            if (id === s.selectedSceneId) last = added[added.length - 1];
          }
          if (last) s.selectedNodeId = last;
        });
      },
      unlinkNode: (nodeId) =>
        edit('', (p) => {
          links.unlinkNode(p as Project, nodeId);
        }),
      setParam: (nodeId, name, value, t) =>
        edit(`param:${nodeId}:${name}`, (p) => {
          const f = findNode(p as Project, nodeId);
          if (!f) return;
          f.node.params[name] = value;
          // automated components get a key at the playhead instead (auto-key)
          value.forEach((v, c) => {
            const path = paramPath(f.sceneId, nodeId, name, c);
            const curve = p.automation[path];
            if (curve) p.automation[path] = setKey(curve, t, v, 'smooth', 1e-3);
          });
        }),
      recordKeys: (sceneId, nodeId, name, component, from, to, keys) =>
        edit(`rec:${nodeId}:${name}`, (p) => {
          const path = paramPath(sceneId, nodeId, name, component);
          const old = p.automation[path]?.keys ?? [];
          const kept = old.filter((k) => k.t < from - 1e-4 || k.t > to + 1e-4);
          const next = [...kept, ...keys.map(([t, v]) => ({ t, v, interp: 'linear' as const }))].sort((a, b) => a.t - b.t);
          if (next.length) p.automation[path] = { keys: next };
        }),
      toggleKey: (sceneId, nodeId, name, t, current) =>
        edit('', (p, s) => {
          current.forEach((v, c) => {
            const path = paramPath(sceneId, nodeId, name, c);
            const curve = p.automation[path];
            const hasKey = curve?.keys.some((k) => Math.abs(k.t - t) < 1e-3);
            if (hasKey) {
              const next = removeKey(curve!, t, 1e-3);
              if (next.keys.length) p.automation[path] = next;
              else delete p.automation[path];
            } else {
              p.automation[path] = setKey(curve, t, v);
              if (c === 0) s.selectedCurve = path;
            }
          });
        }),
      resetParams: (nodeId, names) =>
        edit('', (p) => {
          const f = findNode(p as Project, nodeId);
          if (!f) return;
          for (const spec of paramSpecs(f.node as GraphNode)) {
            if (names && !names.includes(spec.name)) continue;
            f.node.params[spec.name] = spec.default.slice();
            for (let c = 0; c < spec.size; c++) {
              const path = paramPath(f.sceneId, nodeId, spec.name, c);
              delete p.automation[path];
              if (p.modulators) delete p.modulators[path];
            }
          }
        }),
      setModulator: (paths, mod) =>
        edit(`mod:${paths[0]}`, (p) => {
          p.modulators ??= {};
          for (const path of paths) {
            if (mod) p.modulators[path] = { ...mod };
            else delete p.modulators[path];
          }
        }),
      setCurves: (curves) =>
        edit('', (p) => {
          for (const [path, curve] of Object.entries(curves)) {
            if (curve.keys.length) p.automation[path] = curve;
            else delete p.automation[path];
          }
        }),

      applyPreset: (nodeId, presetKey) =>
        edit('', (p) => {
          const f = findNode(p as Project, nodeId);
          if (!f) return;
          const nc = nodeCode(f.node as GraphNode);
          if (nc?.field === 'vertexCode') {
            // vertex deform: swap the code, drop the old deform uniforms' values, keep transform/material params
            const dp = deformPresetByKey(presetKey);
            if (!dp) return;
            const params = { ...f.node.params };
            for (const u of parseUniforms(nc.code)) delete params[u.name];
            f.node.data.vertexCode = dp.code;
            f.node.params = syncParams(paramSpecs(f.node as GraphNode), params);
            return;
          }
          const preset = presetByKey(presetKey);
          if (!preset || f.node.type !== 'shader') return;
          f.node.data.code = preset.code;
          if (preset.channels) f.node.data.channels = preset.channels;
          f.node.params = syncParams(paramSpecs(f.node as GraphNode), {});
        }),
      importScene: (scene, duration = 16) =>
        edit('', (p, s) => {
          p.scenes.push(scene);
          const end = timelineEnd(p as Project);
          const clip = { id: newId('clip'), sceneId: scene.id, start: end, duration, track: 0 };
          p.timeline.clips.push(clip);
          p.duration = Math.max(p.duration, end + duration);
          s.selectedSceneId = scene.id;
          s.selectedNodeId = outputSource(scene.graph)?.id ?? null;
          s.selectedClipId = clip.id;
          s.extraClipIds = [];
        }),
      addScene: (kind = 'shader', presetKey, opts) =>
        edit('', (p, s) => {
          const preset = presetKey ? presetByKey(presetKey) : undefined;
          const scene = newShaderScene(opts?.name ?? preset?.label ?? `Scene ${p.scenes.length + 1}`, presetKey, opts?.code);
          if (opts?.channels) scene.graph.nodes[0].data.channels = opts.channels;
          if (kind === '3d') {
            // shader becomes the backdrop of a lit 3D scene with some text in it
            ops.ensureRender3D(scene);
            ops.addObject(scene, 'text', { text: 'HELLO' });
          } else if (kind === '2d') {
            // a plain 2D canvas (no shader backdrop) with a title and a ring of stars to start from
            const shader = scene.graph.nodes.find((n) => n.type === 'shader');
            if (shader) ops.removeNode(scene, shader.id);
            ops.ensureRender2D(scene);
            const title = ops.addShape2D(scene, 'textShape', { text: 'HELLO' });
            title.params.gradient = [1];
            const star = ops.addShape2D(scene, 'star2d');
            star.params.outerRadius = [30];
            star.params.fillColor = [1, 0.8, 0.3];
            ops.wrapShapes(scene, 'duplicator', [star.id], { distribution: [2], count: [16], radius: [380] });
          }
          p.scenes.push(scene);
          const end = timelineEnd(p as Project);
          const clip = { id: newId('clip'), sceneId: scene.id, start: end, duration: 8, track: 0 };
          p.timeline.clips.push(clip);
          p.duration = Math.max(p.duration, end + 8);
          s.selectedSceneId = scene.id;
          s.selectedNodeId = firstShader(p as Project, scene.id);
          s.selectedClipId = clip.id;
          s.extraClipIds = [];
        }),
      renameScene: (id, name) =>
        edit(`rename:${id}`, (p) => {
          const sc = p.scenes.find((x) => x.id === id);
          if (sc) sc.name = name;
        }),
      deleteScene: (id) =>
        edit('', (p, s) => {
          p.scenes = p.scenes.filter((x) => x.id !== id);
          p.timeline.clips = p.timeline.clips.filter((c) => c.sceneId !== id);
          for (const k of Object.keys(p.automation)) if (k.startsWith(`${id}/`)) delete p.automation[k];
          fixSelection(s);
        }),

      duplicateScene: (id) =>
        edit('', (p, s) => {
          const src = p.scenes.find((x) => x.id === id);
          if (!src) return;
          const copy = JSON.parse(JSON.stringify(src)) as Scene;
          copy.id = newId('scene');
          copy.name = `${src.name} copy`;
          const ids = new Map<string, string>();
          for (const n of copy.graph.nodes) {
            const nid = n.type === 'output' ? n.id : newId('node');
            ids.set(n.id, nid);
            n.id = nid;
          }
          for (const e of copy.graph.edges) {
            e.id = newId('edge');
            e.from = ids.get(e.from) ?? e.from;
            e.to = ids.get(e.to) ?? e.to;
          }
          // scene-ref nodes pointing at the source keep pointing there; keys and modulators follow the new ids
          const remap = (k: string) => {
            const [, node, ...rest] = k.split('/');
            return [copy.id, ids.get(node) ?? node, ...rest].join('/');
          };
          for (const [k, v] of Object.entries(p.automation)) if (k.startsWith(`${id}/`)) p.automation[remap(k)] = JSON.parse(JSON.stringify(v));
          if (p.modulators) for (const [k, v] of Object.entries(p.modulators)) if (k.startsWith(`${id}/`)) p.modulators[remap(k)] = JSON.parse(JSON.stringify(v));
          p.scenes.splice(p.scenes.indexOf(src) + 1, 0, copy);
          s.selectedSceneId = copy.id;
          s.selectedNodeId = copy.graph.nodes.find((n) => n.type === 'shader' || n.type === 'render3d')?.id ?? null;
        }),
      moveScene: (id, dir) =>
        edit('', (p) => {
          const i = p.scenes.findIndex((x) => x.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= p.scenes.length) return;
          const [sc] = p.scenes.splice(i, 1);
          p.scenes.splice(j, 0, sc);
        }),
      addClip: (sceneId, start, duration, track) =>
        edit('', (p, s) => {
          const clip = { id: newId('clip'), sceneId, start, duration, track };
          p.timeline.clips.push(clip);
          s.selectedClipId = clip.id;
          s.extraClipIds = [];
        }),
      placeClip: (sceneId, start) =>
        edit('', (p, s) => {
          const dur = (60 / p.bpm) * p.beatsPerBar * 4;
          let track = 0;
          while (p.timeline.clips.some((c) => c.track === track && c.start < start + dur && start < c.start + c.duration)) track++;
          const clip = { id: newId('clip'), sceneId, start, duration: dur, track };
          p.timeline.clips.push(clip);
          p.duration = Math.max(p.duration, start + dur);
          s.selectedClipId = clip.id;
          s.extraClipIds = [];
        }),
      updateClip: (id, patch) =>
        edit(`clip:${id}`, (p) => {
          const c = p.timeline.clips.find((x) => x.id === id);
          if (c) Object.assign(c, patch);
        }),
      deleteClip: (id) =>
        edit('', (p, s) => {
          p.timeline.clips = p.timeline.clips.filter((c) => c.id !== id);
          if (s.selectedClipId === id) s.selectedClipId = null;
        }),
      updateClips: (patches) =>
        edit(`clips:${Object.keys(patches).sort().join(',')}`, (p) => {
          for (const c of p.timeline.clips) if (patches[c.id]) Object.assign(c, patches[c.id]);
        }),
      deleteClips: (ids) =>
        edit('', (p, s) => {
          const gone = new Set(ids);
          p.timeline.clips = p.timeline.clips.filter((c) => !gone.has(c.id));
          if (s.selectedClipId && gone.has(s.selectedClipId)) s.selectedClipId = null;
          s.extraClipIds = [];
        }),
      setClipSelection: (primary, extra) => {
        get().selectClip(primary); // switches scene like a click does
        set((s) => {
          s.extraClipIds = primary ? [...new Set(extra)].filter((id) => id !== primary) : [];
        });
      },

      setBeat: (b) =>
        edit('beat', (p) => {
          if (b.bpm !== undefined && b.bpm > 0) p.bpm = b.bpm;
          if (b.beatOffset !== undefined) p.beatOffset = b.beatOffset;
          if (b.beatsPerBar !== undefined && b.beatsPerBar > 0) p.beatsPerBar = Math.round(b.beatsPerBar);
        }),
      setHits: (h) =>
        edit('hits', (p) => {
          p.hits = { ...DEFAULT_HITS, ...p.hits, ...h };
        }),
      setDuration: (d) =>
        edit('duration', (p) => {
          p.duration = Math.max(1, d);
        }),
      setMeta: (m) =>
        edit('meta', (p) => {
          Object.assign(p.meta, m);
        }),
      addAsset: (ref) =>
        edit('', (p) => {
          p.assets.push(ref);
        }),
      removeAsset: (id) =>
        edit('', (p) => {
          p.assets = p.assets.filter((a) => a.id !== id);
          p.audioClips = p.audioClips.filter((c) => c.assetId !== id);
        }),
      addAudioClip: (assetId, start, duration) =>
        edit('', (p, s) => {
          // first audio track that is free over [start, start+duration)
          let track = 0;
          while (p.audioClips.some((c) => c.track === track && c.start < start + duration && start < c.start + c.duration)) track++;
          const clip: AudioClip = { id: newId('aclip'), assetId, start, offset: 0, duration, track, gain: 1, fadeIn: 0, fadeOut: 0 };
          p.audioClips.push(clip);
          // the first music sets the production length; later clips only extend it
          p.duration = p.audioClips.length === 1 && p.timeline.clips.every((c) => c.start + c.duration <= start + duration) ? start + duration : Math.max(p.duration, start + duration);
          s.selectedAudioClipId = clip.id;
          s.selectedClipId = null;
        }),
      updateAudioClip: (id, patch) =>
        edit(`aclip:${id}`, (p) => {
          const c = p.audioClips.find((x) => x.id === id);
          if (c) Object.assign(c, patch);
        }),
      deleteAudioClip: (id) =>
        edit('', (p, s) => {
          p.audioClips = p.audioClips.filter((c) => c.id !== id);
          if (s.selectedAudioClipId === id) s.selectedAudioClipId = null;
        }),
      selectAudioClip: (id) =>
        set((s) => {
          s.selectedAudioClipId = id;
          if (id) {
            s.selectedClipId = null;
            s.extraClipIds = [];
          }
        }),

      setCompileErrors: (nodeId, errs) =>
        set((s) => {
          s.compileErrors[nodeId] = errs;
        }),
    };
  }),
);
