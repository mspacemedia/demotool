import { clipTimeOffset, MASTER_SCOPE, referenceClip, type Project } from '../engine/project';

const EPSILON = 1e-6;

export interface KeyframeNeighbors {
  previous: number | null;
  next: number | null;
}

/** Match the scene clock used by the Timeline and Curves, including a clip's in-point. */
export function findKeyframeNeighbors(
  project: Project,
  time: number,
  scope: string,
  options: { clipId?: string | null; nodeId?: string; paths?: readonly string[]; end?: number } = {},
): KeyframeNeighbors {
  const clip = scope === MASTER_SCOPE ? undefined : referenceClip(project, scope, time, options.clipId);
  const offset = clip ? clipTimeOffset(clip) : 0;
  const start = Math.max(0, clip?.start ?? 0);
  const end = Math.min(options.end ?? project.duration, clip ? clip.start + clip.duration : Infinity);
  const prefix = options.nodeId ? scope + '/' + options.nodeId + '/' : scope + '/';
  const curves = options.paths
    ? options.paths.map((path) => project.automation[path])
    : Object.entries(project.automation).filter(([path]) => path.startsWith(prefix)).map(([, curve]) => curve);

  let previous: number | null = null;
  let next: number | null = null;
  for (const curve of curves) {
    for (const key of curve?.keys ?? []) {
      const songTime = key.t + offset;
      if (!Number.isFinite(songTime) || songTime < start - EPSILON || songTime > end + EPSILON) continue;
      const target = Math.max(start, Math.min(end, songTime));
      if (target < time - EPSILON && (previous === null || target > previous)) previous = target;
      if (target > time + EPSILON && (next === null || target < next)) next = target;
    }
  }
  return { previous, next };
}

export function keyframeDirection(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>): keyof KeyframeNeighbors | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return null;
  if (event.code === 'BracketLeft') return 'previous';
  if (event.code === 'BracketRight') return 'next';
  return null;
}
