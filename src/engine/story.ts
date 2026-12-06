// Every piece of text in a project (3D text, 2D text and scroller nodes) as an ordered list of "stories",
// for the Story editor. Scenes come in timeline order (first clip start; a scene shown through a Scene Output
// node inherits the time of the scene showing it), then any scene that never plays, in Scenes-list order; inside a scene, nodes keep their graph order. Linked copies of a node share one story.
import { linkIdOf } from './graph/links';
import type { GraphNode, Project } from './project';

export const TEXT_NODE_TYPES = new Set(['text', 'text2d', 'scroller']);

export interface Story {
  /** the node the story is edited through (the first of any linked copies) */
  nodeId: string;
  nodeType: string;
  name?: string;
  sceneId: string;
  sceneName: string;
  text: string;
  /** when the scene first plays (its first clip, or that of a scene showing it), or null when it never plays */
  time: number | null;
  /** how many nodes share this text (linked copies), 1 when not linked */
  copies: number;
}

export function hasStory(n: GraphNode): boolean {
  return TEXT_NODE_TYPES.has(n.type);
}

/** Scene ids with their first timeline appearance, in story order. */
function sceneOrder(project: Project): { id: string; time: number | null }[] {
  const first = new Map<string, number>();
  const earliest = (id: string, t: number) => {
    const had = first.get(id);
    if (had !== undefined && had <= t) return false;
    first.set(id, t);
    return true;
  };
  for (const c of project.timeline.clips) earliest(c.sceneId, c.start);
  // a scene shown inside another one (Scene Output node) plays when that one does
  for (let changed = true, guard = 0; changed && guard <= project.scenes.length; guard++) {
    changed = false;
    for (const s of project.scenes) {
      const t = first.get(s.id);
      if (t === undefined) continue;
      for (const n of s.graph.nodes) {
        if (n.type === 'sceneRef' && typeof n.data.sceneId === 'string' && n.data.sceneId !== s.id && earliest(n.data.sceneId, t)) changed = true;
      }
    }
  }
  const index = new Map(project.scenes.map((s, i) => [s.id, i]));
  return project.scenes
    .map((s) => ({ id: s.id, time: first.get(s.id) ?? null }))
    .sort((a, b) => {
      if (a.time !== null && b.time !== null && a.time !== b.time) return a.time - b.time;
      if ((a.time === null) !== (b.time === null)) return a.time === null ? 1 : -1;
      return index.get(a.id)! - index.get(b.id)!;
    });
}

export function collectStories(project: Project): Story[] {
  const scenes = new Map(project.scenes.map((s) => [s.id, s]));
  const seenLinks = new Map<string, Story>();
  const out: Story[] = [];
  for (const { id, time } of sceneOrder(project)) {
    const scene = scenes.get(id)!;
    for (const n of scene.graph.nodes) {
      if (!hasStory(n)) continue;
      const link = linkIdOf(n);
      const shared = link ? seenLinks.get(link) : undefined;
      if (shared) {
        shared.copies++;
        continue;
      }
      const story: Story = {
        nodeId: n.id,
        nodeType: n.type,
        name: n.name,
        sceneId: scene.id,
        sceneName: scene.name,
        text: typeof n.data.text === 'string' ? n.data.text : '',
        time,
        copies: 1,
      };
      if (link) seenLinks.set(link, story);
      out.push(story);
    }
  }
  return out;
}

export interface FindOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

function findRegExp(query: string, opts: FindOptions): RegExp | null {
  if (!query) return null;
  const esc = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(opts.wholeWord ? `(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])` : esc, `gu${opts.caseSensitive ? '' : 'i'}`);
}

/** [start, end) of every match. */
export function findMatches(text: string, query: string, opts: FindOptions = {}): [number, number][] {
  const re = findRegExp(query, opts);
  if (!re) return [];
  return [...text.matchAll(re)].map((m) => [m.index, m.index + m[0].length]);
}

export function countMatches(text: string, query: string, opts: FindOptions = {}): number {
  const re = findRegExp(query, opts);
  return re ? (text.match(re)?.length ?? 0) : 0;
}

/** The text with every match replaced (the replacement is literal: no $1 patterns). */
export function replaceAll(text: string, query: string, replacement: string, opts: FindOptions = {}): string {
  const re = findRegExp(query, opts);
  return re ? text.replace(re, () => replacement) : text;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

type TypeLabel = (type: string) => string;

/** How a story is named in the gutter and in exported text: the node's name, else its type. */
export function storyLabel(s: Story, typeLabel?: TypeLabel): string {
  return s.name || typeLabel?.(s.nodeType) || s.nodeType;
}

function clock(t: number): string {
  const m = Math.floor(t / 60);
  return `${String(m).padStart(2, '0')}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
}

/**
 * The stories as one plain-text document. With headings: a line per scene (name and start time) and a
 * [label] line before each text; without: just the texts, a blank line apart.
 */
export function storyToText(stories: Story[], opts: { headings?: boolean; title?: string; typeLabel?: TypeLabel } = {}): string {
  const label = (s: Story) => storyLabel(s, opts.typeLabel);
  const parts: string[] = [];
  if (opts.headings && opts.title) parts.push(opts.title);
  let scene = '';
  for (const s of stories) {
    if (opts.headings && s.sceneId !== scene) {
      parts.push(`== ${s.sceneName}${s.time === null ? '' : ` · ${clock(s.time)}`} ==`);
      scene = s.sceneId;
    }
    parts.push(opts.headings ? `[${label(s)}${s.copies > 1 ? `, linked ×${s.copies}` : ''}]\n${s.text}` : s.text);
  }
  return `${parts.join('\n\n')}\n`;
}

export interface StoryImport {
  /** new text per node id, only for texts that differ from the current ones */
  texts: Record<string, string>;
  /** how many pasted texts found their node */
  matched: number;
  /** pasted texts with no node to go to ("Scene / label", or "#n" for plain text) */
  unmatched: string[];
  /** set when nothing could be read; the reason to show */
  error?: string;
}

const SCENE_LINE = /^== (.*?)(?: · \d+:\d\d\.\d\d)? ==$/;
const LABEL_LINE = /^\[(.+?)(?:, linked ×\d+)?\]$/;

/**
 * Read text written by storyToText (after editing it anywhere) back onto the stories.
 * With headings, each text goes to the story with the same scene name and label (the n-th "3D Text" of a
 * scene to its n-th 3D Text node). Without headings, the blank-line separated texts go to `shown` in order,
 * and only when the counts agree.
 */
export function parseStoryText(input: string, all: Story[], shown: Story[], typeLabel?: TypeLabel): StoryImport {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const isHeader = (i: number) => (i === 0 || lines[i - 1] === '') && (SCENE_LINE.test(lines[i]) || LABEL_LINE.test(lines[i]));
  const texts: Record<string, string> = {};
  const set = (s: Story, text: string) => {
    if (text !== s.text) texts[s.nodeId] = text;
  };

  if (!lines.some((_, i) => isHeader(i) && LABEL_LINE.test(lines[i]))) {
    const blocks = input.replace(/\r\n?/g, '\n').replace(/\n$/, '').split(/\n\n+/);
    if (blocks.length !== shown.length) {
      return {
        texts: {},
        matched: 0,
        unmatched: [],
        error: `Found ${blocks.length} text${blocks.length === 1 ? '' : 's'} but ${shown.length} ${shown.length === 1 ? 'is' : 'are'} shown. Without [label] lines the texts are matched in order, so the counts must agree (copy with headings to paste texts in any order or with blank lines in them).`,
      };
    }
    shown.forEach((s, i) => set(s, blocks[i]));
    return { texts, matched: blocks.length, unmatched: [] };
  }

  // headed: "== scene ==" lines set the scene, "[label]" lines start a text that runs to the next header
  const entries: { scene: string; label: string; body: string[] }[] = [];
  let scene = '';
  let open = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sm = isHeader(i) ? SCENE_LINE.exec(line) : null;
    const lm = isHeader(i) ? LABEL_LINE.exec(line) : null;
    if (sm) {
      scene = sm[1];
      open = false; // the blank line under a scene heading belongs to no text
    } else if (lm) {
      entries.push({ scene, label: lm[1], body: [] });
      open = true;
    } else if (open) entries.at(-1)!.body.push(line);
  }
  const used = new Set<string>();
  const unmatched: string[] = [];
  let matched = 0;
  for (const e of entries) {
    // the blank line before the next header (or the file's final newline) isn't part of the text
    if (e.body.at(-1) === '') e.body.pop();
    const s = all.find((x) => !used.has(x.nodeId) && x.sceneName === e.scene && storyLabel(x, typeLabel) === e.label);
    if (!s) {
      unmatched.push(`${e.scene || '?'} / ${e.label}`);
      continue;
    }
    used.add(s.nodeId);
    matched++;
    set(s, e.body.join('\n'));
  }
  return entries.length ? { texts, matched, unmatched } : { texts, matched, unmatched, error: 'No texts found.' };
}
