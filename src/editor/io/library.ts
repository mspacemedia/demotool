// Project library: many named projects kept in the browser (IndexedDB), each with a thumbnail, plus the file
// handle it was last saved to. Asset bytes are shared by id (io/assets.ts); a blob is only deleted once no
// project in the library uses it any more.
import { del, get, keys, set } from 'idb-keyval';
import { migrateProject, newId, type Project } from '../../engine/project';

export interface LibraryEntry {
  id: string;
  title: string;
  created: number;
  modified: number;
  /** small JPEG data URL of the last frame seen */
  thumb?: string;
  /** name of the .demo.zip file it was last saved to or opened from */
  fileName?: string;
  /** when it was last written to that file (changes after this = unsaved to file) */
  fileSaved?: number;
  /** a demo/starter that was never changed (opening the demo again reuses it instead of adding another copy) */
  pristine?: boolean;
  /** where it came from: 'demo', 'starter:<key>' */
  source?: string;
}

export const INDEX_KEY = 'projects:index';
const OLD_AUTOSAVE_KEY = 'project:autosave';
const projectKey = (id: string) => `project:${id}`;
const handleKey = (id: string) => `handle:${id}`;
const CURRENT_KEY = 'demotool:currentProject';

async function readIndex(): Promise<LibraryEntry[]> {
  return (await get<LibraryEntry[]>(INDEX_KEY)) ?? [];
}
async function writeIndex(list: LibraryEntry[]): Promise<void> {
  await set(INDEX_KEY, list);
}
async function patchEntry(id: string, patch: Partial<LibraryEntry>): Promise<LibraryEntry | null> {
  const list = await readIndex();
  const e = list.find((x) => x.id === id);
  if (!e) return null;
  Object.assign(e, patch);
  await writeIndex(list);
  return e;
}

/** Newest first. */
export async function listProjects(): Promise<LibraryEntry[]> {
  return (await readIndex()).sort((a, b) => b.modified - a.modified);
}

export async function getEntry(id: string): Promise<LibraryEntry | null> {
  return (await readIndex()).find((e) => e.id === id) ?? null;
}

export async function loadProject(id: string): Promise<Project | null> {
  const raw = await get<string>(projectKey(id));
  return raw ? migrateProject(JSON.parse(raw)) : null;
}

/** Add a project to the library; returns its new id. */
export async function addProject(project: Project, extra: Partial<LibraryEntry> = {}): Promise<string> {
  const id = newId('proj');
  const now = Date.now();
  await set(projectKey(id), JSON.stringify(project));
  const list = await readIndex();
  list.push({ id, title: project.meta.title || 'Untitled', created: now, modified: now, ...extra });
  await writeIndex(list);
  return id;
}

/** Store a new version of a project (autosave). */
export async function storeProject(id: string, project: Project): Promise<void> {
  await set(projectKey(id), JSON.stringify(project));
  const list = await readIndex();
  const e = list.find((x) => x.id === id);
  const now = Date.now();
  if (e) {
    e.title = project.meta.title || 'Untitled';
    e.modified = now;
    delete e.pristine;
  } else list.push({ id, title: project.meta.title || 'Untitled', created: now, modified: now });
  await writeIndex(list);
}

export async function setThumb(id: string, thumb: string): Promise<void> {
  await patchEntry(id, { thumb });
}

export async function markFileSaved(id: string, fileName: string): Promise<void> {
  await patchEntry(id, { fileName, fileSaved: Date.now() });
}

export async function renameProject(id: string, title: string): Promise<void> {
  const p = await loadProject(id);
  if (p) {
    p.meta.title = title;
    await set(projectKey(id), JSON.stringify(p));
  }
  await patchEntry(id, { title });
}

export async function duplicateProject(id: string): Promise<string | null> {
  const p = await loadProject(id);
  const e = await getEntry(id);
  if (!p) return null;
  p.meta.title = `${p.meta.title || 'Untitled'} (copy)`;
  return addProject(p, { thumb: e?.thumb });
}

/** Remove a project and the asset blobs nothing else uses. `keepAssets` = ids still in use elsewhere (the open project). */
export async function deleteProject(id: string, keepAssets: Iterable<string> = []): Promise<void> {
  await del(projectKey(id));
  await del(handleKey(id));
  await writeIndex((await readIndex()).filter((e) => e.id !== id));
  await collectAssets(keepAssets);
}

/** Delete asset blobs that no library project (and nothing in `keep`) refers to. Returns how many went. */
export async function collectAssets(keep: Iterable<string> = []): Promise<number> {
  const used = new Set(keep);
  for (const e of await readIndex()) {
    const raw = await get<string>(projectKey(e.id));
    if (!raw) continue;
    try {
      for (const a of (JSON.parse(raw) as Project).assets ?? []) used.add(a.id);
    } catch {
      // unreadable project: keep everything rather than risk its assets
      return 0;
    }
  }
  let n = 0;
  for (const k of await keys()) {
    if (typeof k !== 'string' || !k.startsWith('asset:')) continue;
    if (!used.has(k.slice(6))) {
      await del(k);
      n++;
    }
  }
  return n;
}

/** The library before it existed: one autosave slot. Move it in (once). Returns its new id. */
export async function migrateOldAutosave(): Promise<string | null> {
  const raw = await get<string>(OLD_AUTOSAVE_KEY);
  if (!raw) return null;
  let id: string | null = null;
  try {
    id = await addProject(migrateProject(JSON.parse(raw)));
  } catch (err) {
    console.warn('Could not move the old autosave into the project library', err);
    return null;
  }
  await del(OLD_AUTOSAVE_KEY);
  return id;
}

export async function getHandle(id: string): Promise<FileSystemFileHandle | null> {
  return (await get<FileSystemFileHandle>(handleKey(id))) ?? null;
}
export async function setHandle(id: string, h: FileSystemFileHandle): Promise<void> {
  await set(handleKey(id), h);
}

export function getCurrentId(): string | null {
  try {
    return localStorage.getItem(CURRENT_KEY);
  } catch {
    return null;
  }
}
export function setCurrentId(id: string | null): void {
  try {
    if (id) localStorage.setItem(CURRENT_KEY, id);
    else localStorage.removeItem(CURRENT_KEY);
  } catch {
    // private mode: fine, the start screen just won't know the last project
  }
}
