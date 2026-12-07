// "Export HTML": the prebuilt single-file player template + this project + the assets it uses, in one .html file.
import { channelBindings } from '../../engine/channels';
import { usesPhysics } from '../../engine/physics/sim';
import type { AssetRef, Project } from '../../engine/project';
import { isTrackerFile } from '../../engine/tracker';
import { getAsset } from '../io/assets';
import { useEditor } from '../store/store';

const PLACEHOLDER = '<script id="demo-data" type="application/json">__DEMO_DATA__</script>';

/** Assets the project actually references (unused imports are left out of the file). */
export function usedAssets(project: Project): AssetRef[] {
  const ids = new Set<string>();
  for (const c of project.audioClips) ids.add(c.assetId);
  for (const s of project.scenes) {
    for (const n of s.graph.nodes) {
      if (typeof n.data.assetId === 'string') ids.add(n.data.assetId);
      if (typeof n.data.envAssetId === 'string') ids.add(n.data.envAssetId);
      if (typeof n.data.fontAssetId === 'string') ids.add(n.data.fontAssetId);
      if (n.type === 'shader') for (const b of channelBindings(n)) if (b.kind === 'image') ids.add(b.assetId);
    }
  }
  return project.assets.filter((a) => ids.has(a.id));
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function exportHtml(onProgress?: (msg: string) => void): Promise<{ blob: Blob; bytes: number; missing: string[] }> {
  const project = useEditor.getState().project;
  onProgress?.('Loading player…');
  const res = await fetch(`${import.meta.env.BASE_URL}_player/index.html`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Player template missing. Run "npm run build:player" (it also runs before npm run dev / build).');
  const template = await res.text();
  if (!template.includes(PLACEHOLDER)) throw new Error('Player template is out of date. Run "npm run build:player".');

  const assets: { ref: AssetRef; b64: string }[] = [];
  const missing: string[] = [];
  for (const ref of usedAssets(project)) {
    onProgress?.(`Embedding ${ref.name}…`);
    const blob = await getAsset(ref.id);
    if (blob) assets.push({ ref, b64: await blobToBase64(blob) });
    else missing.push(ref.name);
  }
  // the physics engine goes in only when a scene uses it (it is ~4 MB)
  let rapierScript = '';
  if (project.scenes.some((s) => s.graph.nodes.some(usesPhysics))) {
    onProgress?.('Embedding the physics engine…');
    const r = await fetch(`${import.meta.env.BASE_URL}_player/rapier.mjs`, { cache: 'no-store' });
    if (!r.ok) throw new Error('Physics engine missing from the player build. Run "npm run build:player".');
    const src = await r.text();
    if (src.includes('</')) throw new Error('Physics engine source cannot be embedded safely');
    rapierScript = `<script id="demo-rapier" type="text/plain">${src}</script>`;
  }
  let rapier2dScript = '';
  if (project.scenes.some((s) => s.graph.nodes.some((n) => n.type === 'physics2d'))) {
    onProgress?.('Embedding the 2D physics engine…');
    const r = await fetch(`${import.meta.env.BASE_URL}_player/rapier2d.mjs`, { cache: 'no-store' });
    if (!r.ok) throw new Error('2D physics engine missing from the player build. Run "npm run build:player".');
    const src = await r.text();
    if (src.includes('</')) throw new Error('2D physics engine source cannot be embedded safely');
    rapier2dScript = `<script id="demo-rapier2d" type="text/plain">${src}</script>`;
  }
  // the tracker player goes in only when the music includes a module (~2 MB as base64: its WebAssembly is
  // stored as raw bytes, NULs included, which an HTML parser would not leave alone)
  let openmptScript = '';
  if (usedAssets(project).some((a) => a.kind === 'audio' && isTrackerFile(a.name))) {
    onProgress?.('Embedding the tracker player…');
    const r = await fetch(`${import.meta.env.BASE_URL}_player/libopenmpt.mjs`, { cache: 'no-store' });
    if (!r.ok) throw new Error('Tracker player missing from the player build. Run "npm run build:player".');
    openmptScript = `<script id="demo-openmpt" type="text/plain">${await blobToBase64(await r.blob())}</script>`;
  }
  // '<' escaped so nothing inside the JSON can close the <script> tag
  const json = JSON.stringify({ project, assets }).replace(/</g, '\\u003c');
  const title = (project.meta.title || 'demo').replace(/[<&]/g, '');
  const html = template
    .replace(PLACEHOLDER, () => `<script id="demo-data" type="application/json">${json}</script>${rapierScript}${rapier2dScript}${openmptScript}`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`);
  const blob = new Blob([html], { type: 'text/html' });
  return { blob, bytes: blob.size, missing };
}
