// The project library: every project kept in this browser, with thumbnails. Open, rename, duplicate,
// download or delete them; drop a .demo.zip on it to add one.
import { useEffect, useMemo, useReducer, useState } from 'react';
import { useEditor } from '../store/store';
import { confirmDialog, promptDialog } from '../ui/confirm';
import { Modal } from '../ui/Modal';
import { toast, toastError } from '../ui/toast';
import { openDroppedFile, openProjectDialog } from './fileio';
import * as lib from './library';
import { deleteLibraryProject, emitLibraryChanged, libraryChanged, newProject, openLibraryProject, saveProjectZip, saveState } from './persist';

const host = { open: false, listeners: new Set<() => void>() };
export function openProjects(): void {
  host.open = true;
  host.listeners.forEach((fn) => fn());
}
function closeProjects(): void {
  host.open = false;
  host.listeners.forEach((fn) => fn());
}

/** "3 min ago", "yesterday", or a date. */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return 'yesterday';
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

/** Library list that follows changes. */
export function useLibrary(): lib.LibraryEntry[] | null {
  const [list, setList] = useState<lib.LibraryEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => void lib.listProjects().then((l) => live && setList(l));
    load();
    libraryChanged.add(load);
    return () => {
      live = false;
      libraryChanged.delete(load);
    };
  }, []);
  return list;
}

export function ProjectCard({ e, current, onOpen, actions = true }: { e: lib.LibraryEntry; current: boolean; onOpen: () => void; actions?: boolean }) {
  const rename = async () => {
    const title = await promptDialog({ title: 'Rename project', value: e.title, confirmLabel: 'Rename' });
    if (!title?.trim()) return;
    if (current) useEditor.getState().setMeta({ title: title.trim() });
    else await lib.renameProject(e.id, title.trim());
    emitLibraryChanged();
  };
  const duplicate = async () => {
    if (current) await import('./persist').then((m) => m.flushSave(true));
    await lib.duplicateProject(e.id);
    emitLibraryChanged();
  };
  const downloadZip = async () => {
    const p = current ? useEditor.getState().project : await lib.loadProject(e.id);
    if (p) await saveProjectZip(p).catch((err) => toastError('Download failed', err));
  };
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete "${e.title}"?`,
      message: `It is removed from this browser${e.fileName ? `; the file ${e.fileName} on your disk is not touched` : '. Download it first if you want to keep a copy'}.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    await deleteLibraryProject(e.id).catch((err) => toastError('Delete failed', err));
    toast(`Deleted "${e.title}"`);
  };
  return (
    <div className={`project-card${current ? ' current' : ''}`}>
      <button className="project-thumb" onClick={onOpen} title={current ? 'This project is open' : `Open "${e.title}"`}>
        {e.thumb ? <img src={e.thumb} alt="" /> : <span className="project-nothumb">▚</span>}
        {current && <span className="project-badge">open</span>}
      </button>
      <div className="project-meta">
        <div className="project-title" title={e.title}>
          {e.title}
        </div>
        <div className="muted small">
          {ago(e.modified)}
          {e.fileName && <span title={`Saved to the file ${e.fileName}`}> · {e.fileName}</span>}
        </div>
      </div>
      {actions && (
        <div className="project-actions">
          <button className="icon-btn" title="Rename" aria-label={`Rename ${e.title}`} onClick={rename}>
            ✎
          </button>
          <button className="icon-btn" title="Duplicate" aria-label={`Duplicate ${e.title}`} onClick={duplicate}>
            ⧉
          </button>
          <button className="icon-btn" title="Download as .demo.zip" aria-label={`Download ${e.title}`} onClick={downloadZip}>
            ⇩
          </button>
          <button className="icon-btn danger" title="Delete from this browser" aria-label={`Delete ${e.title}`} onClick={remove}>
            🗑
          </button>
        </div>
      )}
    </div>
  );
}

function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const list = useLibrary();
  const [query, setQuery] = useState('');
  const [drag, setDrag] = useState(false);
  const shown = useMemo(() => (list ?? []).filter((e) => e.title.toLowerCase().includes(query.toLowerCase())), [list, query]);
  const open = async (id: string) => {
    try {
      await openLibraryProject(id);
      onClose();
    } catch (err) {
      toastError('Could not open the project', err);
    }
  };
  return (
    <Modal
      title="Projects"
      className="projects-modal"
      onClose={onClose}
      headerExtra={
        <>
          <input className="search" type="search" placeholder="Search…" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button onClick={() => void newProject().then(onClose)}>+ New</button>
          <button onClick={() => void openProjectDialog().then(onClose)}>Open file…</button>
        </>
      }
    >
      <div
        className={`projects-grid${drag ? ' drag' : ''}`}
        onDragOver={(e) => {
          if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) {
            e.preventDefault();
            setDrag(true);
          }
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) void openDroppedFile(f).then(onClose);
        }}
      >
        {list === null && <p className="muted">Loading…</p>}
        {list && !shown.length && <p className="muted">{query ? 'Nothing matches.' : 'No projects yet. Everything you make is kept here automatically.'}</p>}
        {shown.map((e) => (
          <ProjectCard key={e.id} e={e} current={e.id === saveState.id} onOpen={() => void open(e.id)} />
        ))}
      </div>
      <p className="muted small projects-foot">
        Projects are kept in this browser and saved automatically. Use <b>File ▸ Save</b> (Ctrl+S) to also keep a .demo.zip file on your disk, or drop one here to add it.
      </p>
    </Modal>
  );
}

export function ProjectsHost() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    host.listeners.add(force);
    return () => void host.listeners.delete(force);
  }, []);
  return host.open ? <ProjectsDialog onClose={closeProjects} /> : null;
}
