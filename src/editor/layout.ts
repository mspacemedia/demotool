// The Create workspace's dock layout: the default arrangement, reopening closed panels, and reset.
import type { AddPanelOptions, DockviewApi } from 'dockview-react';

export interface PanelDef {
  id: string;
  title: string;
}

/** Every panel, in View-menu order. The id is also the component name. */
export const PANELS: PanelDef[] = [
  { id: 'viewport', title: 'Viewport' },
  { id: 'shader', title: 'Shader' },
  { id: 'graph', title: 'Graph' },
  { id: 'timeline', title: 'Timeline' },
  { id: 'curves', title: 'Curves' },
  { id: 'inspector', title: 'Inspector' },
  { id: 'scenes', title: 'Scenes' },
  { id: 'outliner', title: 'Outliner' },
  { id: 'assets', title: 'Assets' },
];

let api: DockviewApi | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Re-render when panels open or close. */
export function onLayoutChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function setDockApi(a: DockviewApi): void {
  api = a;
  a.onDidAddPanel(notify);
  a.onDidRemovePanel(notify);
  buildDefault(a);
}

export function isOpen(id: string): boolean {
  return !!api?.getPanel(id);
}

const title = (id: string) => PANELS.find((p) => p.id === id)?.title ?? id;

function buildDefault(a: DockviewApi): void {
  // top row: Viewport | Shader+Graph tabs; below them Timeline and Curves; a full-height Inspector/Scene/Assets column on the right
  const add = (id: string, position?: AddPanelOptions['position']) => a.addPanel({ id, component: id, title: title(id), ...(position ? { position } : {}) });
  add('viewport');
  add('timeline', { referencePanel: 'viewport', direction: 'below' });
  add('curves', { referencePanel: 'timeline', direction: 'below' });
  add('shader', { referencePanel: 'viewport', direction: 'right' });
  add('graph', { referencePanel: 'shader', direction: 'within' });
  add('inspector', { direction: 'right' });
  add('scenes', { referencePanel: 'inspector', direction: 'within' });
  add('outliner', { referencePanel: 'inspector', direction: 'within' });
  add('assets', { referencePanel: 'inspector', direction: 'within' });
  a.getPanel('graph')?.api.setActive();
  a.getPanel('inspector')?.api.setActive();
  // explicit sizes for every row/column, otherwise dockview hands the leftover space to the last-touched group
  const h = Math.max(500, window.innerHeight - 44);
  const w = window.innerWidth;
  a.getPanel('inspector')?.group.api.setSize({ width: Math.max(320, Math.round(w * 0.17)) });
  a.getPanel('viewport')?.group.api.setSize({ height: Math.round(h * 0.57), width: Math.round(w * 0.41) });
  a.getPanel('timeline')?.group.api.setSize({ height: Math.round(h * 0.3) });
  a.getPanel('curves')?.group.api.setSize({ height: Math.round(h * 0.13) });
}

/** Where a reopened panel goes: as a tab next to its usual neighbours, or else on its usual side. */
const HOME: Record<string, { tabWith: string[]; fallback: AddPanelOptions['position'] }> = {
  viewport: { tabWith: [], fallback: { direction: 'left' } },
  shader: { tabWith: ['graph'], fallback: { direction: 'right' } },
  graph: { tabWith: ['shader'], fallback: { direction: 'right' } },
  timeline: { tabWith: [], fallback: { direction: 'below' } },
  curves: { tabWith: [], fallback: { direction: 'below' } },
  inspector: { tabWith: ['scenes', 'outliner', 'assets'], fallback: { direction: 'right' } },
  scenes: { tabWith: ['inspector', 'outliner', 'assets'], fallback: { direction: 'right' } },
  outliner: { tabWith: ['inspector', 'scenes', 'assets'], fallback: { direction: 'right' } },
  assets: { tabWith: ['inspector', 'scenes', 'outliner'], fallback: { direction: 'right' } },
};

/** Bring a panel to the front, reopening it if it was closed. */
export function showPanel(id: string): void {
  if (!api) return;
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const home = HOME[id];
  const near = home?.tabWith.find((n) => api!.getPanel(n));
  let position: AddPanelOptions['position'] = near ? { referencePanel: near, direction: 'within' } : home?.fallback;
  // timeline / curves open under the viewport when it is there
  if (!near && (id === 'timeline' || id === 'curves')) {
    const ref = id === 'curves' && api.getPanel('timeline') ? 'timeline' : api.getPanel('viewport') ? 'viewport' : undefined;
    if (ref) position = { referencePanel: ref, direction: 'below' };
  }
  api.addPanel({ id, component: id, title: title(id), ...(position ? { position } : {}) });
  api.getPanel(id)?.api.setActive();
}

/** Close a panel (the View menu toggles). */
export function hidePanel(id: string): void {
  const p = api?.getPanel(id);
  if (p) api!.removePanel(p);
}

/** Back to the default arrangement, with every panel open. */
export function resetLayout(): void {
  if (!api) return;
  api.clear();
  buildDefault(api);
  notify();
}
