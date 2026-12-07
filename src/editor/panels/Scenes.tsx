// Scene management: the production's scenes (add, rename, duplicate, reorder, delete, put on the timeline),
// the master nodes, and production settings. Selecting a scene shows it in the Graph and Outliner.
import { useState } from 'react';
import { MASTER_SCOPE } from '../../engine/project';
import { snapToBeat } from '../../engine/transport';
import { transport } from '../runtime';
import { useEditor } from '../store/store';
import { openLibrary } from '../library/Library';
import { NodeParams } from './Inspector';
import { openShadertoyImport } from './ShadertoyImport';
import { toastUndo } from '../ui/toast';
import { pressable } from '../ui/pressable';

export function Scenes() {
  const project = useEditor((s) => s.project);
  const sceneId = useEditor((s) => s.selectedSceneId);
  const nodeId = useEditor((s) => s.selectedNodeId);
  const st = useEditor.getState();
  const masterSelected = project.master.some((n) => n.id === nodeId);
  // the project's notes (starters explain what to try) as a card on top, until hidden
  const notes = project.meta.notes?.trim() ?? '';
  const [hiddenNotes, setHiddenNotes] = useState<string | null>(null);
  const placeAtPlayhead = (id: string) => {
    const p = useEditor.getState().project;
    useEditor.getState().placeClip(id, Math.max(0, snapToBeat(transport.time(), p.bpm, p.beatOffset)));
  };

  return (
    <div className="inspector scenes-panel">
      {notes && hiddenNotes !== notes && (
        <div className="notes-card">
          <div className="notes-head">
            <b>Notes</b>
            <button className="icon-btn" aria-label="Hide the notes" title="Hide (edit them under Production)" onClick={() => setHiddenNotes(notes)}>
              ✕
            </button>
          </div>
          <p>{notes}</p>
        </div>
      )}
      <section>
        <h3>
          Scenes
          <span>
            <button
              className="add-scene"
              title="New fullscreen shader scene from a preset (Shadertoy-compatible)"
              onClick={() =>
                openLibrary({
                  title: 'New shader scene',
                  tabs: ['scenes'],
                  onPick: (id) => {
                    const key = id.slice('preset:'.length);
                    useEditor.getState().addScene('shader', key || undefined);
                  },
                })
              }
            >
              + Shader…
            </button>{' '}
            <button onClick={() => st.addScene('3d')} title="New 3D scene: shader backdrop, camera, lights and 3D text">
              + 3D
            </button>{' '}
            <button onClick={() => st.addScene('2d')} title="New 2D scene: shapes, text and a Duplicator in a Render 2D (motion graphics)">
              + 2D
            </button>{' '}
            <button onClick={() => openShadertoyImport()} title="Import a Shadertoy shader with all its passes (Common, Buffer A–D, Image) as a new scene">
              ⇩ Shadertoy
            </button>
          </span>
        </h3>
        <ul className="scene-cards">
          {project.scenes.map((s, i) => {
            const active = s.id === sceneId && !masterSelected;
            const clips = project.timeline.clips.filter((c) => c.sceneId === s.id);
            const is3D = s.graph.nodes.some((n) => n.type === 'render3d');
            return (
              <li key={s.id} className={active ? 'active' : ''} {...pressable(() => st.selectScene(s.id))} aria-current={active || undefined}>
                <div className="row">
                  <span className="kind" title={is3D ? '3D scene' : 'Shader scene'}>
                    {is3D ? '◆' : '◐'}
                  </span>
                  {active ? <input value={s.name} onClick={(e) => e.stopPropagation()} onChange={(e) => st.renameScene(s.id, e.target.value)} /> : <span className="scene-name">{s.name}</span>}
                </div>
                <div className="row meta">
                  {clips.length ? (
                    <span className="muted small">
                      {clips.length} clip{clips.length > 1 ? 's' : ''} · {s.graph.nodes.length} nodes
                    </span>
                  ) : (
                    <button
                      className="small-btn warn"
                      title="This scene is not on the timeline, so it never plays. Click to add a clip at the playhead."
                      onClick={(e) => {
                        e.stopPropagation();
                        placeAtPlayhead(s.id);
                      }}
                    >
                      not on timeline · + clip
                    </button>
                  )}
                  <span className="actions" onClick={(e) => e.stopPropagation()}>
                    {clips.length > 0 && (
                      <button title="Add another clip of this scene at the playhead" onClick={() => placeAtPlayhead(s.id)}>
                        + clip
                      </button>
                    )}
                    <button title="Move up" disabled={i === 0} onClick={() => st.moveScene(s.id, -1)}>
                      ↑
                    </button>
                    <button title="Move down" disabled={i === project.scenes.length - 1} onClick={() => st.moveScene(s.id, 1)}>
                      ↓
                    </button>
                    <button title="Duplicate scene (nodes, keys and modulators)" onClick={() => st.duplicateScene(s.id)}>
                      ⧉
                    </button>
                    {project.scenes.length > 1 && (
                      <button className="danger" aria-label={`Delete scene ${s.name}`} title="Delete scene and its clips (Ctrl+Z to undo)" onClick={() => (st.deleteScene(s.id), toastUndo(`Deleted scene "${s.name}"`))}>
                        ✕
                      </button>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <section>
        <h3>Master</h3>
        <ul className="scene-list">
          {project.master.map((n) => (
            <li
              key={n.id}
              className={n.id === nodeId ? 'active' : ''}
              onClick={() => st.selectNode(n.id === nodeId ? null : n.id)}
              title={n.id === nodeId ? 'Click to close' : 'Click to edit'}
            >
              {n.id === nodeId ? '▾' : '▸'} {n.type === 'video' ? '▣' : '♫'} {n.name ?? n.type}
              <span className="muted small" style={{ marginLeft: 'auto' }}>
                {n.type === 'video' ? 'fade, colour' : 'volume, filters'}
              </span>
            </li>
          ))}
        </ul>
        {project.master
          .filter((n) => n.id === nodeId)
          .map((n) => (
            <div key={n.id} className="master-params">
              <NodeParams project={project} scope={MASTER_SCOPE} node={n} />
            </div>
          ))}
      </section>
      <section>
        <h3>Production</h3>
        <div className="form">
          <label>Title</label>
          <input value={project.meta.title} onChange={(e) => st.setMeta({ title: e.target.value })} />
          <label>Author</label>
          <input value={project.meta.author} onChange={(e) => st.setMeta({ author: e.target.value })} />
          <label>Notes</label>
          <textarea rows={3} placeholder="Ideas, credits, to-dos…" value={project.meta.notes ?? ''} onChange={(e) => st.setMeta({ notes: e.target.value })} />
          <label>Length</label>
          <span>
            <input type="number" min={1} step={1} value={Number(project.duration.toFixed(2))} onChange={(e) => st.setDuration(Number(e.target.value))} /> s
          </span>
        </div>
      </section>
    </div>
  );
}
