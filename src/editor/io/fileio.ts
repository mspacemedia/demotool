// Save / Save as / Open with real files where the browser allows it (File System Access API: Chrome, Edge),
// so Ctrl+S writes back to the same .demo.zip. Elsewhere Save downloads a copy and Open uses a file picker.
import { useEditor } from '../store/store';
import { toast, toastError } from '../ui/toast';
import * as lib from './library';
import { buildZip, download, flushSave, noteFileSaved, openProjectFile, saveState, zipName } from './persist';

type PickerWindow = Window & {
  showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (o: unknown) => Promise<FileSystemFileHandle[]>;
};
const w = window as PickerWindow;
export const canSaveInPlace = typeof w.showSaveFilePicker === 'function';

const FILE_TYPES = [{ description: 'demotool project', accept: { 'application/zip': ['.zip'] } }];
const isAbort = (err: unknown) => (err as Error)?.name === 'AbortError';

type PermHandle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: string }) => Promise<string>;
  requestPermission?: (o: { mode: string }) => Promise<string>;
};
async function writable(h: PermHandle): Promise<boolean> {
  const o = { mode: 'readwrite' };
  if (!h.queryPermission) return true;
  if ((await h.queryPermission(o)) === 'granted') return true;
  return (await h.requestPermission?.(o)) === 'granted';
}

async function writeTo(h: FileSystemFileHandle): Promise<void> {
  const blob = await buildZip(useEditor.getState().project);
  const out = await h.createWritable();
  await out.write(blob);
  await out.close();
}

/** Ctrl+S: write back to the project's file; the first time, ask where (Save as). */
export async function saveProject(): Promise<void> {
  try {
    await flushSave(true);
    const h = saveState.id && canSaveInPlace ? await lib.getHandle(saveState.id) : null;
    if (h && (await writable(h as PermHandle))) {
      await writeTo(h);
      await noteFileSaved(h.name);
      toast(`Saved to ${h.name}`, { kind: 'ok' });
      return;
    }
    await saveProjectAs();
  } catch (err) {
    if (!isAbort(err)) toastError('Save failed', err);
  }
}

/** Ctrl+Shift+S: pick a file to save to (or download a copy where the browser can't write files). */
export async function saveProjectAs(): Promise<void> {
  const project = useEditor.getState().project;
  try {
    if (!canSaveInPlace) {
      const name = zipName(project);
      download(await buildZip(project), name);
      await noteFileSaved(name);
      toast(`Downloaded ${name}`, { kind: 'ok' });
      return;
    }
    const h = await w.showSaveFilePicker!({ suggestedName: saveState.fileName ?? zipName(project), types: FILE_TYPES });
    await flushSave(true);
    await writeTo(h);
    if (saveState.id) await lib.setHandle(saveState.id, h);
    await noteFileSaved(h.name);
    toast(`Saved to ${h.name}`, { kind: 'ok' });
  } catch (err) {
    if (!isAbort(err)) toastError('Save failed', err);
  }
}

/** Ctrl+O: open a .demo.zip (or project .json) into the library and the editor. */
export async function openProjectDialog(): Promise<void> {
  try {
    if (typeof w.showOpenFilePicker === 'function') {
      const [h] = await w.showOpenFilePicker({ types: [...FILE_TYPES, { description: 'Project JSON', accept: { 'application/json': ['.json'] } }] });
      const file = await h.getFile();
      await openProjectFile(file, file.name.endsWith('.zip') ? { handle: h } : {});
      toast(`Opened ${file.name}`, { kind: 'ok' });
      return;
    }
    const file = await new Promise<File | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.zip,.json';
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.click();
    });
    if (!file) return;
    await openProjectFile(file);
    toast(`Opened ${file.name}`, { kind: 'ok' });
  } catch (err) {
    if (!isAbort(err)) toastError('Could not open the project', err);
  }
}

/** Open a dropped / picked file without a handle (Save will ask where). */
export async function openDroppedFile(file: File): Promise<void> {
  try {
    await openProjectFile(file);
    toast(`Opened ${file.name}`, { kind: 'ok' });
  } catch (err) {
    toastError('Could not open the project', err);
  }
}
