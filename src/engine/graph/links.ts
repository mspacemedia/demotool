// Copy / paste of nodes between scenes, and linked nodes: copies that share their settings (params, code,
// data and music modulators) across scenes via data.linkId. Keyframes stay per node, because they live in
// each scene's own time.
import { newId, type Curve, type GraphEdge, type GraphNode, type Project, type Scene } from '../project';
import type { Modulator } from '../modulation';
import { NODE_TYPES } from './graph';
import { connect, ensureRender3D, outputNode } from './ops';

export interface NodeClipboard {
  fromSceneId: string;
  nodes: GraphNode[];
  /** edges between the copied nodes only */
  edges: GraphEdge[];
  /** keyframes / modulators of the copied nodes, keyed "nodeId/param/component" */
  automation: Record<string, Curve>;
  modulators: Record<string, Modulator>;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const linkIdOf = (n: GraphNode): string | undefined => (typeof n.data.linkId === 'string' ? n.data.linkId : undefined);

/** Copy nodes (and the wires between them, their keys and modulators) out of a scene. */
export function copyNodes(project: Project, sceneId: string, nodeIds: string[]): NodeClipboard | null {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) return null;
  const ids = new Set(nodeIds);
  const nodes = scene.graph.nodes.filter((n) => ids.has(n.id) && n.type !== 'output');
  if (!nodes.length) return null;
  const keep = new Set(nodes.map((n) => n.id));
  const edges = scene.graph.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const automation: Record<string, Curve> = {};
  const modulators: Record<string, Modulator> = {};
  for (const [k, v] of Object.entries(project.automation)) {
    const [s, n, ...rest] = k.split('/');
    if (s === sceneId && keep.has(n)) automation[[n, ...rest].join('/')] = clone(v);
  }
  for (const [k, v] of Object.entries(project.modulators ?? {})) {
    const [s, n, ...rest] = k.split('/');
    if (s === sceneId && keep.has(n)) modulators[[n, ...rest].join('/')] = clone(v);
  }
  return { fromSceneId: sceneId, nodes: clone(nodes), edges: clone(edges), automation, modulators };
}

const isEffect = (n: GraphNode) => !!NODE_TYPES[n.type]?.primaryInput || typeof n.data.fx === 'string';
const primaryPort = (n: GraphNode) => NODE_TYPES[n.type]?.primaryInput ?? (n.type === 'shader' ? 'iChannel0' : undefined);

/**
 * Paste into a scene. 'link' shares settings with the originals (and every other linked copy); the source
 * nodes get the link id too (pass the project so they can be tagged). Image effects whose main input isn't
 * fed by the pasted nodes go on top of the scene's chain (just before Output); 3D objects go into the scene's
 * Render 3D. Returns the new node ids.
 */
export function pasteNodes(project: Project, scene: Scene, clip: NodeClipboard, mode: 'copy' | 'link'): string[] {
  // link ids: reuse an existing one, otherwise create one and tag the originals
  const linkFor = new Map<string, string>();
  if (mode === 'link') {
    const src = project.scenes.find((s) => s.id === clip.fromSceneId);
    for (const n of clip.nodes) {
      let id = linkIdOf(n);
      const orig = src?.graph.nodes.find((x) => x.id === n.id);
      if (!id) id = (orig && linkIdOf(orig)) ?? newId('link');
      if (orig && !linkIdOf(orig)) orig.data.linkId = id;
      n.data.linkId = id; // later pastes of this clipboard join the same link
      linkFor.set(n.id, id);
    }
  }
  const ids = new Map<string, string>();
  const g = scene.graph;
  const sameScene = scene.id === clip.fromSceneId;
  for (const n of clip.nodes) {
    const copy = clone(n);
    copy.id = newId('node');
    if (mode === 'link') copy.data.linkId = linkFor.get(n.id);
    else delete copy.data.linkId;
    if (copy.pos) copy.pos = [copy.pos[0] + (sameScene ? 40 : 0), copy.pos[1] + (sameScene ? 40 : 0)];
    ids.set(n.id, copy.id);
    g.nodes.push(copy);
  }
  for (const e of clip.edges) g.edges.push({ ...clone(e), id: newId('edge'), from: ids.get(e.from)!, to: ids.get(e.to)! });
  for (const [k, v] of Object.entries(clip.automation)) {
    const [n, ...rest] = k.split('/');
    project.automation[[scene.id, ids.get(n) ?? n, ...rest].join('/')] = clone(v);
  }
  if (Object.keys(clip.modulators).length) {
    project.modulators ??= {};
    for (const [k, v] of Object.entries(clip.modulators)) {
      const [n, ...rest] = k.split('/');
      project.modulators[[scene.id, ids.get(n) ?? n, ...rest].join('/')] = clone(v);
    }
  }

  // wire the pasted "top" nodes (outputs not used by other pasted nodes) into the scene
  const fedInside = new Set(clip.edges.map((e) => `${e.to}|${e.toPort}`));
  const usedInside = new Set(clip.edges.map((e) => e.from));
  for (const n of clip.nodes) {
    if (usedInside.has(n.id)) continue;
    const nid = ids.get(n.id)!;
    const outs = NODE_TYPES[n.type]?.outputs ?? {};
    const port = primaryPort(n);
    if (outs.image && isEffect(n) && port && !fedInside.has(`${n.id}|${port}`)) {
      const out = outputNode(scene);
      if (!out) continue;
      const current = g.edges.find((e) => e.to === out.id && e.toPort === 'image');
      if (current) connect(scene, current.from, current.fromPort, nid, port);
      connect(scene, nid, 'image', out.id, 'image');
    } else if (outs.object) {
      const r3d = ensureRender3D(scene);
      connect(scene, nid, 'object', r3d.id, 'objects');
    }
  }
  return [...ids.values()];
}

/** Every node sharing this link id, across all scenes. */
export function linkedNodes(project: Project, linkId: string): { node: GraphNode; sceneId: string }[] {
  const out: { node: GraphNode; sceneId: string }[] = [];
  for (const s of project.scenes) for (const n of s.graph.nodes) if (linkIdOf(n) === linkId) out.push({ node: n, sceneId: s.id });
  return out;
}

const modsOf = (p: Project, sceneId: string, nodeId: string) => {
  const prefix = `${sceneId}/${nodeId}/`;
  return Object.entries(p.modulators ?? {}).filter(([k]) => k.startsWith(prefix));
};

/**
 * After an edit: linked nodes whose settings changed push them to their siblings. `next` is the edited
 * project (mutable draft), `prev` the project before the edit, `after` the finalised edited project (for
 * change detection by identity).
 */
export function syncLinked(next: Project, prev: Project, after: Project): boolean {
  const prevNodes = new Map<string, GraphNode>();
  for (const s of prev.scenes) for (const n of s.graph.nodes) prevNodes.set(n.id, n);
  const sources = new Map<string, { node: GraphNode; sceneId: string; mods: boolean }>();
  for (const s of after.scenes) {
    for (const n of s.graph.nodes) {
      const link = linkIdOf(n);
      if (!link || sources.has(link)) continue;
      const before = prevNodes.get(n.id);
      if (!before) continue;
      const settings = before.params !== n.params || before.data !== n.data;
      const mods = after.modulators !== prev.modulators && JSON.stringify(modsOf(after, s.id, n.id).map(([k, v]) => [k.slice(s.id.length + n.id.length + 2), v])) !== JSON.stringify(modsOf(prev, s.id, n.id).map(([k, v]) => [k.slice(s.id.length + n.id.length + 2), v]));
      if (settings || mods) sources.set(link, { node: n, sceneId: s.id, mods });
    }
  }
  if (!sources.size) return false;
  for (const [link, src] of sources) {
    const srcMods = modsOf(after, src.sceneId, src.node.id).map(([k, v]) => [k.slice(src.sceneId.length + src.node.id.length + 2), v] as const);
    for (const s of next.scenes) {
      for (const n of s.graph.nodes) {
        if (n.id === src.node.id || linkIdOf(n) !== link) continue;
        n.params = clone(src.node.params);
        n.data = { ...clone(src.node.data), linkId: link };
        if (src.mods) {
          next.modulators ??= {};
          for (const [k] of modsOf(next, s.id, n.id)) delete next.modulators[k];
          for (const [rel, v] of srcMods) next.modulators[`${s.id}/${n.id}/${rel}`] = clone(v);
        }
      }
    }
  }
  return true;
}

/** Stop a node sharing settings (the last remaining member of a link is unlinked too). */
export function unlinkNode(project: Project, nodeId: string): void {
  for (const s of project.scenes) {
    const n = s.graph.nodes.find((x) => x.id === nodeId);
    const link = n && linkIdOf(n);
    if (!n || !link) continue;
    delete n.data.linkId;
    const rest = linkedNodes(project, link);
    if (rest.length === 1) delete rest[0].node.data.linkId;
  }
}
