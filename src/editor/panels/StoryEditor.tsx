// Story editor: every text in the project (3D text, 2D text, scrollers) as one plain-text document, in
// timeline order, like a layout program's story view. Edit in place, jump to a story's node, find and replace.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NODE_TYPES } from '../../engine/graph/graph';
import { collectStories, findMatches, parseStoryText, replaceAll, storyLabel, storyToText, wordCount, type FindOptions, type Story } from '../../engine/story';
import { formatTime } from '../hooks';
import { transport } from '../runtime';
import { useEditor } from '../store/store';
import { download, slug } from '../io/persist';
import { confirmDialog } from '../ui/confirm';
import { toast, toastError, toastUndo } from '../ui/toast';

type Scope = 'all' | 'scene' | 'timeline';

const typeLabel = (t: string) => NODE_TYPES[t]?.label ?? t;

const AUTO_SIZED = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

/** A textarea that grows with its text, so the stories read as one continuous column. */
function StoryText({ story, onFocus, register }: { story: Story; onFocus: () => void; register: (el: HTMLTextAreaElement | null) => void }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  // CSS field-sizing does it where supported; elsewhere measure, and again when the panel is shown or resized
  // (a hidden dock tab measures 0)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || AUTO_SIZED) return;
    const fit = () => {
      if (!el.offsetWidth) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [story.text]);
  return (
    <textarea
      ref={(el) => {
        ref.current = el;
        register(el);
      }}
      className="story-text"
      rows={1}
      spellCheck
      aria-label={`Text of ${story.name ?? NODE_TYPES[story.nodeType]?.label ?? story.nodeType} in ${story.sceneName}`}
      value={story.text}
      onFocus={onFocus}
      onChange={(e) => useEditor.getState().setNodeData(story.nodeId, { text: e.target.value })}
    />
  );
}

export function StoryEditor() {
  const project = useEditor((s) => s.project);
  const selectedSceneId = useEditor((s) => s.selectedSceneId);
  const selectedNodeId = useEditor((s) => s.selectedNodeId);
  const [scope, setScope] = useState<Scope>('all');
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [opts, setOpts] = useState<FindOptions>({});
  const areas = useRef(new Map<string, HTMLTextAreaElement>());
  const cursor = useRef(-1);

  const all = useMemo(() => collectStories(project), [project]);
  const inScope = useMemo(() => (scope === 'all' ? all : scope === 'timeline' ? all.filter((s) => s.time !== null) : all.filter((s) => s.sceneId === selectedSceneId)), [all, scope, selectedSceneId]);
  const matches = useMemo(
    () => inScope.flatMap((s) => findMatches(s.text, query, opts).map(([a, b]) => ({ nodeId: s.nodeId, a, b }))),
    [inScope, query, opts],
  );
  const shown = query ? inScope.filter((s) => matches.some((m) => m.nodeId === s.nodeId)) : inScope;
  const words = inScope.reduce((n, s) => n + wordCount(s.text), 0);

  const select = (s: Story) => {
    const st = useEditor.getState();
    if (st.selectedSceneId !== s.sceneId) st.selectScene(s.sceneId);
    if (useEditor.getState().selectedNodeId !== s.nodeId) st.selectNode(s.nodeId);
  };
  const jump = (s: Story) => {
    select(s);
    if (s.time !== null && !transport.isPlaying) transport.seek(s.time);
  };

  const next = (dir: 1 | -1) => {
    if (!matches.length) return;
    cursor.current = (cursor.current + dir + matches.length) % matches.length;
    const m = matches[cursor.current];
    const el = areas.current.get(m.nodeId);
    if (!el) return;
    el.focus();
    el.setSelectionRange(m.a, m.b);
    el.scrollIntoView({ block: 'nearest' });
  };

  const replaceEverywhere = () => {
    const texts: Record<string, string> = {};
    for (const s of shown) {
      const t = replaceAll(s.text, query, replacement, opts);
      if (t !== s.text) texts[s.nodeId] = t;
    }
    const n = matches.length;
    if (!n) return;
    useEditor.getState().setTexts(texts, `replace:${Date.now()}`);
    cursor.current = -1;
    toastUndo(`Replaced ${n} match${n === 1 ? '' : 'es'} in ${Object.keys(texts).length} stor${Object.keys(texts).length === 1 ? 'y' : 'ies'}`);
  };

  const [headings, setHeadings] = useState(true);
  const asText = () =>
    storyToText(shown, { headings, title: project.meta.title, typeLabel });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText());
      toast(`Copied ${shown.length} text${shown.length === 1 ? '' : 's'}`, { kind: 'ok' });
    } catch (err) {
      toastError('Copy', err);
    }
  };
  const exportText = () => download(new Blob([asText()], { type: 'text/plain;charset=utf-8' }), `${slug(project.meta.title)}-story.txt`);

  /** Put edited text (from Copy / Export, changed anywhere) back onto the nodes, after a summary. */
  const importText = async (text: string, from: string) => {
    const r = parseStoryText(text, all, shown, typeLabel);
    if (r.error) {
      toast(`${from}: ${r.error}`, { kind: 'error', timeout: 9000 });
      return;
    }
    const changed = Object.keys(r.texts).length;
    const missed = r.unmatched.length ? `\n\nNo node for ${r.unmatched.length}: ${r.unmatched.slice(0, 6).join(', ')}${r.unmatched.length > 6 ? ', …' : ''}` : '';
    if (!changed) {
      toast(`${from}: no text changed (${r.matched} matched)${r.unmatched.length ? `, ${r.unmatched.length} with no node` : ''}`);
      return;
    }
    const ok = await confirmDialog({
      title: `Update ${changed} text${changed === 1 ? '' : 's'}?`,
      message: `${r.matched} text${r.matched === 1 ? '' : 's'} matched, ${changed} changed. One undo step.${missed}`,
      confirmLabel: 'Update',
    });
    if (!ok) return;
    useEditor.getState().setTexts(r.texts, `import:${Date.now()}`);
    toastUndo(`Updated ${changed} text${changed === 1 ? '' : 's'}`);
  };
  const paste = async () => {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch (err) {
      toastError('Paste (the browser blocked reading the clipboard; use Import instead)', err);
      return;
    }
    await importText(text, 'Paste');
  };
  const fileInput = useRef<HTMLInputElement>(null);

  let lastScene = '';
  return (
    <div
      className="story-editor"
      onKeyDown={(e) => {
        if (e.key === 'F3' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyG')) {
          e.preventDefault();
          next(e.shiftKey ? -1 : 1);
        }
      }}
    >
      <div className="panel-bar">
        <select value={scope} onChange={(e) => setScope(e.target.value as Scope)} title="Which texts to show: every scene, the current scene, or only scenes that play (on the timeline, or shown inside one that is)">
          <option value="all">All scenes</option>
          <option value="scene">This scene</option>
          <option value="timeline">Timeline</option>
        </select>
        <input
          type="search"
          placeholder="Find"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            cursor.current = -1;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              next(e.shiftKey ? -1 : 1);
            }
          }}
          title="Find in every text (Enter / F3: next, Shift: previous)"
        />
        <button className={opts.caseSensitive ? 'on' : ''} aria-pressed={!!opts.caseSensitive} title="Match case" onClick={() => setOpts({ ...opts, caseSensitive: !opts.caseSensitive })}>
          Aa
        </button>
        <button className={opts.wholeWord ? 'on' : ''} aria-pressed={!!opts.wholeWord} title="Whole words only" onClick={() => setOpts({ ...opts, wholeWord: !opts.wholeWord })}>
          ab|
        </button>
        <input type="text" placeholder="Replace with" value={replacement} onChange={(e) => setReplacement(e.target.value)} title="Replacement text (literal)" />
        <button disabled={!matches.length} onClick={replaceEverywhere} title="Replace every match in the texts shown (one undo step)">
          Replace all
        </button>
        <span className="story-out">
          <button className={headings ? 'on' : ''} aria-pressed={headings} title="Copy / export with scene headings and node labels (off: just the texts)" onClick={() => setHeadings(!headings)}>
            ¶
          </button>
          <button disabled={!shown.length} onClick={() => void copy()} title="Copy the texts shown to the clipboard">
            Copy
          </button>
          <button disabled={!shown.length} onClick={exportText} title="Save the texts shown as a .txt file">
            Export .txt
          </button>
          <button onClick={() => void paste()} title="Paste edited text back (copied with ¶ on: matched by scene and label; without: in order)">
            Paste
          </button>
          <button onClick={() => fileInput.current?.click()} title="Load an edited story .txt back onto the texts">
            Import…
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".txt,text/plain"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void f.text().then((t) => importText(t, f.name));
            }}
          />
        </span>
        <span className="hint">
          {query ? `${matches.length} match${matches.length === 1 ? '' : 'es'} · ` : ''}
          {inScope.length} text{inScope.length === 1 ? '' : 's'} · {words} word{words === 1 ? '' : 's'}
        </span>
      </div>
      <div className="story-body">
        {shown.length === 0 && (
          <p className="story-empty">
            {query
              ? 'No matches.'
              : scope === 'scene'
                ? 'This scene has no text. Add a Text, 3D Text or Scroller node to write here.'
                : scope === 'timeline'
                  ? 'None of the scenes on the timeline has text.'
                : 'No text yet. Add a Text, 3D Text or Scroller node to write here.'}
          </p>
        )}
        {shown.map((s) => {
          const header = s.sceneId !== lastScene;
          lastScene = s.sceneId;
          const count = query ? matches.filter((m) => m.nodeId === s.nodeId).length : 0;
          return (
            <div key={s.nodeId}>
              {header && (
                <h4 className="story-scene">
                  {s.sceneName}
                  <span className="story-time">{s.time === null ? 'not on the timeline' : formatTime(s.time)}</span>
                </h4>
              )}
              <div className={`story-row${s.nodeId === selectedNodeId ? ' active' : ''}`}>
                <button className="story-gutter" title={`Select this node${s.time !== null ? ' and go to its scene on the timeline' : ''}`} onClick={() => jump(s)}>
                  <span className="story-name">{storyLabel(s, typeLabel)}</span>
                  <span className="story-meta">
                    {s.name ? `${NODE_TYPES[s.nodeType]?.label ?? s.nodeType} · ` : ''}
                    {wordCount(s.text)}w
                    {s.copies > 1 && <span title="Linked copies share this text"> · linked ×{s.copies}</span>}
                    {count > 0 && <span className="story-hits"> · {count} found</span>}
                  </span>
                </button>
                <StoryText
                  story={s}
                  onFocus={() => select(s)}
                  register={(el) => {
                    if (el) areas.current.set(s.nodeId, el);
                    else areas.current.delete(s.nodeId);
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
