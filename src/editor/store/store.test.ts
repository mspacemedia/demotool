import { describe, expect, it } from 'vitest';
import { defaultProject } from '../../engine/templates';
import { beginGesture, endGesture, useEditor } from './store';

const st = () => useEditor.getState();

describe('undo history', () => {
  it('undoes, redoes and coalesces repeated edits of the same thing', () => {
    st().setProject(defaultProject());
    expect(st().canUndo).toBe(false);
    st().setBeat({ bpm: 130 });
    st().setBeat({ bpm: 131 }); // same label within the window -> one step
    st().setMeta({ title: 'X' });
    expect(st().project.bpm).toBe(131);
    st().undo();
    expect(st().project.meta.title).not.toBe('X');
    expect(st().project.bpm).toBe(131);
    st().undo();
    expect(st().project.bpm).toBe(120);
    expect(st().canUndo).toBe(false);
    st().redo();
    expect(st().project.bpm).toBe(131);
    st().redo();
    expect(st().project.meta.title).toBe('X');
  });

  it('groups a gesture (drag) into one step and a new edit clears redo', () => {
    st().setProject(defaultProject());
    const clip = st().project.timeline.clips[0];
    beginGesture();
    for (let i = 1; i <= 10; i++) st().updateClip(clip.id, { start: i });
    endGesture();
    st().deleteClip(clip.id);
    st().undo();
    expect(st().project.timeline.clips.find((c) => c.id === clip.id)?.start).toBe(10);
    st().undo();
    expect(st().project.timeline.clips.find((c) => c.id === clip.id)?.start).toBe(0);
    expect(st().canRedo).toBe(true);
    st().setBeat({ beatOffset: 0.5 });
    expect(st().canRedo).toBe(false);
  });

  it('no-op edits do not create history', () => {
    st().setProject(defaultProject());
    st().updateClip('missing', { start: 3 });
    expect(st().canUndo).toBe(false);
  });

  it('resetParams restores defaults and clears keys + modulators, as one undo step', () => {
    st().setProject(defaultProject());
    const scene = st().project.scenes[0];
    const node = scene.graph.nodes[0];
    st().setParam(node.id, 'speed', [7], 0);
    st().toggleKey(scene.id, node.id, 'glow', 1, [3]);
    st().setModulator([`${scene.id}/${node.id}/glow/0`], { source: 'bass', amount: 2 });
    st().resetParams(node.id, ['glow']);
    let n = st().project.scenes[0].graph.nodes[0];
    expect(n.params.glow).toEqual([1]);
    expect(n.params.speed).toEqual([7]); // untouched
    expect(st().project.automation[`${scene.id}/${node.id}/glow/0`]).toBeUndefined();
    expect(st().project.modulators?.[`${scene.id}/${node.id}/glow/0`]).toBeUndefined();
    st().resetParams(node.id);
    n = st().project.scenes[0].graph.nodes[0];
    expect(n.params.speed).toEqual([2]);
    st().undo();
    expect(st().project.scenes[0].graph.nodes[0].params.speed).toEqual([7]);
  });

  it('automation on master nodes keys under the master scope', () => {
    st().setProject(defaultProject());
    st().toggleKey('master', 'audio', 'volume', 2, [0.5]);
    expect(st().project.automation['master/audio/volume/0'].keys).toEqual([{ t: 2, v: 0.5, interp: 'smooth' }]);
    st().setParam('audio', 'volume', [0.8], 2); // auto-key on an animated param
    expect(st().project.automation['master/audio/volume/0'].keys[0].v).toBe(0.8);
  });
});

describe('audio clips', () => {
  it('places overlapping clips on the next free audio track, as one undo step each', () => {
    st().setProject(defaultProject());
    st().addAudioClip('a', 0, 60);
    st().addAudioClip('b', 50, 30);
    st().addAudioClip('c', 90, 10);
    const tracks = st().project.audioClips.map((c) => [c.assetId, c.track]);
    expect(tracks).toEqual([['a', 0], ['b', 1], ['c', 0]]);
    expect(st().project.duration).toBe(100);
    st().undo();
    expect(st().project.audioClips).toHaveLength(2);
  });
});
