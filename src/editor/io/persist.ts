// Autosave to IndexedDB, plus .demo.zip save/open (project.json + assets/).
import { get, set } from 'idb-keyval';
import JSZip from 'jszip';
import { migrateProject, type Project } from '../../engine/project';
import { defaultProject } from '../../engine/templates';
import { useEditor } from '../store/store';
import { deleteAsset, getAsset, putAsset } from './assets';

const PROJECT_KEY = 'project:autosave';

let saveTimer = 0;
export type SaveStatus = 'saved' | 'pending' | 'error';
export const saveState = { status: 'saved' as SaveStatus, listeners: new Set<() => void>() };
function setStatus(s: SaveStatus) {
  saveState.status = s;
  saveState.listeners.forEach((fn) => fn());
}

/** Restore the autosaved project (if any) and start autosaving. Returns the restored project. */
export async function initPersistence(): Promise<Project | null> {
  let restored: Project | null = null;
  try {
    const raw = await get<string>(PROJECT_KEY);
    if (raw) {
      restored = migrateProject(JSON.parse(raw));
      useEditor.getState().setProject(restored);
    }
  } catch (err) {
    console.warn('Could not restore autosave', err);
  }
  // First visit (nothing autosaved): open the showcase demo, if this build ships one.
  // ?demo opens it on request (asks before replacing your work); ?nodemo skips it.
  const q = new URLSearchParams(location.search);
  if (!q.has('nodemo') && (!restored || (q.has('demo') && confirm('Open the showcase demo? It replaces the current project (save it first if you want to keep it).')))) {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}demo/slidendrive.demo.zip`);
      if (res.ok && (res.headers.get('content-type') ?? '').includes('zip')) {
        restored = await openProjectFile(new File([await res.blob()], 'slidendrive.demo.zip'));
      }
    } catch (err) {
      console.warn('Could not load the showcase demo', err);
    }
  }
  useEditor.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    setStatus('pending');
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      set(PROJECT_KEY, JSON.stringify(useEditor.getState().project))
        .then(() => setStatus('saved'))
        .catch((err) => {
          console.error('Autosave failed', err);
          setStatus('error');
        });
    }, 800);
  });
  return restored;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'production';
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveProjectZip(): Promise<void> {
  const project = useEditor.getState().project;
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project, null, 2));
  for (const a of project.assets) {
    const blob = await getAsset(a.id);
    if (blob) zip.file(`assets/${a.id}/${a.name}`, blob);
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  download(blob, `${slug(project.meta.title)}.demo.zip`);
}

/** Load a .demo.zip (or a bare project .json). */
export async function openProjectFile(file: File): Promise<Project> {
  let project: Project;
  if (file.name.endsWith('.json')) {
    project = migrateProject(JSON.parse(await file.text()));
  } else {
    const zip = await JSZip.loadAsync(file);
    const json = zip.file('project.json');
    if (!json) throw new Error('Not a demotool project: project.json missing');
    project = migrateProject(JSON.parse(await json.async('string')));
    for (const a of project.assets) {
      const entry = zip.file(`assets/${a.id}/${a.name}`);
      if (entry) await putAsset(new Blob([await entry.async('arraybuffer')], { type: a.mime }), a.name, a.id);
      else console.warn(`Asset missing from zip: ${a.name}`);
    }
  }
  useEditor.getState().setProject(project);
  return project;
}

export async function newProject(): Promise<Project> {
  const old = useEditor.getState().project;
  const p = defaultProject();
  useEditor.getState().setProject(p);
  // drop the old project's blobs; they're still in any saved zip
  await Promise.all(old.assets.map((a) => deleteAsset(a.id)));
  return p;
}
