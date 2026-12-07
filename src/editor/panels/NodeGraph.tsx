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
import { FX, fxNodeData } from '../../engine/fx';
import { presetByKey } from '../../engine/shaderLibrary';
import { openLibrary } from '../library/Library';
import type { LibTab } from '../library/catalog';
import { NODE_TYPES, primaryInput, type PortType } from '../../engine/graph/graph';
import { autoLayout, canConnect } from '../../engine/graph/ops';
import { errorSummary } from '../../engine/shaders/glsl';
import type { GraphNode, Scene } from '../../engine/project';
import { beginGesture, endGesture, nodeClipboard, useEditor } from '../store/store';
import { PasteDialog } from './PasteDialog';
import { GraphPreview } from './GraphPreview';
import { ShortcutsButton } from '../ShortcutsOverlay';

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

/** New geometry nodes connect to the selected node where it fits, and new objects go into the scene's Render 3D. */
function wireGeometry(scene: Scene, prevId: string | null, type: string) {
  const st = useEditor.getState();
  const id = st.selectedNodeId;
  const fresh = useEditor.getState().project.scenes.find((s) => s.id === scene.id) ?? scene;
  const prev = fresh.graph.nodes.find((n) => n.id === prevId);
  if (type === 'followPath' && id) return wireFollowPath(fresh, id, prev);
  // Extrude 2D: the selected 2D shape goes in (it can stay in its Render 2D too)
  if (type === 'extrude2d' && id && prev && isShapeNode(prev.type)) st.connectPorts(scene.id, prev.id, 'shape', id, 'shapes');
  if (!id || !prev) return wireObject(fresh, id, type);
  const has = (node: string, port: string) => fresh.graph.edges.some((e) => e.to === node && e.toPort === port);
  if (type === 'spline' && prev.type === 'followPath') st.connectPorts(scene.id, id, 'spline', prev.id, 'path');
  else if (type === 'spline') {
    if (prev.type === 'sweep') st.connectPorts(scene.id, id, 'spline', prev.id, has(prev.id, 'path') ? 'profile' : 'path');
    else if (prev.type === 'lathe') st.connectPorts(scene.id, id, 'spline', prev.id, 'profile');
    else if (prev.type === 'camera') st.connectPorts(scene.id, id, 'spline', prev.id, has(prev.id, 'path') ? 'targetPath' : 'path');
  } else if (prev.type === 'spline' && (type === 'sweep' || type === 'lathe')) st.connectPorts(scene.id, prev.id, 'spline', id, type === 'sweep' ? 'path' : 'profile');
  wireObject(fresh, id, type);
}
/**
 * Follow path: takes the selected 3D object's place (the object moves into it), and gets a new Spline to move
 * along, unless a Spline was selected (then that is the path).
 */
function wireFollowPath(scene: Scene, id: string, prev: GraphNode | undefined) {
  const st = useEditor.getState();
  const pos = scene.graph.nodes.find((n) => n.id === id)?.pos ?? [0, 0];
  if (prev?.type === 'spline') st.connectPorts(scene.id, prev.id, 'spline', id, 'path');
  else if (prev && NODE_TYPES[prev.type]?.outputs.object === 'object') {
    for (const e of scene.graph.edges.filter((x) => x.from === prev.id && x.fromPort === 'object')) {
      st.disconnectEdge(scene.id, e.id);
      st.connectPorts(scene.id, id, 'object', e.to, e.toPort);
    }
    st.connectPorts(scene.id, prev.id, 'object', id, 'object');
  }
  const after = useEditor.getState().project.scenes.find((s) => s.id === scene.id) ?? scene;
  if (!after.graph.edges.some((e) => e.from === id)) {
    const r3d = after.graph.nodes.find((n) => n.type === 'render3d');
    if (r3d) st.connectPorts(scene.id, id, 'object', r3d.id, 'objects');
  }
  if (prev?.type !== 'spline') {
    st.addNode(scene.id, 'spline', { pos: [pos[0] - 220, pos[1] + 120] });
    const spline = useEditor.getState().selectedNodeId;
    if (spline) st.connectPorts(scene.id, spline, 'spline', id, 'path');
    st.selectNode(id);
  }
}
/** 2D shapes: into the selected Group / Duplicator, else the scene's Render 2D; a selected shape goes into a new Group / Duplicator. */
/** Nodes that put out 2D shapes; wrappers take a selected shape's place (Group, Duplicator, modifiers, Follow). */
const isShapeNode = (type: string) => NODE_TYPES[type]?.outputs.shape === 'shape';
const SHAPE_NODES = { has: isShapeNode };
const WRAPPERS = new Set(['group2d', 'duplicator', 'trimPath', 'roundCorners', 'offsetPath', 'outlineStroke', 'boolean2d', 'resample2d', 'warp2d', 'follow2d', 'physics2d', 'pin2d', 'body2d']);
const EFFECTORS = new Set(['effNoise', 'effOscillator', 'effRandom', 'effStagger', 'effStep', 'effLookAt', 'effSpring', 'effSpectrum', 'effBeat', 'effSignal']);
function wireShape(scene: Scene, prevId: string | null, type: string) {
  const st = useEditor.getState();
  const id = st.selectedNodeId;
  if (!id) return;
  const fresh = useEditor.getState().project.scenes.find((s) => s.id === scene.id) ?? scene;
  const prev = fresh.graph.nodes.find((n) => n.id === prevId);
  if (EFFECTORS.has(type)) {
    // into the selected Duplicator / Group 2D (a Spring wraps a selected effector), else the only Duplicator
    if (type === 'effSpring' && prev && EFFECTORS.has(prev.type)) {
      for (const e of fresh.graph.edges.filter((x) => x.from === prev.id && x.fromPort === 'effector')) {
        st.disconnectEdge(scene.id, e.id);
        st.connectPorts(scene.id, id, 'effector', e.to, e.toPort);
      }
      return st.connectPorts(scene.id, prev.id, 'effector', id, 'effector');
    }
    const takers = fresh.graph.nodes.filter((n) => n.type === 'duplicator');
    const target = prev && (prev.type === 'duplicator' || prev.type === 'group2d') ? prev : takers.length === 1 ? takers[0] : undefined;
    if (target) st.connectPorts(scene.id, id, 'effector', target.id, 'effectors');
    return;
  }
  if (type === 'render2d') {
    // a new Render 2D takes the shapes that aren't wired anywhere yet
    for (const n of fresh.graph.nodes) if (SHAPE_NODES.has(n.type) && !fresh.graph.edges.some((e) => e.from === n.id)) st.connectPorts(scene.id, n.id, 'shape', id, 'shapes');
    return;
  }
  if (!SHAPE_NODES.has(type)) return;
  if (prev && type === 'connect2d' && SHAPE_NODES.has(prev.type)) {
    // lines through the selected shapes, drawn on top of them (they stay where they are)
    st.connectPorts(scene.id, prev.id, 'shape', id, 'shapes');
    const r2d = fresh.graph.nodes.find((n) => n.type === 'render2d');
    if (r2d) st.connectPorts(scene.id, id, 'shape', r2d.id, 'shapes');
    return;
  }
  if (prev && WRAPPERS.has(type) && SHAPE_NODES.has(prev.type)) {
    // wrap the selected shape: it moves into the new node, which takes its place
    const outs = fresh.graph.edges.filter((e) => e.from === prev.id && e.fromPort === 'shape');
    for (const e of outs) {
      st.disconnectEdge(scene.id, e.id);
      st.connectPorts(scene.id, id, 'shape', e.to, e.toPort);
    }
    st.connectPorts(scene.id, prev.id, 'shape', id, 'shapes');
    // Follow: the shape is the leader too (animate it, the links trail behind)
    if (type === 'follow2d') st.connectPorts(scene.id, prev.id, 'shape', id, 'leader');
    if (!outs.length) {
      const r2d = fresh.graph.nodes.find((n) => n.type === 'render2d');
      if (r2d) st.connectPorts(scene.id, id, 'shape', r2d.id, 'shapes');
    }
    return;
  }
  if (prev && (prev.type === 'group2d' || prev.type === 'duplicator' || prev.type === 'physics2d')) return st.connectPorts(scene.id, id, 'shape', prev.id, 'shapes');
  // a rope (or a Physics 2D's bodies) with nothing selected: into the scene's only Physics 2D
  const worlds = fresh.graph.nodes.filter((n) => n.type === 'physics2d' && n.id !== id);
  if (type === 'rope2d' && worlds.length === 1) return st.connectPorts(scene.id, id, 'shape', worlds[0].id, 'shapes');
  const r2d = prev?.type === 'render2d' ? prev : fresh.graph.nodes.find((n) => n.type === 'render2d');
  if (r2d) st.connectPorts(scene.id, id, 'shape', r2d.id, 'shapes');
}
function wireObject(scene: Scene, id: string | null, type: string) {
  if (!id || !['sweep', 'extrude2d', 'lathe', 'terrain', 'trail', 'morph', 'metaballs', 'fracture', 'cloth'].includes(type)) return;
  const r3d = scene.graph.nodes.find((n) => n.type === 'render3d');
  if (r3d) useEditor.getState().connectPorts(scene.id, id, 'object', r3d.id, 'objects');
}

/** A new Field acts on the node that was selected (Array, Particles, or a Render 3D for physics), else on the only Array / Particles. */
function wireField(scene: Scene, prevId: string | null) {
  const st = useEditor.getState();
  const field = st.selectedNodeId;
  if (!field) return;
  const takers = scene.graph.nodes.filter((n) => n.type === 'array' || n.type === 'particles');
  const prev = scene.graph.nodes.find((n) => n.id === prevId);
  if (prev && NODE_TYPES[prev.type]?.inputs.falloff) return st.connectPorts(scene.id, field, 'field', prev.id, 'falloff');
  const target = prev && (prev.type === 'array' || prev.type === 'particles' || prev.type === 'render3d' || prev.type === 'physics2d') ? prev : takers.length === 1 ? takers[0] : undefined;
  if (target) st.connectPorts(scene.id, field, 'field', target.id, 'fields');
}

const PORT_COLOR: Record<PortType, string> = { image: '#8b6cff', object: '#2fa37a', camera: '#d9883c', value: '#e0c341', field: '#4fc3d9', spline: '#e07fd0', shape: '#f08a4b', effector: '#ffcf6b' };
const ICON: Record<string, string> = { image: '▨', scroller: '≋', text2d: 'Aa', sceneRef: '⧉', shader: '◐', render3d: '◆', camera: '⌖', mesh: '⬢', text: 'T', model: '⬡', light: '☀', bloom: '✺', output: '▣', field: '◌', spline: '∿', sweep: '⌇', lathe: '⚱', terrain: '⛰', trail: '〰', morph: '⇋', metaballs: '◍', fracture: '✸', cloth: '⚑', render2d: '◇', rect2d: '▭', ellipse2d: '◯', polygon2d: '⬡', star2d: '★', line2d: '╱', path2d: '✒', textShape: 'A', group2d: '⧉', duplicator: '⁂', effNoise: '≈', effOscillator: '∿', effRandom: '⚄', effStagger: '⋰', effStep: '▚', effLookAt: '➹', effSpring: '⌇', effSpectrum: '▁▃▇', effBeat: '♩', effSignal: '⇢', trimPath: '✂', roundCorners: '◜', offsetPath: '◎', outlineStroke: '▢', boolean2d: '◑', resample2d: '⁘', warp2d: '≋', follow2d: '⋯', connect2d: '⋰', physics2d: '⤓', rope2d: '⛓', pin2d: '📌', body2d: '⚖', followPath: '⤳', extrude2d: '⬓' };

type DemoData = { node: GraphNode; errors: number; errorText?: string };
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
        {data.errors > 0 && (
          <span className="err" title={data.errorText} aria-label={`GLSL errors: ${data.errorText}`}>
            ✖
          </span>
        )}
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
  const [showPreview, setShowPreview] = useState(false);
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
    if (el.closest('input, textarea, select, .cm-editor, .graph-preview')) return;
    // Del / Backspace: handled here, so it only acts while the Graph has focus (React Flow's own delete key
    // listens on the whole document, so Delete on a timeline clip used to remove the selected nodes too)
    // Tab: add a node where the mouse is
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && scene) {
      e.preventDefault();
      openAdd(mouse.current ?? undefined);
      return;
    }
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
          data: { node: n, errors: compileErrors[n.id]?.length ?? 0, errorText: errorSummary(compileErrors[n.id]) },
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
  const onReconnectStart = () => {
    reconnected.current = false;
    newWire.current = false;
  };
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
  /** Add a library item at a screen point (default: the middle of the graph). Returns the new node's id. */
  const addAt = (value: string, at?: { x: number; y: number }, anchor: 'centre' | 'left' | 'right' = 'centre'): string | null => {
    if (!scene || !value) return null;
    const r = wrap.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition(at ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 });
    // centre on the point, or put the node's input (left) / output (right) side at it, for a dropped wire
    const dx = anchor === 'left' ? 0 : anchor === 'right' ? -180 : -80;
    const pos: [number, number] = [Math.round(p.x + dx), Math.round(p.y - 30)];
    const before = useEditor.getState().selectedNodeId;
    const count = scene.graph.nodes.length;
    addItem(value, pos);
    const after = useEditor.getState();
    const now = after.project.scenes.find((x) => x.id === scene.id);
    return now && now.graph.nodes.length > count && after.selectedNodeId !== before ? after.selectedNodeId : null;
  };
  const addAtCenter = (value: string) => void addAt(value);

  /** Where the mouse is over the graph (Tab adds there). */
  const mouse = useRef<{ x: number; y: number } | null>(null);
  /** a new wire being dragged (not an existing one being moved) */
  const newWire = useRef(false);

  /** Open the library to add a node at a point; with `wire`, connect it to the port the wire came from. */
  const openAdd = (at: { x: number; y: number } | undefined, wire?: { nodeId: string; port: string; side: 'source' | 'target' }) => {
    if (!scene) return;
    const sceneId = scene.id;
    let tabs: LibTab[] = ['nodes', 'scenes', 'effects'];
    if (wire) {
      const from = scene.graph.nodes.find((n) => n.id === wire.nodeId);
      const type = from && (wire.side === 'source' ? NODE_TYPES[from.type]?.outputs[wire.port] : NODE_TYPES[from.type]?.inputs[wire.port]?.type);
      if (type === 'image') tabs = wire.side === 'source' ? ['effects', 'nodes'] : ['scenes', 'nodes', 'effects'];
      else tabs = ['nodes'];
    }
    openLibrary({
      title: wire ? 'Add a node and connect it' : 'Add a node here',
      tabs,
      onPick: (id) => {
        beginGesture();
        const added = addAt(id === 'preset:' ? 'type:shader' : id, at, wire ? (wire.side === 'source' ? 'left' : 'right') : 'centre');
        if (added && wire) autoWire(sceneId, added, wire);
        endGesture();
      },
    });
  };

  /** Connect a new node to the port a dropped wire came from: its first matching input (or output). */
  const autoWire = (sceneId: string, added: string, wire: { nodeId: string; port: string; side: 'source' | 'target' }) => {
    const sc = useEditor.getState().project.scenes.find((x) => x.id === sceneId);
    const node = sc?.graph.nodes.find((n) => n.id === added);
    if (!sc || !node) return;
    const def = NODE_TYPES[node.type];
    if (wire.side === 'source') {
      const first = primaryInput(node);
      const ports = [...(first ? [first] : []), ...Object.keys(def?.inputs ?? {})];
      const port = ports.find((p) => canConnect(sc, wire.nodeId, wire.port, added, p));
      if (port) st.connectPorts(sceneId, wire.nodeId, wire.port, added, port);
    } else {
      const port = Object.keys(def?.outputs ?? {}).find((p) => canConnect(sc, added, p, wire.nodeId, wire.port));
      if (port) st.connectPorts(sceneId, added, port, wire.nodeId, wire.port);
    }
  };

  const addItem = (value: string, pos: [number, number]) => {
    if (!scene) return;
    const [kind, arg] = value.split(':');
    if (kind === 'type') {
      const prev = useEditor.getState().selectedNodeId;
      // the first Render 2D becomes the scene's picture, like a Render 3D added from the 3D menu
      if (arg === 'render2d' && !scene.graph.nodes.some((n) => n.type === 'render2d')) {
        st.ensure2D(scene.id);
        const id = useEditor.getState().selectedNodeId;
        if (id) st.setNodePos(id, pos);
      } else st.addNode(scene.id, arg, { pos });
      if (arg === 'field') wireField(scene, prev);
      else if (arg === 'render2d' || SHAPE_NODES.has(arg) || EFFECTORS.has(arg)) wireShape(scene, prev, arg);
      else wireGeometry(scene, prev, arg);
    }
    else if (kind === 'preset') {
      const pr = presetByKey(arg);
      if (pr) st.addNode(scene.id, 'shader', { pos, name: pr.label, data: { code: pr.code, ...(pr.channels ? { channels: pr.channels } : {}) } });
    }
    else if (kind === 'fx') {
      const def = FX.find((f) => f.key === arg)!;
      if (def.nodeType) st.addNode(scene.id, def.nodeType, { pos, name: def.label });
      else st.addNode(scene.id, 'shader', { pos, name: def.label, data: fxNodeData(def, project.assets) });
      // 3D pass effects: wire the scene's Render 3D outputs they read
      const added = useEditor.getState().selectedNodeId;
      const r3d = scene.graph.nodes.find((n) => n.type === 'render3d');
      if (added && r3d) for (const [toPort, fromPort] of Object.entries(def.passes ?? {})) st.connectPorts(scene.id, r3d.id, fromPort, added, toPort);
      for (const [k, v] of Object.entries(def.params ?? {})) if (added) st.setParam(added, k, v, 0);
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
    <div className="node-graph" ref={wrap} tabIndex={-1} onKeyDown={onGraphKey} onMouseMove={(e) => (mouse.current = { x: e.clientX, y: e.clientY })} onMouseLeave={() => (mouse.current = null)}>
      {pasteOpen && <PasteDialog onClose={() => setPasteOpen(false)} />}
      <div className="panel-bar">
        <button onClick={() => openLibrary({ title: 'Add a node to this scene', tabs: ['nodes', 'scenes', 'effects'], onPick: (id) => addAtCenter(id === 'preset:' ? 'type:shader' : id) })} title="Add a node: shaders, effects, Render 3D and 3D objects, other scenes, images and models">
          + Add node…
        </button>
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
        <button className="graph-preview-toggle" aria-expanded={showPreview} onClick={() => setShowPreview(!showPreview)}>Preview</button>
        <span className="hint">Right-click or Tab to add · drag a wire to empty space for a matching node</span>
        <ShortcutsButton title={GRAPH_HINT} />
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
          onPaneContextMenu={(e) => {
            e.preventDefault();
            openAdd({ x: e.clientX, y: e.clientY });
          }}
          onConnectStart={() => (newWire.current = true)}
          onConnectEnd={(e, c) => {
            const fresh = newWire.current;
            newWire.current = false;
            // a new wire let go over empty space: offer a node to plug into it
            if (!fresh || c.isValid || c.toNode || !c.fromNode || !c.fromHandle?.id) return;
            const pt = 'changedTouches' in e ? e.changedTouches[0] : e;
            openAdd({ x: pt.clientX, y: pt.clientY }, { nodeId: c.fromNode.id, port: c.fromHandle.id, side: c.fromHandle.type });
          }}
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
        {showPreview && <GraphPreview sceneId={scene.id} node={scene.graph.nodes.find((node) => node.id === selectedNodeId)} />}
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
