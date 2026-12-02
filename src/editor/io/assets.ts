// Binary asset store: bytes in IndexedDB (survive reloads), metadata in the project document.
import { del, get, set } from 'idb-keyval';
import { newId, type AssetKind, type AssetRef } from '../../engine/project';
import { isTrackerFile } from '../../engine/tracker';

const cache = new Map<string, Blob>();
const key = (id: string) => `asset:${id}`;

const EXT_KIND: Record<string, AssetKind> = {
  mp3: 'audio', ogg: 'audio', wav: 'audio', flac: 'audio', m4a: 'audio', aac: 'audio', opus: 'audio',
  glb: 'model', gltf: 'model', usdz: 'model', usd: 'model', usda: 'model', usdc: 'model', fbx: 'model', obj: 'model',
  ttf: 'font', otf: 'font', woff: 'font',
  cube: 'image',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', avif: 'image', bmp: 'image', hdr: 'image', exr: 'image',
};

export function kindOf(name: string, mime = ''): AssetKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (EXT_KIND[ext]) return EXT_KIND[ext];
  if (isTrackerFile(name)) return 'audio';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('model/')) return 'model';
  return 'other';
}

export async function putAsset(file: Blob, name: string, id = newId('asset')): Promise<AssetRef> {
  cache.set(id, file);
  await set(key(id), file);
  return { id, name, kind: kindOf(name, file.type), mime: file.type || 'application/octet-stream', size: file.size };
}

export async function getAsset(id: string): Promise<Blob | undefined> {
  const hit = cache.get(id);
  if (hit) return hit;
  const blob = await get<Blob>(key(id));
  if (blob) cache.set(id, blob);
  return blob;
}

export async function deleteAsset(id: string): Promise<void> {
  cache.delete(id);
  await del(key(id));
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
