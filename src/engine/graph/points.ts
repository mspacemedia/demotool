// Point lists: nodes whose control points are params, one (or a few) per point, so every point can be
// keyframed: the Spline (p1, p2, … in 3D) and the Path 2D (pt / hin / hout per point). The count lives in
// node.data.pointCount. Inserting or removing a point shifts the later points' values, keyframes and
// modulators along with them, so an animated path keeps its animation.
import type { GraphNode, Project } from '../project';

export interface PointListDef {
  /** param names of point i (0-based) */
  names: (i: number) => string[];
  min: number;
  max: number;
  /** count when the node has none stored */
  fallback: number;
}

export const POINT_LISTS: Record<string, PointListDef> = {
  spline: { names: (i) => [`p${i + 1}`], min: 2, max: 64, fallback: 4 },
  path2d: { names: (i) => [`pt${i + 1}`, `hin${i + 1}`, `hout${i + 1}`], min: 0, max: 256, fallback: 0 },
};

export function pointCount(node: { type: string; data: Record<string, unknown> }): number {
  const def = POINT_LISTS[node.type];
  if (!def) return 0;
  const raw = Math.round(Number(node.data.pointCount ?? def.fallback));
  return Math.max(def.min, Math.min(def.max, Number.isFinite(raw) ? raw : def.fallback));
}

/** Per-point editor data stored alongside (e.g. the Path 2D's handle modes): kept in step with the points. */
const PER_POINT_DATA = ['pointModes'];

function moveParam(p: Project, sceneId: string, node: GraphNode, from: string, to: string): void {
  if (from in node.params) node.params[to] = node.params[from];
  delete node.params[from];
  const pre = `${sceneId}/${node.id}/`;
  for (const store of [p.automation, p.modulators ?? {}] as Record<string, unknown>[]) {
    for (const key of Object.keys(store)) {
      if (!key.startsWith(`${pre}${from}/`)) continue;
      const c = key.slice(pre.length + from.length + 1);
      store[`${pre}${to}/${c}`] = store[key];
      delete store[key];
    }
  }
}

function dropParam(p: Project, sceneId: string, node: GraphNode, name: string): void {
  delete node.params[name];
  const pre = `${sceneId}/${node.id}/${name}/`;
  for (const store of [p.automation, p.modulators ?? {}] as Record<string, unknown>[]) {
    for (const key of Object.keys(store)) if (key.startsWith(pre)) delete store[key];
  }
}

/**
 * Insert a point at index `at` (0..count) with these values (by param name of the point, e.g. pt / hin / hout
 * for point `at`): later points move up one. Mutates the project (call inside an edit).
 */
export function insertPoint(p: Project, sceneId: string, node: GraphNode, at: number, values: number[][], modes?: number): boolean {
  const def = POINT_LISTS[node.type];
  if (!def) return false;
  const n = pointCount(node);
  if (n >= def.max) return false;
  at = Math.max(0, Math.min(n, at));
  for (let i = n - 1; i >= at; i--) {
    const from = def.names(i), to = def.names(i + 1);
    from.forEach((name, k) => moveParam(p, sceneId, node, name, to[k]));
  }
  def.names(at).forEach((name, k) => {
    dropParam(p, sceneId, node, name);
    node.params[name] = values[k]?.slice() ?? [0, 0];
  });
  node.data.pointCount = n + 1;
  for (const key of PER_POINT_DATA) {
    const arr = node.data[key];
    if (!Array.isArray(arr) && modes === undefined) continue;
    const list = Array.isArray(arr) ? [...arr] : [];
    while (list.length < n) list.push(0);
    list.splice(at, 0, modes ?? 0);
    node.data[key] = list;
  }
  return true;
}

/** Remove point `at`: later points move down one. */
export function removePoint(p: Project, sceneId: string, node: GraphNode, at: number): boolean {
  const def = POINT_LISTS[node.type];
  if (!def) return false;
  const n = pointCount(node);
  if (n <= def.min || at < 0 || at >= n) return false;
  for (const name of def.names(at)) dropParam(p, sceneId, node, name);
  for (let i = at + 1; i < n; i++) {
    const from = def.names(i), to = def.names(i - 1);
    from.forEach((name, k) => moveParam(p, sceneId, node, name, to[k]));
  }
  node.data.pointCount = n - 1;
  for (const key of PER_POINT_DATA) {
    const arr = node.data[key];
    if (Array.isArray(arr)) node.data[key] = arr.filter((_, i) => i !== at);
  }
  return true;
}

/** Reverse the order of the points (and swap in / out handles), keyframes included. */
export function reversePoints(p: Project, sceneId: string, node: GraphNode): void {
  const def = POINT_LISTS[node.type];
  if (!def) return;
  const n = pointCount(node);
  const tmp = (name: string) => `__rev_${name}`;
  for (let i = 0; i < n; i++) for (const name of def.names(i)) moveParam(p, sceneId, node, name, tmp(name));
  for (let i = 0; i < n; i++) {
    const from = def.names(i), to = def.names(n - 1 - i);
    // a Path 2D's in and out handles swap when the direction flips
    const order = from.length === 3 ? [0, 2, 1] : from.map((_, k) => k);
    from.forEach((name, k) => moveParam(p, sceneId, node, tmp(name), to[order[k]]));
  }
  for (const key of PER_POINT_DATA) {
    const arr = node.data[key];
    if (Array.isArray(arr)) node.data[key] = [...arr].reverse();
  }
}
