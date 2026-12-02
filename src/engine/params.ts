import { evalCurve } from './curves';
import { modValue, type ModContext } from './modulation';
import { paramPath, type GraphNode, type Project, type ParamValues } from './project';

/**
 * Resolve the effective param values of a node at global time t.
 * Per component: base = automation curve if any, else the stored constant;
 * then + modulator (music / beat) when a modulation context is given.
 */
export function resolveParams(project: Project, sceneId: string, node: GraphNode, t: number, mod?: ModContext): ParamValues {
  const out: ParamValues = {};
  const mods = project.modulators;
  for (const [name, value] of Object.entries(node.params)) {
    const resolved = value.slice();
    for (let c = 0; c < resolved.length; c++) {
      const path = paramPath(sceneId, node.id, name, c);
      const curve = project.automation[path];
      if (curve && curve.keys.length) resolved[c] = evalCurve(curve, t);
      const m = mod && mods?.[path];
      if (m) resolved[c] += modValue(m, mod);
    }
    out[name] = resolved;
  }
  return out;
}
