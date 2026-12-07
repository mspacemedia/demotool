// Pure graph-editing operations on a scene (they mutate the scene they're given, so they work on immer drafts).
import { DEFAULT_DEFORM } from '../deformCode';
import { fxByKey, fxNodeData } from '../fx';
import { newId, type AssetRef, type GraphNode, type Scene } from '../project';
import { DEFORMABLE, inputEdges, isEffect, nodeById, NODE_TYPES, paramSpecs, primaryInput, syncParams } from './graph';

export function makeNode(type: string, opts: { name?: string; data?: Record<string, unknown>; pos?: [number, number] } = {}): GraphNode {
  const data: Record<string, unknown> = { ...opts.data };
  if (DEFORMABLE.has(type) && data.vertexCode === undefined) data.vertexCode = DEFAULT_DEFORM;
  if (type === 'text' && data.text === undefined) data.text = 'DEMO';
  if (type === 'text2d' && data.text === undefined) data.text = 'HELLO';
  if (type === 'textShape' && data.text === undefined) data.text = 'MOTION';
  // a new Path 2D starts as a gentle S-curve to edit (the pen tool makes its own points)
  if (type === 'path2d' && data.pointCount === undefined) (data.pointCount = 4), (data.pointModes = [1, 1, 1, 1]);
  if (type === 'scroller' && data.text === undefined) data.text = 'HELLO SCENE!   THIS IS A SINE SCROLLER MADE WITH DEMOTOOL...   GREETINGS TO EVERYONE AT THE PARTY!   ';
  const node: GraphNode = { id: newId('node'), type, name: opts.name, params: {}, data, pos: opts.pos };
  node.params = syncParams(paramSpecs(node), {});
  return node;
}

/** Connect from.fromPort -> to.toPort. Single-input ports lose their previous edge. */
export function connect(scene: Scene, from: string, fromPort: string, to: string, toPort: string): void {
  const g = scene.graph;
  const toNode = nodeById(g, to);
  const multi = toNode ? NODE_TYPES[toNode.type]?.inputs[toPort]?.multi : false;
  if (!multi) g.edges = g.edges.filter((e) => !(e.to === to && e.toPort === toPort));
  if (g.edges.some((e) => e.from === from && e.fromPort === fromPort && e.to === to && e.toPort === toPort)) return;
  g.edges.push({ id: newId('edge'), from, fromPort, to, toPort });
}

export function outputNode(scene: Scene): GraphNode | undefined {
  return scene.graph.nodes.find((n) => n.type === 'output');
}

function ensureOutput(scene: Scene): GraphNode {
  let out = outputNode(scene);
  if (!out) {
    out = makeNode('output');
    scene.graph.nodes.push(out);
  }
  return out;
}

/** The effect chain feeding Output, in the order effects are applied, plus the image source underneath. */
export function effectChain(scene: Scene): { source: GraphNode | undefined; chain: GraphNode[] } {
  const g = scene.graph;
  const out = outputNode(scene);
  const chain: GraphNode[] = [];
  let edge = out ? inputEdges(g, out.id, 'image')[0] : undefined;
  let cur = edge ? nodeById(g, edge.from) : undefined;
  const seen = new Set<string>();
  while (cur && isEffect(cur) && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    const port = primaryInput(cur);
    edge = port ? inputEdges(g, cur.id, port)[0] : undefined;
    cur = edge ? nodeById(g, edge.from) : undefined;
  }
  return { source: cur, chain };
}

/** Rewire source -> chain[0] -> ... -> Output. */
function wireChain(scene: Scene, source: GraphNode | undefined, chain: GraphNode[]): void {
  const g = scene.graph;
  const out = ensureOutput(scene);
  const chainIds = new Set(chain.map((n) => n.id));
  g.edges = g.edges.filter((e) => {
    if (e.to === out.id && e.toPort === 'image') return false;
    const to = nodeById(g, e.to);
    return !(to && chainIds.has(to.id) && e.toPort === primaryInput(to));
  });
  let prev = source;
  for (const fx of chain) {
    if (prev) connect(scene, prev.id, 'image', fx.id, primaryInput(fx)!);
    prev = fx;
  }
  if (prev) connect(scene, prev.id, 'image', out.id, 'image');
}

/** Add an effect at the end of the chain (just before Output). */
export function insertEffect(scene: Scene, fxKey: string, assets: AssetRef[] = []): GraphNode {
  const def = fxByKey(fxKey);
  if (!def) throw new Error(`Unknown effect ${fxKey}`);
  const { source, chain } = effectChain(scene);
  const node = def.nodeType
    ? makeNode(def.nodeType, { name: def.label })
    : makeNode('shader', { name: def.label, data: fxNodeData(def, assets) });
  for (const [k, v] of Object.entries(def.params ?? {})) node.params[k] = [...v];
  scene.graph.nodes.push(node);
  wireChain(scene, source, [...chain, node]);
  // depth effects read a Render 3D's extra outputs: the chain's own source, else the scene's first Render 3D
  if (def.passes) {
    const r3d = source?.type === 'render3d' ? source : scene.graph.nodes.find((n) => n.type === 'render3d');
    if (r3d) for (const [toPort, fromPort] of Object.entries(def.passes)) connect(scene, r3d.id, fromPort, node.id, toPort);
  }
  return node;
}

export function moveEffect(scene: Scene, nodeId: string, dir: -1 | 1): void {
  const { source, chain } = effectChain(scene);
  const i = chain.findIndex((n) => n.id === nodeId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= chain.length) return;
  [chain[i], chain[j]] = [chain[j], chain[i]];
  wireChain(scene, source, chain);
}

/** Remove a node; effects are spliced out of the chain so the image keeps flowing. */
export function removeNode(scene: Scene, nodeId: string): void {
  const g = scene.graph;
  const node = nodeById(g, nodeId);
  if (!node || node.type === 'output') return;
  const { source, chain } = effectChain(scene);
  const inChain = chain.some((n) => n.id === nodeId);
  g.nodes = g.nodes.filter((n) => n.id !== nodeId);
  g.edges = g.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
  if (inChain) wireChain(scene, source, chain.filter((n) => n.id !== nodeId));
}

/**
 * Make sure the scene renders 3D: adds Render 3D + camera + key/fill lights. Render 3D becomes the chain's
 * source and whatever was there before (e.g. a shader) becomes its background.
 */
export function ensureRender3D(scene: Scene): GraphNode {
  const existing = scene.graph.nodes.find((n) => n.type === 'render3d');
  if (existing) return existing;
  const { source, chain } = effectChain(scene);
  const r3d = makeNode('render3d');
  const cam = makeNode('camera');
  const key = makeNode('light', { name: 'Key light' });
  const fill = makeNode('light', { name: 'Fill light' });
  fill.params.lightType = [4];
  fill.params.intensity = [0.6];
  scene.graph.nodes.push(r3d, cam, key, fill);
  connect(scene, cam.id, 'camera', r3d.id, 'camera');
  connect(scene, key.id, 'object', r3d.id, 'objects');
  connect(scene, fill.id, 'object', r3d.id, 'objects');
  if (source) connect(scene, source.id, 'image', r3d.id, 'background');
  wireChain(scene, r3d, chain);
  return r3d;
}

/**
 * Make sure the scene renders 2D shapes: adds a Render 2D that becomes the chain's source; whatever was there
 * before (e.g. a shader) becomes its background.
 */
export function ensureRender2D(scene: Scene): GraphNode {
  const existing = scene.graph.nodes.find((n) => n.type === 'render2d');
  if (existing) return existing;
  const { source, chain } = effectChain(scene);
  const r2d = makeNode('render2d');
  scene.graph.nodes.push(r2d);
  if (source) connect(scene, source.id, 'image', r2d.id, 'background');
  wireChain(scene, r2d, chain);
  return r2d;
}

/** Add a 2D shape node wired into the scene's Render 2D. */
export function addShape2D(scene: Scene, type: string, data: Record<string, unknown> = {}, name?: string): GraphNode {
  const r2d = ensureRender2D(scene);
  const node = makeNode(type, { data, name });
  scene.graph.nodes.push(node);
  connect(scene, node.id, 'shape', r2d.id, 'shapes');
  return node;
}

/** Put 2D shapes into a new Group / Duplicator, which takes the place of the first one's wires. */
export function wrapShapes(scene: Scene, type: 'group2d' | 'duplicator', shapeIds: string[], params: Record<string, number[]> = {}): GraphNode {
  const g = scene.graph;
  const node = makeNode(type);
  Object.assign(node.params, params);
  g.nodes.push(node);
  const outs = g.edges.filter((e) => e.from === shapeIds[0] && e.fromPort === 'shape');
  g.edges = g.edges.filter((e) => !(shapeIds.includes(e.from) && e.fromPort === 'shape'));
  for (const e of outs) connect(scene, node.id, 'shape', e.to, e.toPort);
  if (!outs.length) connect(scene, node.id, 'shape', ensureRender2D(scene).id, 'shapes');
  for (const id of shapeIds) connect(scene, id, 'shape', node.id, 'shapes');
  return node;
}

export type ObjectType = 'mesh' | 'text' | 'model' | 'light' | 'particles';

/** Add a 3D object (mesh, text, model, light, particle emitter) wired into the scene's Render 3D. */
export function addObject(scene: Scene, type: ObjectType, data: Record<string, unknown> = {}, name?: string): GraphNode {
  const r3d = ensureRender3D(scene);
  const node = makeNode(type, { data, name }); // no pos: the graph view lays it out until moved
  scene.graph.nodes.push(node);
  connect(scene, node.id, 'object', r3d.id, 'objects');
  return node;
}

/**
 * Put an object into a new Array node: object -> Array -> (wherever the object went before).
 * The object itself is no longer drawn on its own; the Array draws its copies.
 */
export function wrapInArray(scene: Scene, objectId: string): GraphNode | null {
  const g = scene.graph;
  const obj = nodeById(g, objectId);
  if (!obj || NODE_TYPES[obj.type]?.outputs.object !== 'object' || obj.type === 'light') return null;
  const arr = makeNode('array', { name: `${obj.name ?? NODE_TYPES[obj.type].label} array` });
  g.nodes.push(arr);
  const outs = g.edges.filter((e) => e.from === objectId && e.fromPort === 'object');
  g.edges = g.edges.filter((e) => !outs.includes(e));
  for (const e of outs) connect(scene, arr.id, 'object', e.to, e.toPort);
  if (!outs.length) connect(scene, arr.id, 'object', ensureRender3D(scene).id, 'objects');
  connect(scene, objectId, 'object', arr.id, 'object');
  // physics moves to the copies: each one becomes its own body
  if ((obj.params.body?.[0] ?? 0) > 0) {
    for (const k of ['body', 'collider', 'mass', 'bounce', 'friction', 'velocity', 'spinVelocity', 'push', 'damping']) {
      if (obj.params[k] && arr.params[k]) arr.params[k] = obj.params[k].slice();
    }
    obj.params.body = [0];
  }
  return arr;
}

/** Is from.fromPort -> to.toPort a type-compatible connection? */
export function canConnect(scene: Scene, from: string, fromPort: string, to: string, toPort: string): boolean {
  if (from === to) return false;
  const a = nodeById(scene.graph, from);
  const b = nodeById(scene.graph, to);
  if (!a || !b) return false;
  const out = NODE_TYPES[a.type]?.outputs[fromPort];
  const inp = NODE_TYPES[b.type]?.inputs[toPort];
  return !!out && !!inp && out === inp.type;
}

/**
 * Layered layout flowing left -> right into Output: x by distance from Output, y stacked within a layer.
 * With onlyMissing, nodes that already have a position keep it.
 */
export function autoLayout(scene: Scene, onlyMissing = false): void {
  const g = scene.graph;
  const depth = new Map<string, number>();
  const out = outputNode(scene);
  const queue: [string, number][] = out ? [[out.id, 0]] : [];
  while (queue.length) {
    const [id, d] = queue.shift()!;
    if ((depth.get(id) ?? -1) >= d || d > g.nodes.length) continue;
    depth.set(id, d);
    for (const e of g.edges) if (e.to === id) queue.push([e.from, d + 1]);
  }
  const maxD = Math.max(0, ...depth.values());
  const rows = new Map<number, number>();
  for (const n of g.nodes) {
    const d = depth.get(n.id) ?? maxD + 1; // unconnected nodes go far left
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    if (onlyMissing && n.pos) continue;
    n.pos = [(maxD + 1 - d) * 240, row * 130];
  }
}

/** Objects wired into a Render 3D node (in edge order). */
export function renderObjects(scene: Scene, r3dId: string): GraphNode[] {
  return inputEdges(scene.graph, r3dId, 'objects')
    .map((e) => nodeById(scene.graph, e.from))
    .filter((n): n is GraphNode => !!n);
}
