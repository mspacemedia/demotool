import {
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FX } from '../../engine/fx';
import { presetByKey } from '../../engine/shaderLibrary';
import { PresetOptions } from './Inspector';
import { NODE_TYPES, type PortType } from '../../engine/graph/graph';
import { autoLayout, canConnect } from '../../engine/graph/ops';
import type { GraphNode, Scene } from '../../engine/project';
import { beginGesture, endGesture, nodeClipboard, useEditor } from '../store/store';
import { PasteDialog } from './PasteDialog';

/** Wire with a × button at its middle (on hover / when selected) that disconnects it. */
function DemoEdge(props: EdgeProps) {
  const [path, lx, ly] = getBezierPath(props);
  const [hover, setHover] = useState(false);
  const scene = (props.data as { sceneId?: string } | undefined)?.sceneId;
  return (
    <g onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <BaseEdge id={props.id} path={path} style={props.style} interactionWidth={18} />
      {(hover || props.selected) && scene && (
        <EdgeLabelRenderer>
          <button
            className="edge-x nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            title="Disconnect (or right-click / double-click the wire)"
            onMouseEnter={() => setHover(true)}
            onClick={() => useEditor.getState().disconnectEdge(scene, props.id)}
          >
            ×
          </button>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}
const edgeTypes = { demo: DemoEdge };

const PORT_COLOR: Record<PortType, string> = { image: '#8b6cff', object: '#2fa37a', camera: '#d9883c' };
const ICON: Record<string, string> = { image: '▨', scroller: '≋', sceneRef: '⧉', shader: '◐', render3d: '◆', camera: '⌖', mesh: '⬢', text: 'T', model: '⬡', light: '☀', bloom: '✺', output: '▣' };

type DemoData = { node: GraphNode; errors: number };
type DemoNode = Node<DemoData, 'demo'>;

function nodeTitle(n: GraphNode): string {
  if (n.name) return n.name;
  if (n.type === 'sceneRef') {
    const target = useEditor.getState().project.scenes.find((s) => s.id === n.data.sceneId);
    return `Scene: ${target?.name ?? '?'}`;
  }
  if (n.type === 'text') return `“${String(n.data.text ?? '')}”`;
  return NODE_TYPES[n.type]?.label ?? n.type;
}

function DemoNodeView({ data, selected }: NodeProps<DemoNode>) {
  const n = data.node;
  const def = NODE_TYPES[n.type];
  const inputs = Object.entries(def?.inputs ?? {});
  const outputs = Object.entries(def?.outputs ?? {});
  const fx = typeof n.data.fx === 'string';
  return (
    <div className={`gnode cat-${fx ? 'effect' : (def?.category ?? 'image')} ${selected ? 'sel' : ''}`}>
      <div className="gnode-head">
        <span className="icon">{ICON[n.type] ?? '•'}</span>
        <span className="title">{nodeTitle(n)}</span>
        {typeof n.data.linkId === 'string' && (
          <span className="link" title="Linked: shares its settings with copies in other scenes (unlink in the Inspector)">
            🔗
          </span>
        )}
        {data.errors > 0 && <span className="err">✖</span>}
      </div>
      <div className="gnode-ports">
        <div className="col">
          {inputs.map(([port, p]) => (
            <div className="port in" key={port}>
              <Handle type="target" position={Position.Left} id={port} style={{ background: PORT_COLOR[p.type] }} className={p.multi ? 'multi' : ''} />
              <span>{port}</span>
            </div>
          ))}
        </div>
        <div className="col right">
          {outputs.map(([port, type]) => (
            <div className="port out" key={port}>
              <span>{port}</span>
              <Handle type="source" position={Position.Right} id={port} style={{ background: PORT_COLOR[type] }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const nodeTypes = { demo: DemoNodeView };
const GRAPH_HINT =
  'Drag from a port to wire (colours must match) · right-click, double-click or × on a wire disconnects · drag a wire end off a port to unplug · Del removes · loops = feedback · wheel / two-finger pan · Ctrl+wheel or pinch zoom';

/** Positions for every node: stored ones, plus an automatic layout for nodes never placed. */
function positions(scene: Scene): Map<string, [number, number]> {
  const copy = structuredClone(scene);
  autoLayout(copy, true);
  return new Map(copy.graph.nodes.map((n) => [n.id, n.pos ?? [0, 0]]));
}

function GraphInner() {
  const project = useEditor((s) => s.project);
  const sceneId = useEditor((s) => s.selectedSceneId);
  const selectedNodeId = useEditor((s) => s.selectedNodeId);
  const compileErrors = useEditor((s) => s.compileErrors);
  const scene = project.scenes.find((s) => s.id === sceneId) as Scene | undefined;
  const st = useEditor.getState();
  const flow = useReactFlow();
  const wrap = useRef<HTMLDivElement>(null);
  const [nodes, setNodes] = useState<DemoNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const dragging = useRef(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [hasClip, setHasClip] = useState(!!nodeClipboard.current);
  useEffect(() => {
    const fn = () => setHasClip(!!nodeClipboard.current);
    nodeClipboard.listeners.add(fn);
    return () => void nodeClipboard.listeners.delete(fn);
  }, []);
  /** the graph selection (several with Shift-drag / Ctrl-click), else the selected node */
  const selectedIds = () => {
    const sel = nodes.filter((n) => n.selected && n.data.node.type !== 'output').map((n) => n.id);
    const one = useEditor.getState().selectedNodeId;
    return sel.length ? sel : one && scene?.graph.nodes.some((n) => n.id === one && n.type !== 'output') ? [one] : [];
  };
  const copy = () => scene && useEditor.getState().copyNodes(scene.id, selectedIds());
  const onGraphKey = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, select, .cm-editor')) return;
    // Del / Backspace: handled here, so it only acts while the Graph has focus (React Flow's own delete key
    // listens on the whole document, so Delete on a timeline clip used to remove the selected nodes too)
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && scene) {
      const gone = new Set(nodes.filter((n) => n.selected && n.deletable !== false).map((n) => n.id));
      const wires = edges.filter((x) => x.selected && !gone.has(x.source) && !gone.has(x.target));
      if (!gone.size && !wires.length) return;
      e.preventDefault();
      beginGesture();
      for (const id of gone) st.removeNode(id);
      for (const w of wires) st.disconnectEdge(scene.id, w.id);
      endGesture();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.code === 'KeyC') {
      if (copy()) e.preventDefault();
    } else if (e.code === 'KeyV' && nodeClipboard.current) {
      e.preventDefault();
      setPasteOpen(true);
    }
  };

  // store -> local React Flow state (keeping measured sizes)
  useEffect(() => {
    if (!scene) return setNodes([]);
    const pos = positions(scene);
    setNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return scene.graph.nodes.map((n) => {
        const p = pos.get(n.id)!;
        const old = prevById.get(n.id);
        return {
          ...old,
          id: n.id,
          type: 'demo' as const,
          position: dragging.current && old ? old.position : { x: p[0], y: p[1] },
          data: { node: n, errors: compileErrors[n.id]?.length ?? 0 },
          selected: n.id === selectedNodeId,
          deletable: n.type !== 'output',
        };
      });
    });
  }, [scene, selectedNodeId, compileErrors]);

  useEffect(() => {
    if (!scene) return setEdges([]);
    setEdges((prev) => {
      const sel = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return scene.graph.edges.map((e) => {
        const from = scene.graph.nodes.find((n) => n.id === e.from);
        const type = from ? NODE_TYPES[from.type]?.outputs[e.fromPort] : undefined;
        return {
          id: e.id,
          source: e.from,
          sourceHandle: e.fromPort,
          target: e.to,
          targetHandle: e.toPort,
          selected: sel.has(e.id),
          type: 'demo',
          data: { sceneId: scene.id },
          style: { stroke: type ? PORT_COLOR[type] : '#888', strokeWidth: 2 },
        };
      });
    });
  }, [scene]);

  // fit when switching scenes
  useEffect(() => {
    const id = setTimeout(() => flow.fitView({ padding: 0.2, duration: 200 }), 50);
    return () => clearTimeout(id);
  }, [sceneId, flow]);

  const onNodesChange = (changes: NodeChange<DemoNode>[]) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
    for (const c of changes) {
      if (c.type === 'position' && c.position) {
        if (c.dragging && !dragging.current) {
          dragging.current = true;
          beginGesture();
        }
        st.setNodePos(c.id, [Math.round(c.position.x), Math.round(c.position.y)]);
        if (c.dragging === false && dragging.current) {
          dragging.current = false;
          endGesture();
        }
      } else if (c.type === 'select' && c.selected) st.selectNode(c.id);
      else if (c.type === 'remove') st.removeNode(c.id);
    }
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    setEdges((eds) => applyEdgeChanges(changes, eds));
    for (const c of changes) if (c.type === 'remove' && scene) st.disconnectEdge(scene.id, c.id);
  };
  const onConnect = (c: Connection) => {
    if (scene && c.sourceHandle && c.targetHandle) st.connectPorts(scene.id, c.source, c.sourceHandle, c.target, c.targetHandle);
  };
  // drag a wire's end: drop it on another port to rewire, or on empty space to disconnect
  const reconnected = useRef(false);
  const onReconnectStart = () => (reconnected.current = false);
  const onReconnect = (old: Edge, c: Connection) => {
    reconnected.current = true;
    if (!scene || !c.sourceHandle || !c.targetHandle) return;
    beginGesture();
    st.disconnectEdge(scene.id, old.id);
    st.connectPorts(scene.id, c.source, c.sourceHandle, c.target, c.targetHandle);
    endGesture();
  };
  const onReconnectEnd = (_e: MouseEvent | TouchEvent, edge: Edge) => {
    if (!reconnected.current && scene) st.disconnectEdge(scene.id, edge.id);
    reconnected.current = false;
  };
  const cutEdge = (e: React.MouseEvent, edge: Edge) => {
    e.preventDefault(); // no browser menu
    if (scene) st.disconnectEdge(scene.id, edge.id);
  };
  const isValid = (c: Connection | Edge) => !!scene && !!c.sourceHandle && !!c.targetHandle && canConnect(scene, c.source, c.sourceHandle, c.target, c.targetHandle);

  const models = project.assets.filter((a) => a.kind === 'model');
  const images = project.assets.filter((a) => a.kind === 'image');
  const addAtCenter = (value: string) => {
    if (!scene || !value) return;
    const r = wrap.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    const pos: [number, number] = [Math.round(p.x - 80), Math.round(p.y - 30)];
    const [kind, arg] = value.split(':');
    if (kind === 'type') st.addNode(scene.id, arg, { pos });
    else if (kind === 'preset') {
      const pr = presetByKey(arg);
      if (pr) st.addNode(scene.id, 'shader', { pos, name: pr.label, data: { code: pr.code, ...(pr.channels ? { channels: pr.channels } : {}) } });
    }
    else if (kind === 'fx') {
      const def = FX.find((f) => f.key === arg)!;
      if (def.nodeType) st.addNode(scene.id, def.nodeType, { pos, name: def.label });
      else st.addNode(scene.id, 'shader', { pos, name: def.label, data: { code: def.code, fx: def.key } });
    } else if (kind === 'scene') {
      st.addNode(scene.id, 'sceneRef', { pos, data: { sceneId: arg } });
    } else if (kind === 'image') {
      const a = images.find((m) => m.id === arg);
      st.addNode(scene.id, 'image', { pos, name: a?.name.replace(/.[^.]+$/, ''), data: { assetId: a?.id ?? '' } });
    } else if (kind === 'model') {
      const a = models.find((m) => m.id === arg);
      if (a) st.addNode(scene.id, 'model', { pos, name: a.name.replace(/\.[^.]+$/, ''), data: { assetId: a.id } });
    }
  };

  const minimapColor = useMemo(() => (n: Node) => PORT_COLOR[(Object.values(NODE_TYPES[(n.data as DemoData).node.type]?.outputs ?? {})[0] as PortType) ?? 'image'] ?? '#555', []);

  if (!scene) return <div className="muted" style={{ padding: 12 }}>Select a scene.</div>;
  return (
    <div className="node-graph" ref={wrap} tabIndex={-1} onKeyDown={onGraphKey}>
      {pasteOpen && <PasteDialog onClose={() => setPasteOpen(false)} />}
      <div className="panel-bar">
        <select value="" onChange={(e) => addAtCenter(e.target.value)}>
          <option value="">+ Add node…</option>
          <optgroup label="Image">
            <option value="type:shader">Shader (fragment / Shadertoy)</option>
            {project.scenes
              .filter((s) => s.id !== scene.id)
              .map((s) => (
                <option key={s.id} value={`scene:${s.id}`}>
                  Scene output: {s.name}
                </option>
              ))}
            <option value="image:">Image (from Assets)</option>
            {images.map((a) => (
              <option key={a.id} value={`image:${a.id}`}>
                Image: {a.name}
              </option>
            ))}
            <option value="type:render3d">Render 3D</option>
            <option value="fx:merge">Merge layers (play images on top of each other)</option>
            <option value="fx:blendmask">Blend / mask (A + B through a mask)</option>
            <option value="fx:outerglow">Outer glow (halo around 3D objects)</option>
          </optgroup>
          <PresetOptions prefix="preset:" />
          <optgroup label="3D">
            <option value="type:camera">Camera</option>
            <option value="type:mesh">Mesh</option>
            <option value="type:text">3D Text</option>
            <option value="type:light">Light</option>
            <option value="type:array">Array (copies of an object)</option>
            <option value="type:particles">Particles (emitter)</option>
            {models.map((m) => (
              <option key={m.id} value={`model:${m.id}`}>
                Model: {m.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Effects (input → iChannel0)">
            {FX.map((f) => (
              <option key={f.key} value={`fx:${f.key}`}>
                {f.label}
              </option>
            ))}
          </optgroup>
        </select>
        <button onClick={copy} title="Copy the selected node(s) (Ctrl+C). Shift-drag or Ctrl-click to select several.">
          Copy
        </button>
        <button disabled={!hasClip} onClick={() => setPasteOpen(true)} title="Paste into this or other scenes, as linked or independent copies (Ctrl+V)">
          Paste…
        </button>
        <button onClick={() => st.tidyGraph(scene.id)} title="Auto-arrange nodes">
          Tidy
        </button>
        <button onClick={() => flow.fitView({ padding: 0.2, duration: 200 })}>Fit</button>
        <span className="hint" title={GRAPH_HINT}>
          {GRAPH_HINT}
        </span>
      </div>
      <div className="flow-host">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          edgesReconnectable
          onReconnectStart={onReconnectStart}
          onReconnect={onReconnect}
          onReconnectEnd={onReconnectEnd}
          onEdgeContextMenu={cutEdge}
          onEdgeDoubleClick={cutEdge}
          onPaneContextMenu={(e) => e.preventDefault()}
          onNodeContextMenu={(e) => e.preventDefault()}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          isValidConnection={isValid}
          deleteKeyCode={null}
          colorMode="dark"
          minZoom={0.2}
          panOnScroll
          zoomActivationKeyCode={['Control', 'Meta']}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#2a2c36" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={minimapColor} maskColor="rgba(10,10,14,0.7)" style={{ background: '#121317' }} />
        </ReactFlow>
      </div>
    </div>
  );
}

export function NodeGraph() {
  return (
    <ReactFlowProvider>
      <GraphInner />
    </ReactFlowProvider>
  );
}
