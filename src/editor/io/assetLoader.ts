// Decodes project assets (images, models, fonts) and hands them to the engine.
import type { Engine } from '../../engine/engine';
import { decodeImage, parseModel, setDracoPath } from '../../engine/loaders';
import { modelClipNames } from '../../engine/modelMotion';
import type { AssetRef } from '../../engine/project';
import { getAsset } from './assets';

setDracoPath(`${import.meta.env.BASE_URL}draco/`);

export interface LoadedModelInfo {
  clipNames: string[];
}

/** Keeps the engine supplied with every image/model/font asset of the project. */
export class AssetLoader {
  private loaded = new Map<string, Promise<void>>();
  readonly modelInfo = new Map<string, LoadedModelInfo>();
  onModelLoaded: ((assetId: string, info: LoadedModelInfo) => void) | null = null;
  onError: ((asset: AssetRef, err: Error) => void) | null = null;

  constructor(private engine: Engine) {}

  sync(assets: AssetRef[]): void {
    for (const a of assets) {
      if (this.loaded.has(a.id) || (a.kind !== 'image' && a.kind !== 'model' && a.kind !== 'font')) continue;
      this.loaded.set(
        a.id,
        this.load(a).catch((err: Error) => {
          console.error(`Asset ${a.name} failed`, err);
          this.onError?.(a, err);
        }),
      );
    }
  }

  private async load(a: AssetRef): Promise<void> {
    const blob = await getAsset(a.id);
    if (!blob) throw new Error('asset bytes missing (re-import the file)');
    await loadAssetInto(this.engine, a, blob, (info) => {
      this.modelInfo.set(a.id, info);
      this.onModelLoaded?.(a.id, info);
    });
  }
}

/** Decode one asset and give it to an engine (shared with the standalone player). */
export async function loadAssetInto(engine: Engine, a: AssetRef, blob: Blob, onModel?: (info: LoadedModelInfo) => void): Promise<void> {
  if (a.kind === 'image') {
    engine.setImage(a.id, await decodeImage(a.name, blob));
  } else if (a.kind === 'model') {
    const src = await parseModel(a.name, await blob.arrayBuffer());
    engine.setModel(a.id, src);
    onModel?.({ clipNames: modelClipNames(src.animations) });
  } else if (a.kind === 'font') {
    engine.setFont(a.id, await blob.arrayBuffer());
  }
}
