import { Fragment } from 'react';
import { inputEdges, nodeById, NODE_TYPES } from '../../engine/graph/graph';
import { effectChain, outputNode, renderObjects } from '../../engine/graph/ops';
import { openLibrary } from '../library/Library';
import type { GraphNode, Scene } from '../../engine/project';
import { errorSummary } from '../../engine/shaders/glsl';
import { beginGesture, endGesture, useEditor } from '../store/store';
import { toastUndo } from '../ui/toast';
import { pressable } from '../ui/pressable';

const ICON: Record<string, string> = {
  sceneRef: '⧉',
  image: '▨',
  shader: '◐',
  render3d: '◆',
  camera: '⌖',
  mesh: '⬢',
  text: 'T',
  model: '⬡',
  light: '☀',
  array: '▦',
  particles: '⁂',
  bloom: '✺',
  output: '▣',
};

/** Objects that can be put into an Array. */
const ARRAYABLE = new Set(['mesh', 'text', 'model', 'array']);

/** The object wired into an Array's / Particles' "object" input. */
function sourceOf(scene: Scene, n: GraphNode): GraphNode | undefined {
  if (n.type !== 'array' && n.type !== 'particles') return undefined;
  const e = inputEdges(scene.graph, n.id, 'object')[0];
  return e ? nodeById(scene.graph, e.from) : undefined;
}

function label(n: GraphNode): string {
  return n.name ?? (n.type === 'text' ? `“${String(n.data.text ?? '')}”` : NODE_TYPES[n.type]?.label ?? n.type);
}

function Row({ node, children }: { node: GraphNode; children?: React.ReactNode }) {
  const selected = useEditor((s) => s.selectedNodeId === node.id);
  const errList = useEditor((s) => s.compileErrors[node.id]);
  const errs = errList?.length ?? 0;
  const { selectNode } = useEditor.getState();
  return (
    <li className={selected ? 'active' : ''} {...pressable(() => selectNode(node.id))} aria-current={selected || undefined}>
      <span className="icon">{ICON[node.type] ?? '•'}</span>
      <span className="name">{label(node)}</span>
      {errs > 0 && (
        <span className="err" title={errorSummary(errList)}>
          ✖
        </span>
      )}
      <span className="row-actions" onClick={(e) => e.stopPropagation()}>
        {children}
      </span>
    </li>
  );
}

function RemoveBtn({ id }: { id: string }) {
  return (
    <button
      className="x"
      aria-label="Remove"
      title="Remove (Ctrl+Z to undo)"
      onClick={() => {
        useEditor.getState().removeNode(id);
        toastUndo('Removed the node');
      }}
    >
      ✕
    </button>
  );
}

export function Outliner() {
  const project = useEditor((s) => s.project);
  const sceneId = useEditor((s) => s.selectedSceneId);
  const selId = useEditor((s) => s.selectedNodeId);
  const scene = project.scenes.find((s) => s.id === sceneId) as Scene | undefined;
  const st = useEditor.getState();
  if (!scene) return <div className="outliner muted">Select a scene.</div>;

  const { source, chain } = effectChain(scene);
  const out = outputNode(scene);
  const r3d = scene.graph.nodes.find((n) => n.type === 'render3d');
  const objects = r3d ? renderObjects(scene, r3d.id) : [];
  const camEdge = r3d && inputEdges(scene.graph, r3d.id, 'camera')[0];
  const cam = camEdge ? nodeById(scene.graph, camEdge.from) : undefined;
  const bgEdge = r3d && inputEdges(scene.graph, r3d.id, 'background')[0];
  const bg = bgEdge ? nodeById(scene.graph, bgEdge.from) : undefined;
  const sources = objects.map((n) => sourceOf(scene, n)?.id);
  const listed = new Set([source?.id, out?.id, cam?.id, bg?.id, ...chain.map((n) => n.id), ...objects.map((n) => n.id), ...sources]);
  const others = scene.graph.nodes.filter((n) => !listed.has(n.id));
  const models = project.assets.filter((a) => a.kind === 'model');
  const images = project.assets.filter((a) => a.kind === 'image');

  return (
    <div className="outliner">
      <h3>{scene.name}</h3>

      <h4>Image chain</h4>
      <ul className="node-list">
        {out && <Row node={out} />}
        {[...chain].reverse().map((n, i) => (
          <Row key={n.id} node={n}>
            <button className="x" title="Apply later" disabled={i === 0} onClick={() => st.moveEffect(scene.id, n.id, 1)}>
              ↑
            </button>
            <button className="x" title="Apply earlier" disabled={i === chain.length - 1} onClick={() => st.moveEffect(scene.id, n.id, -1)}>
              ↓
            </button>
            <RemoveBtn id={n.id} />
          </Row>
        ))}
        {source && <Row node={source} />}
      </ul>
      <button
        className="add"
        onClick={() => {
          const id = scene.id;
          openLibrary({ title: 'Add an effect on top of the chain', tabs: ['effects'], onPick: (pick) => useEditor.getState().addEffect(id, pick.slice('fx:'.length)) });
        }}
      >
        + Add effect…
      </button>

      <h4>3D</h4>
      {!r3d ? (
        <button onClick={() => st.ensure3D(scene.id)} title="Adds Render 3D + camera + lights; the current image becomes the background">
          Make this scene 3D
        </button>
      ) : (
        <>
          <ul className="node-list">
            {r3d.id !== source?.id && <Row node={r3d} />}
            {cam && <Row node={cam} />}
            {bg && (
              <li className="muted small" {...pressable(() => st.selectNode(bg.id))}>
                <span className="icon">↳</span> background: {label(bg)}
              </li>
            )}
            {objects.map((n) => {
              const src = sourceOf(scene, n);
              return (
                <Fragment key={n.id}>
                  <Row node={n}>
                    {ARRAYABLE.has(n.type) && (
                      <button className="x" title="Make an array: copies of this object in a line, grid, circle, spiral…" onClick={() => st.makeArray(scene.id, n.id)}>
                        ▦
                      </button>
                    )}
                    <RemoveBtn id={n.id} />
                  </Row>
                  {src && (
                    <li className={`nested ${selId === src.id ? 'active' : ''}`} {...pressable(() => st.selectNode(src.id))}>
                      <span className="icon">↳</span>
                      <span className="icon">{ICON[src.type] ?? '•'}</span>
                      <span className="name">{label(src)}</span>
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ul>
          <div className="add-row">
            <button onClick={() => st.addObject(scene.id, 'text')}>+ Text</button>
            <button onClick={() => st.addObject(scene.id, 'mesh')}>+ Mesh</button>
            <button onClick={() => st.addObject(scene.id, 'light')}>+ Light</button>
            <button onClick={() => st.addObject(scene.id, 'particles')} title="A particle emitter (sparks, smoke, confetti…)">
              + Particles
            </button>
            <select
              value=""
              disabled={!models.length}
              title={models.length ? 'Add a model from Assets' : 'Import a glb / gltf / usdz in Assets first'}
              onChange={(e) => {
                const a = models.find((m) => m.id === e.target.value);
                if (a) st.addObject(scene.id, 'model', { assetId: a.id }, a.name.replace(/\.[^.]+$/, ''));
              }}
            >
              <option value="">+ Model…</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              value=""
              disabled={!images.length}
              title={images.length ? 'Show an image behind the 3D objects (replaces the current background)' : 'Import an image in Assets first'}
              onChange={(e) => {
                const a = images.find((m) => m.id === e.target.value);
                if (!a) return;
                beginGesture();
                st.addNode(scene.id, 'image', { name: a.name.replace(/.[^.]+$/, ''), data: { assetId: a.id } });
                const id = useEditor.getState().selectedNodeId;
                if (id) st.connectPorts(scene.id, id, 'image', r3d.id, 'background');
                endGesture();
              }}
            >
              <option value="">+ Background image…</option>
              {images.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {others.length > 0 && (
        <>
          <h4>Other nodes</h4>
          <ul className="node-list">
            {others.map((n) => (
              <Row key={n.id} node={n}>
                {n.type !== 'output' && <RemoveBtn id={n.id} />}
              </Row>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
