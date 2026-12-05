import { describe, expect, it } from 'vitest';
import { NODE_TYPES } from './graph/graph';
import { migrateProject } from './project';
import { STARTERS } from './starters';

describe('starter projects', () => {
  it.each(STARTERS.map((s) => [s.key, s] as const))('%s builds a valid, self-contained project', (_key, s) => {
    const p = s.build();
    expect(p.assets).toEqual([]);
    expect(p.meta.notes).toBeTruthy();
    // survives the same migration a saved project goes through
    const m = migrateProject(JSON.parse(JSON.stringify(p)));
    expect(m.scenes.length).toBe(p.scenes.length);
    for (const scene of m.scenes) {
      const ids = new Set(scene.graph.nodes.map((n) => n.id));
      for (const n of scene.graph.nodes) expect(NODE_TYPES[n.type], n.type).toBeDefined();
      for (const e of scene.graph.edges) {
        expect(ids.has(e.from)).toBe(true);
        expect(ids.has(e.to)).toBe(true);
      }
      // something reaches the output
      const out = scene.graph.nodes.find((n) => n.type === 'output')!;
      expect(scene.graph.edges.some((e) => e.to === out.id)).toBe(true);
    }
    for (const c of m.timeline.clips) expect(m.scenes.some((sc) => sc.id === c.sceneId)).toBe(true);
    for (const path of Object.keys(m.automation)) expect(m.scenes.some((sc) => path.startsWith(sc.id + '/'))).toBe(true);
  });
});
