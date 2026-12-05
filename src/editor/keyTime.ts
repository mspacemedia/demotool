// Scene params are keyed in scene-local time (keys move with their clip); master params in song time.
// These helpers convert between the playhead (song time) and a scope's key time.
import { clipTimeOffset, MASTER_SCOPE, referenceClip, type Project } from '../engine/project';
import { transport } from './runtime';
import { findNode, useEditor } from './store/store';
import { findKeyframeNeighbors, type KeyframeNeighbors } from './keyframeNavigation';
import { useView } from './store/view';

/** Song time = key time + this offset, for a param scope (scene id or master) around song time t. */
export function scopeTimeOffset(project: Project, scope: string, t: number, selectedClipId?: string | null): number {
  if (scope === MASTER_SCOPE) return 0;
  const clip = referenceClip(project, scope, t, selectedClipId);
  return clip ? clipTimeOffset(clip) : 0;
}

/** The playhead expressed in a scope's key time (for setting keys). */
export function keyTimeNow(scope: string): number {
  const st = useEditor.getState();
  const t = transport.time();
  return t - scopeTimeOffset(st.project, scope, t, st.selectedClipId);
}


/** The Curves panel scopes navigation to its visible curves. Other controls follow the selection. */
export function keyframeNeighbors(t: number, paths?: readonly string[]): KeyframeNeighbors {
  const state = useEditor.getState();
  const { project, selectedNodeId, selectedSceneId, selectedClipId } = state;
  const options = { clipId: selectedClipId, end: transport.duration };
  if (paths?.length) return findKeyframeNeighbors(project, t, paths[0].split('/')[0], { ...options, paths });
  const found = selectedNodeId ? findNode(project, selectedNodeId) : undefined;
  const scope = found?.sceneId ?? selectedSceneId;
  if (!scope) return { previous: null, next: null };
  if (found) {
    const nodeId = found.node.id;
    const prefix = scope + '/' + nodeId + '/';
    if (Object.keys(project.automation).some((name) => name.startsWith(prefix) && project.automation[name].keys.length)) {
      return findKeyframeNeighbors(project, t, scope, { ...options, nodeId });
    }
  }
  return findKeyframeNeighbors(project, t, scope, options);
}

export function seekKeyframe(direction: keyof KeyframeNeighbors, paths?: readonly string[]): boolean {
  const target = keyframeNeighbors(transport.time(), paths)[direction];
  if (target === null) return false;
  transport.pause();
  transport.seek(target);
  const view = useView.getState();
  const widths = [...document.querySelectorAll<HTMLElement>('.timeline, .curve-canvas')]
    .map((panel) => panel.clientWidth).filter((width) => width > 0);
  if (widths.length) {
    const width = Math.min(...widths);
    const x = (target - view.start) * view.pxPerSec;
    if (x < 0 || x > width - 12) view.setView({ start: target - (width * 0.1) / view.pxPerSec });
  }
  return true;
}
