// The open project: autosaved into the project library (io/library.ts), opened from and saved to .demo.zip
// files (project.json + assets/). Switching projects goes through here so the old one is saved first.
import JSZip from 'jszip';
import { migrateProject, type Project } from '../../engine/project';
import { defaultProject } from '../../engine/templates';
import { useEditor } from '../store/store';
import { captureThumb } from '../thumb';
import { getAsset, putAsset } from './assets';
import * as lib from './library';

export type SaveStatus = 'saved' | 'pending' | 'error';
/** Toolbar state: autosave status, the file the project belongs to, and whether it changed since that was saved. */
export const saveState = {
  status: 'saved' as SaveStatus,
  /** library id of the open project (null = a fresh project, added on its first change) */
  id: null as string | null,
  fileName: null as string | null,
  fileDirty: false,
  listeners: new Set<() => void>(),
};
const emit = () => saveState.listeners.forEach((fn) => fn());
function setStatus(s: SaveStatus) {
  saveState.status = s;
  emit();
}

/** Things that show the library (Projects dialog, start screen) re-read it when this fires. */
export const libraryChanged = new Set<() => void>();
export const emitLibraryChanged = () => libraryChanged.forEach((fn) => fn());

let saveTimer = 0;
let saving: Promise<void> = Promise.resolve();
let lastThumb = 0;
/** set while a project is being swapped in, so loading it doesn't count as a change */
let switching = false;
const THUMB_EVERY_MS = 20_000;

const BASE = import.meta.env.BASE_URL;
export const DEMO_URL = `${BASE}demo/slidendrive.demo.zip`;

/** Save the open project to the library now (pending autosave included). */
export function flushSave(withThumb = true): Promise<void> {
  window.clearTimeout(saveTimer);
  saving = saving.then(async () => {
    const project = useEditor.getState().project;
    try {
      if (!saveState.id) {
        saveState.id = await lib.addProject(project);
        lib.setCurrentId(saveState.id);
      } else await lib.storeProject(saveState.id, project);
      if (withThumb && Date.now() - lastThumb > 1000) {
        const thumb = captureThumb();
        if (thumb) {
          lastThumb = Date.now();
          await lib.setThumb(saveState.id, thumb);
        }
      }
      setStatus('saved');
      emitLibraryChanged();
    } catch (err) {
      console.error('Autosave failed', err);
      setStatus('error');
    }
  });
  return saving;
}

async function saveThumb(id: string): Promise<void> {
  const thumb = captureThumb();
  if (!thumb) return;
  lastThumb = Date.now();
  await lib.setThumb(id, thumb).catch(() => undefined);
}

function scheduleSave() {
  setStatus('pending');
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void flushSave(Date.now() - lastThumb > THUMB_EVERY_MS), 800);
}

/** Put a project in the editor as the open one. `id` = its library entry (null: added on its first change). */
async function switchTo(project: Project, id: string | null): Promise<void> {
  // keep the one being left: its latest edits and a thumbnail of how it looked
  if (saveState.status === 'pending') await flushSave(true);
  else if (saveState.id) await saveThumb(saveState.id);
  switching = true;
  try {
    useEditor.getState().setProject(project);
  } finally {
    switching = false;
  }
  saveState.id = id;
  lib.setCurrentId(id);
  const entry = id ? await lib.getEntry(id) : null;
  saveState.fileName = entry?.fileName ?? null;
  saveState.fileDirty = !!entry?.fileName && (entry.fileSaved ?? 0) < entry.modified - 1000;
  lastThumb = entry?.thumb ? Date.now() : 0;
  setStatus('saved');
  emitLibraryChanged();
}

export type StartChoice = 'last' | 'blank' | 'demo';

/**
 * Start up: move an old single-slot autosave into the library, then open the last project (or what the URL
 * asks for: ?nodemo = blank, ?demo = the showcase), and autosave from then on.
 * Returns what was opened so the start screen can decide whether to show.
 */
export async function initPersistence(): Promise<{ opened: 'last' | 'blank' | 'demo'; firstVisit: boolean }> {
  const migrated = await lib.migrateOldAutosave();
  if (migrated && !lib.getCurrentId()) lib.setCurrentId(migrated);
  const firstVisit = !(await lib.listProjects()).length;
  const q = new URLSearchParams(location.search);
  let opened: 'last' | 'blank' | 'demo' = 'blank';
  if (q.has('nodemo')) {
    await switchTo(defaultProject(), null);
  } else if (q.has('demo')) {
    if (await openDemo().catch(() => false)) opened = 'demo';
  } else {
    const id = lib.getCurrentId();
    const p = id ? await lib.loadProject(id).catch(() => null) : null;
    if (p && id) {
      await switchTo(p, id);
      opened = 'last';
    } else await switchTo(defaultProject(), null);
  }
  useEditor.subscribe((s, prev) => {
    if (s.project === prev.project || switching) return;
    if (saveState.fileName && !saveState.fileDirty) {
      saveState.fileDirty = true;
      emit();
    }
    scheduleSave();
  });
  return { opened, firstVisit };
}

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'production';
}

/** project.json + every asset it uses, as a .demo.zip */
export async function buildZip(project: Project): Promise<Blob> {
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project, null, 2));
  for (const a of project.assets) {
    const blob = await getAsset(a.id);
    if (blob) zip.file(`assets/${a.id}/${a.name}`, blob);
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const zipName = (p: Project) => `${slug(p.meta.title)}.demo.zip`;

/** Download a copy of the open project (or a library one) as .demo.zip. */
export async function saveProjectZip(project = useEditor.getState().project): Promise<void> {
  download(await buildZip(project), zipName(project));
}

/** Read a .demo.zip (or a bare project .json), storing its assets. Doesn't open it. */
export async function readProjectFile(file: Blob & { name: string }): Promise<Project> {
  if (file.name.endsWith('.json')) return migrateProject(JSON.parse(await file.text()));
  const zip = await JSZip.loadAsync(file);
  const json = zip.file('project.json');
  if (!json) throw new Error('Not a demotool project: project.json missing');
  const project = migrateProject(JSON.parse(await json.async('string')));
  for (const a of project.assets) {
    const entry = zip.file(`assets/${a.id}/${a.name}`);
    if (entry) await putAsset(new Blob([await entry.async('arraybuffer')], { type: a.mime }), a.name, a.id);
    else console.warn(`Asset missing from zip: ${a.name}`);
  }
  return project;
}

/** Open a project file: it becomes a new library project. `handle` = where Save writes it back. */
export async function openProjectFile(file: File, opts: { handle?: FileSystemFileHandle; source?: string; asFile?: boolean } = {}): Promise<Project> {
  const project = await readProjectFile(file);
  const asFile = opts.asFile ?? true;
  const origin = opts.source ? { pristine: true, source: opts.source } : {};
  const id = await lib.addProject(project, asFile ? { fileName: file.name, fileSaved: Date.now() + 1000, ...origin } : origin);
  if (opts.handle) await lib.setHandle(id, opts.handle);
  await switchTo(project, id);
  return project;
}

/** Open the showcase demo (as a new library project). False if this build doesn't ship it. */
export async function openDemo(): Promise<boolean> {
  // an unchanged copy from before: open that rather than adding another
  const old = (await lib.listProjects()).find((e) => e.source === 'demo' && e.pristine);
  const p = old ? await lib.loadProject(old.id) : null;
  if (old && p) {
    if (old.id !== saveState.id) await switchTo(p, old.id);
    return true;
  }
  const res = await fetch(DEMO_URL);
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('zip')) return false;
  await openProjectFile(new File([await res.blob()], 'slidendrive.demo.zip'), { source: 'demo', asFile: false });
  return true;
}

/** Open a project from the library. */
export async function openLibraryProject(id: string): Promise<void> {
  if (id === saveState.id) return;
  const p = await lib.loadProject(id);
  if (!p) throw new Error('That project is no longer in the library');
  await switchTo(p, id);
}

/** Start a fresh project (or a starter template). The current one stays in the library. */
export async function newProject(project: Project = defaultProject()): Promise<Project> {
  await switchTo(project, null);
  return project;
}

/** Delete a library project. Deleting the open one starts a fresh project. */
export async function deleteLibraryProject(id: string): Promise<void> {
  if (id === saveState.id) {
    // don't save it back while leaving it
    saveState.id = null;
    window.clearTimeout(saveTimer);
    saveState.status = 'saved';
    await switchTo(defaultProject(), null);
  }
  await lib.deleteProject(id, useEditor.getState().project.assets.map((a) => a.id));
  emitLibraryChanged();
}

/** After a file save: the project is clean relative to its file. */
export async function noteFileSaved(fileName: string): Promise<void> {
  await flushSave(true);
  if (saveState.id) await lib.markFileSaved(saveState.id, fileName);
  saveState.fileName = fileName;
  saveState.fileDirty = false;
  emit();
  emitLibraryChanged();
}
