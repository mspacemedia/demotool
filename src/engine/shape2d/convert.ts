// "Convert to path": replace a Rectangle, Ellipse, Polygon, Star or Line with a Path 2D of the same outline,
// so its points can be edited one by one. The transform and style (and their keyframes) carry over.
import { makeNode } from '../graph/ops';
import { paramSpecs } from '../graph/graph';
import type { Project, Scene } from '../project';
import { ellipseBezier, polylineToBezier } from './bezier';
import { primitivePaths } from './nodes';

export const CONVERTIBLE = new Set(['rect2d', 'ellipse2d', 'polygon2d', 'star2d', 'line2d']);

/** Whether the node's current outline is one path (an ellipse with a hole is two). */
export function canConvert(type: string, params: Record<string, number[]>): boolean {
  if (!CONVERTIBLE.has(type)) return false;
  return (primitivePaths(type, params)?.paths.length ?? 0) === 1;
}

/** Swap the node for a Path 2D in place (same id for the wires); returns false when it can't. Mutates. */
export function convertToPath(p: Project, scene: Scene, nodeId: string): boolean {
  const old = scene.graph.nodes.find((n) => n.id === nodeId);
  if (!old || !canConvert(old.type, old.params)) return false;
  const out = primitivePaths(old.type, old.params)!.paths[0];
  const full = old.type === 'ellipse2d' && (old.params.innerRadius?.[0] ?? 0) === 0 && Math.abs((old.params.endAngle?.[0] ?? 360) - (old.params.startAngle?.[0] ?? 0)) >= 360;
  const { points, modes } = full
    ? { points: ellipseBezier(old.params.radius2?.[0] ?? 100, old.params.radius2?.[1] ?? 100), modes: [1, 1, 1, 1] }
    : polylineToBezier(out.pts, out.closed, 0.75);
  const node = makeNode('path2d', { name: old.name, pos: old.pos, data: { pointCount: points.length, pointModes: modes } });
  node.id = old.id;
  const r = (v: number) => Math.round(v * 100) / 100;
  points.forEach((q, i) => {
    node.params[`pt${i + 1}`] = q.a.map(r);
    node.params[`hin${i + 1}`] = q.hin.map(r);
    node.params[`hout${i + 1}`] = q.hout.map(r);
  });
  node.params.closed = [out.closed ? 1 : 0];
  // the look and place carry over (same param names); keys of params the Path doesn't have go
  const names = new Set(paramSpecs(node).map((s) => s.name));
  for (const [k, v] of Object.entries(old.params)) if (names.has(k) && !/^(pt|hin|hout)\d/.test(k) && k !== 'closed') node.params[k] = v;
  const pre = `${scene.id}/${old.id}/`;
  for (const store of [p.automation, p.modulators ?? {}] as Record<string, unknown>[]) {
    for (const key of Object.keys(store)) if (key.startsWith(pre) && !names.has(key.slice(pre.length).split('/')[0])) delete store[key];
  }
  scene.graph.nodes[scene.graph.nodes.indexOf(old)] = node;
  return true;
}
