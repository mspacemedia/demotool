import { describe, expect, it } from 'vitest';
import { makeNode } from '../../engine/graph/ops';
import { migrateProject, paramPath } from '../../engine/project';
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

  it('applies edits across component curves in one undo step', () => {
    const project = defaultProject();
    const scene = project.scenes[0];
    const node = scene.graph.nodes[0];
    const x = paramPath(scene.id, node.id, 'blockSize', 0);
    const y = paramPath(scene.id, node.id, 'blockSize', 1);
    st().setProject(project);
    st().toggleKey(scene.id, node.id, 'blockSize', 1, [2, 3, 4]);
    const before = st().project.automation;
    st().setCurves({
      [x]: { keys: [{ ...before[x].keys[0], interp: 'ramp' }] },
      [y]: { keys: [{ ...before[y].keys[0], interp: 'ramp' }] },
    });
    expect(st().project.automation[x].keys[0].interp).toBe('ramp');
    expect(st().project.automation[y].keys[0].interp).toBe('ramp');
    st().undo();
    expect(st().project.automation).toEqual(before);
    st().redo();
    expect(st().project.automation[y].keys[0].interp).toBe('ramp');
  });
});

describe('clip blend modes', () => {
  it('keeps a clip blend mode across editing and save/reload', () => {
    st().setProject(defaultProject());
    const id = st().project.timeline.clips[0].id;
    st().updateClip(id, { blendMode: 'alpha' });
    expect(st().project.timeline.clips[0].blendMode).toBe('alpha');
    st().undo();
    expect(st().project.timeline.clips[0].blendMode).toBeUndefined();
    st().redo();
    st().updateClip(id, { start: 5, offset: 0.2 });
    const saved = migrateProject(JSON.parse(JSON.stringify(st().project)));
    expect(saved.timeline.clips[0]).toMatchObject({ id, start: 5, offset: 0.2, blendMode: 'alpha' });
  });
});

describe('copying parameter values at the playhead', () => {
  it('samples source keys, pastes compatible values at another time and undoes the paste together', () => {
    const project = defaultProject();
    const [sourceScene, targetScene] = project.scenes;
    const source = makeNode('model', { data: { clipNames: ['Walk'] } });
    const target = makeNode('model', { data: { clipNames: ['Spin'] } });
    sourceScene.graph.nodes.push(source);
    targetScene.graph.nodes.push(target);
    const sourceX = paramPath(sourceScene.id, source.id, 'position', 0);
    const targetX = paramPath(targetScene.id, target.id, 'position', 0);
    const targetY = paramPath(targetScene.id, target.id, 'position', 1);
    project.automation[sourceX] = { keys: [{ t: 0, v: 1, interp: 'linear' }, { t: 4, v: 9, interp: 'smooth' }] };
    project.automation[targetX] = { keys: [{ t: 1, v: -3, interp: 'step' }, { t: 3, v: -1, interp: 'ramp' }] };
    project.modulators = { [sourceX]: { source: 'beat', amount: 1 }, [targetX]: { source: 'lfo', amount: 0.5 } };
    st().setProject(project);
    const before = st().project;
    expect(st().copyParams(source.id, 2)).toBeGreaterThan(0);
    expect(st().project).toBe(before);
    expect(st().pasteParams(target.id, 3)).toBeGreaterThan(0);
    expect(st().project.automation[targetX].keys).toEqual([{ t: 1, v: -3, interp: 'step' }, { t: 3, v: 5, interp: 'ramp' }]);
    expect(st().project.automation[targetY].keys).toEqual([{ t: 3, v: 0, interp: 'smooth' }]);
    expect(st().project.automation[paramPath(targetScene.id, target.id, 'faces')].keys).toEqual([{ t: 3, v: 3, interp: 'step' }]);
    expect(st().project.automation[paramPath(targetScene.id, target.id, 'animation')]).toBeUndefined(); // Different clips.
    expect(st().project.modulators).toEqual(before.modulators);
    st().undo();
    expect(st().project).toBe(before);

    expect(st().pasteParams(target.id, 5, ['position', 'animation'])).toBe(1);
    expect(st().project.automation[targetX].keys.at(-1)).toEqual({ t: 5, v: 5, interp: 'smooth' });
    expect(st().project.automation[paramPath(targetScene.id, target.id, 'faces')]).toBeUndefined();
    expect(st().copyParams(source.id, 2, ['faces'])).toBe(1);
    expect(st().copiedParams.map(({ spec }) => spec.name)).toEqual(['faces']);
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
