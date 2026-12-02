// The library: one modal for picking scene presets, effects, nodes and vertex deforms, with previews.
// Opened from anywhere with openLibrary(); LibraryHost (mounted once in App) shows it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../store/store';
import { buildCatalog, GROUP_ORDER, matches, pushRecent, recentIds, TAB_LABELS, type LibItem, type LibTab } from './catalog';
import { requestThumb, thumbRenderer, THUMB_H, THUMB_W } from './thumbs';

export interface LibraryOptions {
  title: string;
  /** tabs to offer, in order */
  tabs: LibTab[];
  /** tab to open on (default: the first) */
  tab?: LibTab;
  onPick(id: string): void;
}

const listeners = new Set<(o: LibraryOptions) => void>();
export function openLibrary(o: LibraryOptions): void {
  for (const l of listeners) l(o);
}

/** Mount once (in App). */
export function LibraryHost() {
  const [opts, setOpts] = useState<LibraryOptions | null>(null);
  useEffect(() => {
    const l = (o: LibraryOptions) => setOpts(o);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return opts ? <LibraryModal key={opts.title + opts.tabs.join()} opts={opts} onClose={() => setOpts(null)} /> : null;
}

const lastTab: Partial<Record<string, LibTab>> = {};

function LibraryModal({ opts, onClose }: { opts: LibraryOptions; onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const sceneId = useEditor((s) => s.selectedSceneId);
  const all = useMemo(() => buildCatalog(project, sceneId).filter((i) => opts.tabs.includes(i.tab)), [project, sceneId, opts.tabs]);
  const memoKey = opts.tabs.join();
  const [tab, setTab] = useState<LibTab>(opts.tab ?? lastTab[memoKey] ?? opts.tabs[0]);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('All');
  const [sel, setSel] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    lastTab[memoKey] = tab;
  }, [tab, memoKey]);
  useEffect(() => searchRef.current?.focus(), []);

  const inTab = all.filter((i) => i.tab === tab);
  const rank = (g: string) => GROUP_ORDER.indexOf(g) + 1 || 99;
  const groups = ['All', ...[...new Set(inTab.map((i) => i.group))].sort((a, b) => rank(a) - rank(b))];
  const found = query ? inTab.filter((i) => matches(i, query)) : inTab.filter((i) => group === 'All' || i.group === group);
  const recents = !query && group === 'All' ? recentIds().map((id) => inTab.find((i) => i.id === id)).filter((i): i is LibItem => !!i).slice(0, 8) : [];
  // sections: recent first, then by group
  const sections: { title: string; items: LibItem[] }[] = [];
  if (recents.length) sections.push({ title: 'Recent', items: recents });
  for (const g of groups.slice(1)) {
    const its = found.filter((i) => i.group === g);
    if (its.length) sections.push({ title: g, items: its });
  }
  const flat = sections.flatMap((s) => s.items);
  const selItem = flat[Math.min(sel, flat.length - 1)];

  useEffect(() => setSel(0), [tab, query, group]);
  useLayoutEffect(() => {
    gridRef.current?.querySelector('.lib-card.sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel, tab, query, group]);

  const pick = (item: LibItem | undefined) => {
    if (!item) return;
    pushRecent(item.id);
    onClose();
    opts.onPick(item.id);
  };

  const columns = () => {
    const cards = gridRef.current?.querySelectorAll<HTMLElement>('.lib-section:first-child .lib-card');
    if (!cards?.length) return 1;
    const top = cards[0].offsetTop;
    let n = 0;
    for (const c of cards) if (c.offsetTop === top) n++;
    return Math.max(1, n);
  };

  const onKey = (e: React.KeyboardEvent) => {
    // the editor's global shortcuts (Space, Delete, Ctrl+Z…) must not fire behind the window
    e.stopPropagation();
    const n = flat.length;
    // typing while a card has focus goes to the search box
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.target !== searchRef.current) {
      searchRef.current?.focus();
      return;
    }
    if (e.key === 'Escape') onClose();
    else if (e.key === 'Enter') pick(selItem);
    else if (e.key === 'ArrowRight') setSel((s) => Math.min(n - 1, s + 1));
    else if (e.key === 'ArrowLeft') setSel((s) => Math.max(0, s - 1));
    else if (e.key === 'ArrowDown') setSel((s) => Math.min(n - 1, s + columns()));
    else if (e.key === 'ArrowUp') setSel((s) => Math.max(0, s - columns()));
    else if (e.key === 'Tab') {
      const i = opts.tabs.indexOf(tab);
      setTab(opts.tabs[(i + (e.shiftKey ? opts.tabs.length - 1 : 1)) % opts.tabs.length]);
      setGroup('All');
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  let index = 0;
  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className="modal lib-modal" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="lib-head">
          <h3>{opts.title}</h3>
          <input ref={searchRef} className="lib-search" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="x" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
        {opts.tabs.length > 1 && (
          <div className="lib-tabs">
            {opts.tabs.map((t) => {
              const count = query ? all.filter((i) => i.tab === t && matches(i, query)).length : null;
              return (
                <button
                  key={t}
                  className={t === tab ? 'on' : ''}
                  onClick={() => {
                    setTab(t);
                    setGroup('All');
                  }}
                >
                  {TAB_LABELS[t]}
                  {count !== null && <span className="count">{count}</span>}
                </button>
              );
            })}
            <span className="hint">Tab switches · arrows + Enter pick</span>
          </div>
        )}
        {!query && groups.length > 2 && (
          <div className="lib-chips">
            {groups.map((g) => (
              <button key={g} className={g === group ? 'on' : ''} onClick={() => setGroup(g)}>
                {g}
              </button>
            ))}
          </div>
        )}
        <div className="lib-grid-wrap" ref={gridRef}>
          {!flat.length && <div className="muted lib-empty">Nothing matches “{query}”.</div>}
          {sections.map((s) => (
            <div className="lib-section" key={s.title}>
              {(sections.length > 1 || s.title === 'Recent') && <h4>{s.title}</h4>}
              <div className="lib-grid">
                {s.items.map((it) => {
                  const i = index++;
                  const live = hover ? hover === `${s.title}/${it.id}` : i === sel;
                  return (
                    <Card
                      key={it.id}
                      item={it}
                      selected={i === sel}
                      live={live}
                      onHover={(on) => setHover(on ? `${s.title}/${it.id}` : null)}
                      onSelect={() => setSel(i)}
                      onPick={() => pick(it)}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {selItem && (
          <div className="lib-foot">
            <b>{selItem.label}</b> <span className="muted">{selItem.description}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ item, selected, live, onHover, onSelect, onPick }: { item: LibItem; selected: boolean; live: boolean; onHover(on: boolean): void; onSelect(): void; onPick(): void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'wait' | 'ok' | 'error'>(item.preview.kind === 'icon' ? 'ok' : 'wait');
  const still = useRef<HTMLCanvasElement | null>(null);

  // still thumbnail, requested once the card scrolls into view
  useEffect(() => {
    const el = ref.current;
    if (!el || item.preview.kind === 'icon') return;
    let cancel = () => {};
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      cancel = requestThumb(item.id, item.preview, (b) => {
        if (b === 'error') return setState('error');
        still.current = b;
        el.getContext('2d')!.drawImage(b, 0, 0);
        setState('ok');
      });
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancel();
    };
  }, [item]);

  // live preview while hovered / selected
  useEffect(() => {
    const el = ref.current;
    if (!live || !el || item.preview.kind === 'icon' || state === 'error') return;
    const r = thumbRenderer();
    const ctx = el.getContext('2d')!;
    const t0 = performance.now();
    let raf = 0;
    const frame = () => {
      if (r.render(item.preview, 3.3 + (performance.now() - t0) / 1000)) ctx.drawImage(r.canvas, 0, 0);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      if (still.current) ctx.drawImage(still.current, 0, 0);
    };
  }, [live, item, state]);

  return (
    <button
      className={`lib-card ${selected ? 'sel' : ''}`}
      title={item.description}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={onSelect}
      onClick={onPick}
    >
      <div className="lib-thumb">
        {item.preview.kind === 'icon' ? (
          <span className="lib-icon" style={{ color: item.preview.color }}>
            {item.preview.glyph}
          </span>
        ) : (
          <canvas ref={ref} width={THUMB_W} height={THUMB_H} />
        )}
        {state === 'wait' && <span className="lib-spin" />}
        {state === 'error' && <span className="lib-err">⚠ no preview</span>}
      </div>
      <span className="lib-label">{item.label}</span>
      <span className="lib-desc">{item.description}</span>
    </button>
  );
}
