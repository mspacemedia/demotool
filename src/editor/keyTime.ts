// Scene params are keyed in scene-local time (keys move with their clip); master params in song time.
// These helpers convert between the playhead (song time) and a scope's key time.
import { clipTimeOffset, MASTER_SCOPE, referenceClip, type Project } from '../engine/project';
import { transport } from './runtime';
import { useEditor } from './store/store';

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
