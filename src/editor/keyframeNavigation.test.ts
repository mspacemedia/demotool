import { describe, expect, it } from 'vitest';
import { MASTER_SCOPE, paramPath } from '../engine/project';
import { defaultProject } from '../engine/templates';
import { findKeyframeNeighbors } from './keyframeNavigation';

function fixture() {
  const project = defaultProject();
  const scene = project.scenes[0];
  const node = scene.graph.nodes[0];
  const key = (t: number) => ({ t, v: 0, interp: 'linear' as const });
  const a = paramPath(scene.id, node.id, 'a', 0);
  const b = paramPath(scene.id, node.id, 'b', 0);
  project.timeline.clips = [
    { id: 'trimmed', sceneId: scene.id, start: 10, duration: 5, track: 0, offset: 2 },
    { id: 'repeat', sceneId: scene.id, start: 20, duration: 5, track: 0 },
  ];
  project.automation = {
    [a]: { keys: [1, 2, 4, 7, 9].map(key) },
    [b]: { keys: [4, 5].map(key) },
    [paramPath(scene.id, 'another', 'a', 0)]: { keys: [3].map(key) },
    [paramPath(MASTER_SCOPE, 'audio', 'volume', 0)]: { keys: [1, 12, 14].map(key) },
  };
  return { project, scope: scene.id, nodeId: node.id, a, b };
}

describe('keyframe navigation', () => {
  it('skips the current key and uses the in-point on a trimmed clip', () => {
    const { project, scope, nodeId } = fixture();
    expect(findKeyframeNeighbors(project, 12, scope, { nodeId })).toEqual({ previous: 10, next: 13 });
    expect(findKeyframeNeighbors(project, 10, scope, { nodeId })).toEqual({ previous: null, next: 12 });
    expect(findKeyframeNeighbors(project, 15, scope, { nodeId })).toEqual({ previous: 13, next: null });
  });

  it('can navigate one curve, the displayed curves, or the entire scene', () => {
    const { project, scope, a, b } = fixture();
    expect(findKeyframeNeighbors(project, 12, scope, { paths: [a] })).toEqual({ previous: 10, next: 15 });
    expect(findKeyframeNeighbors(project, 12, scope, { paths: [a, b] })).toEqual({ previous: 10, next: 13 });
    expect(findKeyframeNeighbors(project, 10, scope)).toEqual({ previous: null, next: 11 });
  });

  it('uses the repeated clip under the playhead or a preferred clip when between clips', () => {
    const { project, scope, nodeId } = fixture();
    expect(findKeyframeNeighbors(project, 22, scope, { nodeId })).toEqual({ previous: 21, next: 24 });
    expect(findKeyframeNeighbors(project, 17, scope, { nodeId, clipId: 'repeat' })).toEqual({ previous: null, next: 21 });
  });

  it('keeps master keys on song time and respects the transport end', () => {
    const { project } = fixture();
    expect(findKeyframeNeighbors(project, 12, MASTER_SCOPE, { clipId: 'trimmed' })).toEqual({ previous: 1, next: 14 });
    expect(findKeyframeNeighbors(project, 12, MASTER_SCOPE, { end: 13 })).toEqual({ previous: 1, next: null });
  });
});
