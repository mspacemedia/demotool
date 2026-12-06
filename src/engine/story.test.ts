import { describe, expect, it } from 'vitest';
import { makeNode } from './graph/ops';
import type { Project, Scene } from './project';
import { collectStories, countMatches, parseStoryText, replaceAll, storyToText, wordCount } from './story';
import { defaultProject } from './templates';

function project(): Project {
  const p = defaultProject();
  const scene = (id: string, name: string, texts: { text: string; link?: string; type?: string }[]): Scene => ({
    id,
    name,
    graph: { nodes: texts.map((t) => makeNode(t.type ?? 'text2d', { data: { text: t.text, ...(t.link ? { linkId: t.link } : {}) } })), edges: [] },
  });
  p.scenes = [
    scene('a', 'Intro', [{ text: 'A1' }, { text: 'A2', type: 'scroller' }]),
    scene('b', 'Credits', [{ text: 'B1', link: 'L' }]),
    scene('c', 'Unused', [{ text: 'C1' }]),
    scene('d', 'Middle', [{ text: 'D1', type: 'text' }, { text: 'B1', link: 'L' }]),
  ];
  p.timeline.clips = [
    { id: 'c1', sceneId: 'b', start: 20, duration: 5, track: 0 },
    { id: 'c2', sceneId: 'a', start: 0, duration: 10, track: 0 },
    { id: 'c3', sceneId: 'd', start: 10, duration: 10, track: 0 },
    { id: 'c4', sceneId: 'b', start: 5, duration: 1, track: 1 },
  ];
  return p;
}

describe('collectStories', () => {
  it('orders scenes by first timeline appearance, then off-timeline scenes, keeping node order', () => {
    const s = collectStories(project());
    expect(s.map((x) => x.text)).toEqual(['A1', 'A2', 'B1', 'D1', 'C1']);
    expect(s.map((x) => x.time)).toEqual([0, 0, 5, 10, null]);
  });

  it('shows linked copies once, counting them', () => {
    const s = collectStories(project());
    const b = s.find((x) => x.text === 'B1')!;
    expect(b.sceneName).toBe('Credits');
    expect(b.copies).toBe(2);
  });

  it('gives a scene shown through a Scene Output node the time of the scene showing it', () => {
    const p = project();
    p.scenes[3].graph.nodes.push(makeNode('sceneRef', { data: { sceneId: 'c' } }));
    const s = collectStories(p);
    expect(s.map((x) => x.text)).toEqual(['A1', 'A2', 'B1', 'C1', 'D1']); // same time as D: Scenes-list order
    expect(s.find((x) => x.text === 'C1')!.time).toBe(10);
  });

  it('ignores nodes without text', () => {
    const p = project();
    p.scenes[0].graph.nodes.push(makeNode('shader'));
    expect(collectStories(p)).toHaveLength(5);
  });
});

describe('find and replace', () => {
  it('counts and replaces literally, case-insensitive by default', () => {
    expect(countMatches('Demo demo DEMO', 'demo')).toBe(3);
    expect(countMatches('Demo demo DEMO', 'demo', { caseSensitive: true })).toBe(1);
    expect(replaceAll('a.b a.b', 'a.b', '$1')).toBe('$1 $1');
  });

  it('matches whole words only when asked', () => {
    expect(countMatches('scene scener scene!', 'scene', { wholeWord: true })).toBe(2);
    expect(replaceAll('scene scener', 'scene', 'X', { wholeWord: true })).toBe('X scener');
  });

  it('counts words', () => {
    expect(wordCount('  HELLO   SCENE!\nbye ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });
});

describe('storyToText', () => {
  it('writes scene headings and labels, or just the texts', () => {
    const s = collectStories(project()).slice(0, 3);
    const lines = ['Demo', '', '== Intro · 00:00.00 ==', '', '[TEXT2D]', 'A1', '', '[SCROLLER]', 'A2', '', '== Credits · 00:05.00 ==', '', '[TEXT2D, linked ×2]', 'B1', ''];
    expect(storyToText(s, { headings: true, title: 'Demo', typeLabel: (t) => t.toUpperCase() })).toBe(lines.join('\n'));
    expect(storyToText(s)).toBe(['A1', '', 'A2', '', 'B1', ''].join('\n'));
  });
});

describe('parseStoryText', () => {
  const label = (t: string) => t.toUpperCase();

  it('round-trips an edited export, matching by scene and label, keeping blank lines and spaces in texts', () => {
    const all = collectStories(project());
    const out = storyToText(all, { headings: true, title: 'Demo', typeLabel: label })
      .replace('A2', 'A2 edited\n\nsecond paragraph   ')
      .replace('\r', '')
      .replace(/\n/g, '\r\n'); // Windows line endings from a text editor
    const r = parseStoryText(out, all, all, label);
    expect(r.error).toBeUndefined();
    expect(r.matched).toBe(5);
    expect(r.unmatched).toEqual([]);
    expect(Object.values(r.texts)).toEqual(['A2 edited\n\nsecond paragraph   ']);
  });

  it('matches by name and occurrence, not position, and reports texts with nowhere to go', () => {
    const all = collectStories(project());
    const pasted = ['== Unused ==', '', '[TEXT2D]', 'C1 new', '', '== Intro ==', '', '[TEXT2D]', 'A1 new', '', '[TEXT2D]', 'extra', ''].join('\n');
    const r = parseStoryText(pasted, all, all, label);
    expect(r.matched).toBe(2);
    expect(r.unmatched).toEqual(['Intro / TEXT2D']);
    expect(Object.values(r.texts).sort()).toEqual(['A1 new', 'C1 new']);
  });

  it('takes plain texts in order when the count agrees, and refuses otherwise', () => {
    const shown = collectStories(project()).slice(0, 2);
    expect(parseStoryText('X\n\nY\n', shown, shown).texts).toEqual({ [shown[0].nodeId]: 'X', [shown[1].nodeId]: 'Y' });
    expect(parseStoryText('X\n\nY\n\nZ', shown, shown).error).toMatch(/Found 3 texts but 2 are shown/);
  });
});
