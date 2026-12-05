import { useRef, useState } from 'react';
import type { AssetRef } from '../../engine/project';
import { formatBytes, putAsset } from '../io/assets';
import { addAudioToTimeline } from '../runtime';
import { useEditor } from '../store/store';
import { toastUndo } from '../ui/toast';

const ICON: Record<AssetRef['kind'], string> = { audio: '♫', model: '⬢', image: '▣', font: 'A', other: '•' };

export function Assets() {
  const assets = useEditor((s) => s.project.assets);
  const audioClips = useEditor((s) => s.project.audioClips);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const importFiles = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      const ref = await putAsset(f, f.name);
      useEditor.getState().addAsset(ref);
      // the first audio file goes straight onto the timeline
      if (ref.kind === 'audio' && !useEditor.getState().project.audioClips.length) await addAudioToTimeline(ref);
    }
  };

  // the bytes stay in IndexedDB so undo can bring the asset back; New Project clears them
  const remove = (a: AssetRef) => {
    useEditor.getState().removeAsset(a.id);
    toastUndo(`Removed ${a.name}`);
  };

  return (
    <div
      className={`assets ${over ? 'drop' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void importFiles(e.dataTransfer.files);
      }}
    >
      <div className="panel-bar">
        <button onClick={() => input.current?.click()}>+ Import</button>
        <span className="hint">Drop audio, models (glb, gltf, usdz) or images (png, jpg, webp, hdr, exr) here</span>
        <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && importFiles(e.target.files)} />
      </div>
      <ul className="asset-list">
        {assets.length === 0 && <li className="muted">No assets yet.</li>}
        {assets.map((a) => (
          <li key={a.id}>
            <span className="icon">{ICON[a.kind]}</span>
            <span className="name" title={a.name}>
              {a.name}
            </span>
            <span className="muted small">{formatBytes(a.size)}</span>
            {a.kind === 'audio' && (
              <>
                {audioClips.some((c) => c.assetId === a.id) && <span className="tag">on timeline</span>}
                <button className="small-btn" title="Add as an audio clip at the playhead (first free audio track)" onClick={() => addAudioToTimeline(a)}>
                  + timeline
                </button>
              </>
            )}
            <button className="x" aria-label={`Remove ${a.name}`} title="Remove from project" onClick={() => remove(a)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
