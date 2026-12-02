// Paste copied nodes into one or more scenes, as independent copies or linked (shared settings).
import { useState } from 'react';
import { NODE_TYPES } from '../../engine/graph/graph';
import { nodeClipboard, useEditor } from '../store/store';

export function PasteDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const current = useEditor((s) => s.selectedSceneId);
  const clip = nodeClipboard.current;
  const [picked, setPicked] = useState<Set<string>>(() => new Set(current ? [current] : []));
  const [mode, setMode] = useState<'copy' | 'link'>('link');
  if (!clip) return null;
  const from = project.scenes.find((s) => s.id === clip.fromSceneId)?.name ?? 'a deleted scene';
  const names = clip.nodes.map((n) => n.name ?? NODE_TYPES[n.type]?.label ?? n.type).join(', ');
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const paste = () => {
    useEditor.getState().pasteNodes(
      project.scenes.filter((s) => picked.has(s.id)).map((s) => s.id),
      mode,
    );
    onClose();
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal paste-modal" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Enter' && picked.size && paste()}>
        <h3>
          Paste {clip.nodes.length > 1 ? `${clip.nodes.length} nodes` : 'node'}
          <span className="muted small"> · {names} (from {from})</span>
        </h3>
        <div className="paste-mode">
          <label className={mode === 'link' ? 'on' : ''}>
            <input type="radio" checked={mode === 'link'} onChange={() => setMode('link')} />
            <b>🔗 Linked</b>
            <span>One set of settings shared by every pasted copy and the original: change it in any scene and it changes in all of them. Keyframes stay per scene. Unlink a copy any time.</span>
          </label>
          <label className={mode === 'copy' ? 'on' : ''}>
            <input type="radio" checked={mode === 'copy'} onChange={() => setMode('copy')} />
            <b>⧉ Copy</b>
            <span>Independent nodes: each scene's copy has its own settings from now on.</span>
          </label>
        </div>
        <div className="paste-scenes-head">
          <span>Into scenes</span>
          <span>
            <button onClick={() => setPicked(new Set(project.scenes.map((s) => s.id)))}>All</button>{' '}
            <button onClick={() => setPicked(new Set(project.scenes.filter((s) => s.id !== clip.fromSceneId).map((s) => s.id)))}>All others</button>{' '}
            <button onClick={() => setPicked(new Set())}>None</button>
          </span>
        </div>
        <ul className="paste-scenes">
          {project.scenes.map((s) => (
            <li key={s.id}>
              <label>
                <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
                {s.name}
                {s.id === clip.fromSceneId && <span className="muted small"> (copied from here)</span>}
                {s.id === current && s.id !== clip.fromSceneId && <span className="muted small"> (current)</span>}
              </label>
            </li>
          ))}
        </ul>
        <p className="muted small">Effects go on top of each scene's chain (just before Output); 3D objects go into its Render 3D; anything else is added unwired.</p>
        <div className="modal-foot">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!picked.size} onClick={paste}>
            Paste {mode === 'link' ? 'linked' : 'copies'} into {picked.size} scene{picked.size === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
