// Blender-style 3D viewport interaction for the editor: a free view camera (orbit / pan / zoom), click to
// select, a move/rotate/scale gizmo, and modal G / R / S transforms with axis constraints, snapping and typed
// values. Edits preview through engine.paramOverrides and are committed as one undo step (auto-keyed when the
// param is animated). Nothing here is part of the exported player.
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { isSurfaceMesh } from '../../engine/render/outline';
import type { GraphNode, ParamValues, Project } from '../../engine/project';
import { keyTimeNow } from '../keyTime';
import { canvas, engine, transport } from '../runtime';
import { beginGesture, endGesture, useEditor } from '../store/store';
import { Gizmo2D } from './Gizmo2D';
import { PathEditor, type PathTool } from './PathEditor';

export type Tool = 'translate' | 'rotate' | 'scale';
export interface ViewUi {
  mode: 'camera' | 'free';
  tool: Tool;
  space: 'world' | 'local';
  grid: boolean;
  /** modal operator status line (empty when idle) */
  status: string;
  /** the frame has a 3D render (navigation and gizmos apply) */
  has3D: boolean;
  hasCamera: boolean;
  /** the frame has a Render 2D (the path tools work on it) */
  has2D: boolean;
  /** path tools: edit points, pen, pencil */
  pathTool: PathTool;
}

const DEG = Math.PI / 180;
const AXES: Record<'x' | 'y' | 'z', THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const AXIS_COLOR = { x: 0xff4060, y: 0x80e040, z: 0x4090ff };
const TRANSFORMABLE = new Set(['mesh', 'text', 'model', 'light', 'camera', 'array', 'particles', 'field', 'spline', 'sweep', 'extrude2d', 'lathe', 'terrain', 'trail', 'morph', 'metaballs', 'fracture', 'cloth']);

interface Modal {
  op: 'G' | 'R' | 'S';
  nodeId: string;
  type: string;
  start: { position: number[]; rotation: number[]; scale: number[] };
  m0: THREE.Vector2; // mouse at start (px, y down)
  eff: THREE.Vector2; // effective mouse (precision-scaled accumulation)
  last: THREE.Vector2;
  s0: THREE.Vector2; // object centre on screen
  axis: 'x' | 'y' | 'z' | null;
  plane: boolean; // Shift+axis: move/scale in the plane perpendicular to the axis
  typed: string;
  ctrl: boolean;
  values: Record<string, number[]>;
}

const findNode = (p: Project, id: string): { node: GraphNode; sceneId: string } | null => {
  for (const s of p.scenes) {
    const node = s.graph.nodes.find((n) => n.id === id);
    if (node) return { node, sceneId: s.id };
  }
  return null;
};

const isTextEntry = (el: Element | null) =>
  !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['range', 'checkbox', 'button', 'color'].includes((el as HTMLInputElement).type)) || (el as HTMLElement).isContentEditable || !!el.closest('.cm-editor'));

export class ViewController {
  readonly ui: ViewUi = { mode: 'camera', tool: 'translate', space: 'world', grid: true, status: '', has3D: false, hasCamera: false, has2D: false, pathTool: 'edit' };
  readonly paths: PathEditor;
  private gizmo2d: Gizmo2D;
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 2000);
  /** Shift+A menu requests (the React side shows the menu) */
  onAddMenu: ((x: number, y: number) => void) | null = null;

  private pivot = new THREE.Vector3(0, 0.6, 0);
  private dist = 6;
  private yaw = 0.6;
  private pitch = 0.35;

  private overlay = new THREE.Scene();
  private underlay = new THREE.Group();
  private tc: TransformControls;
  private proxy = new THREE.Object3D();
  private box = new THREE.BoxHelper(new THREE.Object3D(), 0xffa040);
  private camHelperCam = new THREE.PerspectiveCamera(45, 1, 0.1, 1.2);
  private camHelper = new THREE.CameraHelper(this.camHelperCam);
  private lightMarkers = new THREE.Group();
  private axisLine: THREE.Line;
  private guide: SVGLineElement;
  private svg: SVGSVGElement;

  private listeners = new Set<() => void>();
  private hovered = false;
  private mouse = new THREE.Vector2();
  private nav: { kind: 'orbit' | 'pan' | 'zoom'; last: THREE.Vector2 } | null = null;
  private click: THREE.Vector2 | null = null;
  private modal: Modal | null = null;
  private gizmoNode: string | null = null;
  private gizmoDragging = false;
  private disposers: (() => void)[] = [];

  constructor(private el: HTMLElement) {
    this.updateCamera();
    // floor grid (drawn inside the 3D pass so objects occlude it) + X / Z axis lines
    const grid = new THREE.GridHelper(40, 40, 0x555566, 0x2a2a33);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.6;
    const axisMat = (c: number) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.7 });
    const line = (a: THREE.Vector3, b: THREE.Vector3, c: number) => new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), axisMat(c));
    this.underlay.add(grid, line(new THREE.Vector3(-20, 0.001, 0), new THREE.Vector3(20, 0.001, 0), AXIS_COLOR.x), line(new THREE.Vector3(0, 0.001, -20), new THREE.Vector3(0, 0.001, 20), AXIS_COLOR.z));

    this.tc = new TransformControls(this.camera, canvas);
    this.tc.setSize(0.9);
    this.overlay.add(this.proxy, this.tc.getHelper(), this.box, this.camHelper, this.lightMarkers);
    this.tc.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      this.gizmoDragging = dragging;
      if (!dragging) this.commitGizmo();
    });
    this.tc.addEventListener('objectChange', () => this.previewGizmo());

    this.axisLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1000, 0, 0), new THREE.Vector3(1000, 0, 0)]), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.axisLine.visible = false;
    this.overlay.add(this.axisLine);
    this.box.visible = false;
    this.camHelper.visible = false;
    const c = (h: number) => new THREE.Color(h);
    this.camHelper.setColors(c(0xd0d0e0), c(0xd0d0e0), c(0x60c0ff), c(0xd0d0e0), c(0x606070));
    for (const h of [this.box, this.camHelper]) Object.assign(h.material as THREE.Material, { depthTest: false, transparent: true });

    // the dashed line from the object to the mouse during R / S
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'vp-guide');
    this.guide = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    this.svg.appendChild(this.guide);
    this.svg.style.display = 'none';
    el.appendChild(this.svg);
    this.gizmo2d = new Gizmo2D(el);
    this.paths = new PathEditor(el, (pathTool) => this.emit({ pathTool }), () => this.setMode('free'));

    const on = (t: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn, opts);
      this.disposers.push(() => t.removeEventListener(type, fn, opts));
    };
    on(el, 'pointerdown', (e) => this.onDown(e as PointerEvent));
    on(el, 'pointermove', (e) => this.onMove(e as PointerEvent));
    on(el, 'pointerup', (e) => this.onUp(e as PointerEvent));
    on(el, 'pointerenter', () => (this.hovered = true));
    on(el, 'pointerleave', () => (this.hovered = false));
    on(el, 'dblclick', (e) => {
      const m = this.px(e as MouseEvent);
      if (!this.modal && (this.paths.onDouble(m.x, m.y) || (this.paths.tool === 'edit' && this.gizmo2d.onDouble(m.x, m.y)))) e.preventDefault();
    });
    on(el, 'wheel', (e) => this.onWheel(e as WheelEvent), { passive: false });
    on(el, 'contextmenu', (e) => e.preventDefault());
    // capture: runs before the app-wide shortcuts (Space = play) so a modal operator can own its keys
    on(window, 'keydown', (e) => this.onKey(e as KeyboardEvent), { capture: true });
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.cancelModal();
    this.tc.detach();
    this.tc.dispose();
    this.svg.remove();
    this.paths.dispose();
    this.gizmo2d.dispose();
    engine.editorView = null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(patch: Partial<ViewUi>) {
    let changed = false;
    for (const [k, v] of Object.entries(patch)) if ((this.ui as unknown as Record<string, unknown>)[k] !== v) ((this.ui as unknown as Record<string, unknown>)[k] = v), (changed = true);
    if (changed) {
      Object.assign(this, { ui: { ...this.ui } }); // new identity for useSyncExternalStore
      for (const fn of this.listeners) fn();
    }
  }

  // ---------- public actions (toolbar) ----------

  setMode(mode: 'camera' | 'free'): void {
    if (mode === 'free' && this.ui.mode === 'camera') {
      this.syncEditingFrame();
      this.fromSceneCamera();
    }
    this.emit({ mode });
    engine.editorView = mode === 'free' ? { camera: this.camera, underlay: this.ui.grid ? this.underlay : undefined } : null;
  }
  setTool(tool: Tool): void {
    this.tc.setMode(tool);
    this.emit({ tool });
  }
  setSpace(space: 'world' | 'local'): void {
    this.tc.setSpace(space);
    this.emit({ space });
  }
  toggleGrid(): void {
    this.emit({ grid: !this.ui.grid });
    if (engine.editorView) engine.editorView.underlay = this.ui.grid ? this.underlay : undefined;
  }

  /** Numpad . — centre the view on the selected object (or everything). */
  frameSelected(): void {
    const sel = useEditor.getState().selectedNodeId;
    const box = new THREE.Box3();
    const obj = sel ? engine.frameObjects.get(sel) : undefined;
    const p = sel ? engine.frameParams.get(sel) : undefined;
    if (obj && !(obj.children.some((c) => (c as THREE.Light).isLight))) box.setFromObject(obj);
    else if (p?.position) box.setFromCenterAndSize(new THREE.Vector3().fromArray(p.position), new THREE.Vector3(1, 1, 1));
    else for (const o of engine.frameObjects.values()) box.expandByObject(o);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    if (this.ui.mode === 'camera') this.setMode('free');
    this.pivot.copy(sphere.center);
    this.dist = Math.max(0.5, (sphere.radius / Math.sin((this.camera.fov * DEG) / 2)) * 1.1);
    this.updateCamera();
  }

  /** Numpad 1 / 3 / 7 (Ctrl = opposite side). */
  viewAxis(which: 'front' | 'right' | 'top', opposite: boolean): void {
    if (this.ui.mode === 'camera') this.setMode('free');
    if (which === 'front') (this.yaw = opposite ? Math.PI : 0), (this.pitch = 0);
    if (which === 'right') (this.yaw = opposite ? -Math.PI / 2 : Math.PI / 2), (this.pitch = 0);
    if (which === 'top') (this.yaw = 0), (this.pitch = opposite ? -Math.PI / 2 + 1e-4 : Math.PI / 2 - 1e-4);
    this.updateCamera();
  }

  /** Ctrl+Alt+Numpad 0 — move the scene's camera node to the current view. */
  cameraToView(): void {
    if (this.ui.mode !== 'free') return;
    this.syncEditingFrame();
    const camId = this.sceneCameraId();
    if (!camId) return;
    const st = useEditor.getState();
    const f = findNode(st.project, camId);
    if (!f) return;
    st.setParams(camId, { position: this.camera.position.toArray(), target: this.pivot.toArray(), fov: [this.camera.fov] }, keyTimeNow(f.sceneId));
    this.setMode('camera');
  }

  // ---------- per frame ----------

  /** Called after engine.renderAt: syncs helpers and draws the overlay on top of the frame. */
  frame(): void {
    const cam = engine.lastCamera;
    const camId = this.sceneCameraId();
    this.paths.frame();
    this.gizmo2d.frame(this.paths.tool !== 'edit');
    this.emit({ has3D: !!cam, hasCamera: !!camId, has2D: this.paths.has2D(), ...(this.modal ? {} : { status: this.gizmo2d.status || this.paths.status() }) });
    const st = useEditor.getState();
    const sel = st.selectedNodeId;
    const f = sel ? findNode(st.project, sel) : null;
    const type = f?.node.type ?? '';
    const p = sel ? engine.frameParams.get(sel) : undefined;
    const inFrame = !!sel && (engine.frameObjects.has(sel) || engine.frameCameras.has(sel) || engine.frameFields.has(sel));

    // gizmo follows the selected object unless it is being dragged
    if (cam && inFrame && p && TRANSFORMABLE.has(type) && !this.modal && !this.paths.busy && (type !== 'camera' || this.ui.mode === 'free')) {
      if (this.gizmoNode !== sel) {
        this.tc.attach(this.proxy);
        this.gizmoNode = sel;
      }
      const posOnly = type === 'light' || type === 'camera';
      this.tc.showX = this.tc.showY = this.tc.showZ = true;
      if (posOnly && this.tc.mode !== 'translate') this.tc.setMode('translate');
      else if (!posOnly && this.tc.mode !== this.ui.tool) this.tc.setMode(this.ui.tool);
      if (!this.gizmoDragging) this.syncProxy(p, posOnly);
      this.tc.camera = cam;
      this.tc.enabled = true;
      this.tc.getHelper().visible = true;
    } else {
      if (this.gizmoNode) this.tc.detach();
      this.gizmoNode = null;
    }

    // selection box
    const obj = sel ? engine.frameObjects.get(sel) : undefined;
    const isLight = type === 'light';
    if (obj && !isLight && obj.visible) {
      this.box.setFromObject(obj);
      this.box.visible = true;
    } else this.box.visible = false;

    // light markers and the scene camera's frustum (free view only)
    this.lightMarkers.clear();
    if (cam) {
      for (const [id, o] of engine.frameObjects) {
        const n = findNode(st.project, id)?.node;
        if (n?.type !== 'light') continue;
        const lp = engine.frameParams.get(id);
        const lt = Math.round(lp?.lightType?.[0] ?? 0);
        if (!lp?.position || lt === 3 || lt === 4 || !o) continue;
        const m = new THREE.Mesh(LIGHT_GEO, id === sel ? LIGHT_MAT_SEL : LIGHT_MAT);
        m.position.fromArray(lp.position);
        m.scale.setScalar(cam.position.distanceTo(m.position) * 0.02);
        this.lightMarkers.add(m);
      }
    }
    // fields: their shape as a wireframe (sphere, box; a ramp shows as its box)
    if (cam) {
      for (const id of engine.frameFields) {
        const fp = engine.frameParams.get(id);
        if (!fp) continue;
        const shape = Math.round(fp.shape?.[0] ?? 0);
        if (shape === 5) continue; // everywhere
        if (shape === 6) {
          // object: the wired object's meshes, where the field carries them
          const fs = engine.frameFieldShapes.get(id);
          if (!fs) continue;
          const rootInv = fs.root.matrixWorld.clone().invert();
          fs.root.traverse((o) => {
            const src = o as THREE.Mesh;
            if (!isSurfaceMesh(src) || (src as THREE.InstancedMesh).isInstancedMesh) return;
            const m = new THREE.Mesh(src.geometry, id === sel ? FIELD_MAT_SEL : FIELD_MAT);
            m.matrixAutoUpdate = false;
            m.matrix.copy(fs.world).multiply(rootInv).multiply(src.matrixWorld);
            this.lightMarkers.add(m);
          });
          continue;
        }
        const m = new THREE.Mesh(shape === 0 || shape === 4 ? FIELD_SPHERE : FIELD_BOX, id === sel ? FIELD_MAT_SEL : FIELD_MAT);
        const r = fp.rotation ?? [0, 0, 0];
        const sc = fp.scale ?? [1.5, 1.5, 1.5];
        const k = fp.scaleAll?.[0] ?? 1;
        m.position.fromArray(fp.position ?? [0, 0, 0]);
        m.rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG);
        m.scale.set(sc[0] * k, sc[1] * k, sc[2] * k);
        this.lightMarkers.add(m);
      }
    }
    const sceneCam = (camId ? engine.frameCameras.get(camId) : undefined) ?? engine.lastSceneCamera;
    if (this.ui.mode === 'free' && sceneCam) {
      sceneCam.updateMatrixWorld();
      this.camHelperCam.position.copy(sceneCam.position);
      this.camHelperCam.quaternion.copy(sceneCam.quaternion);
      this.camHelperCam.fov = sceneCam.fov;
      this.camHelperCam.aspect = sceneCam.aspect;
      this.camHelperCam.far = Math.max(1, this.dist * 0.3);
      this.camHelperCam.updateProjectionMatrix();
      this.camHelperCam.updateMatrixWorld();
      this.camHelper.update();
      this.camHelper.visible = true;
    } else this.camHelper.visible = false;

    if (!cam) return;
    const r = engine.renderer;
    r.setRenderTarget(null);
    const auto = r.autoClear;
    r.autoClear = false;
    r.clearDepth();
    r.render(this.overlay, cam);
    r.autoClear = auto;
  }

  // ---------- camera ----------

  /** When starting an edit, sample the covered scene before using the previous frame's camera. */
  private syncEditingFrame() {
    const { selectedSceneId } = useEditor.getState();
    if (selectedSceneId && selectedSceneId !== engine.lastFrame.sceneId) engine.renderAt(transport.time(), selectedSceneId);
  }

  private sceneCameraId(): string | undefined {
    const { project, selectedNodeId } = useEditor.getState();
    const scene = project.scenes.find((s) => s.id === engine.lastFrame.sceneId);
    const cameras = scene?.graph.nodes.filter((node) => engine.frameCameras.has(node.id));
    return cameras?.find((node) => node.id === selectedNodeId)?.id
      ?? cameras?.find((node) => engine.frameCameras.get(node.id) === engine.lastSceneCamera)?.id
      ?? cameras?.[0]?.id;
  }

  private canNavigate(): boolean {
    if (engine.lastCamera) return true;
    if (this.ui.mode === 'free') return false;
    const { project, selectedSceneId } = useEditor.getState();
    const scene = project.scenes.find((s) => s.id === selectedSceneId);
    const t = transport.time();
    return !!scene?.graph.nodes.some((node) => node.type === 'render3d')
      && project.timeline.clips.some((clip) => clip.sceneId === selectedSceneId && t >= clip.start && t < clip.start + clip.duration);
  }

  private updateCamera() {
    const cp = Math.cos(this.pitch);
    const dir = new THREE.Vector3(cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw));
    this.camera.position.copy(this.pivot).addScaledVector(dir, this.dist);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.pivot);
    this.camera.near = Math.max(0.01, this.dist * 0.005);
    this.camera.far = Math.max(500, this.dist * 50);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** Start the free view where the scene camera is (Blender: leaving camera view keeps the framing). */
  private fromSceneCamera() {
    const camId = this.sceneCameraId();
    const sc = (camId ? engine.frameCameras.get(camId) : undefined) ?? engine.lastSceneCamera;
    if (!sc) return this.updateCamera();
    const tgt = camId ? engine.frameParams.get(camId)?.target : undefined;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sc.quaternion);
    this.dist = tgt ? Math.max(0.5, sc.position.distanceTo(new THREE.Vector3().fromArray(tgt))) : 5;
    this.pivot.copy(sc.position).addScaledVector(fwd, this.dist);
    this.yaw = Math.atan2(-fwd.x, -fwd.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(-fwd.y, -1, 1));
    this.camera.fov = sc.fov;
    this.updateCamera();
  }

  // ---------- pointer ----------

  private px(e: { clientX: number; clientY: number }) {
    const r = this.el.getBoundingClientRect();
    return new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
  }
  private size() {
    const r = this.el.getBoundingClientRect();
    return new THREE.Vector2(r.width, r.height);
  }
  private toScreen(v: THREE.Vector3, cam: THREE.Camera) {
    const s = this.size();
    const n = v.clone().project(cam);
    return new THREE.Vector2((n.x * 0.5 + 0.5) * s.x, (0.5 - n.y * 0.5) * s.y);
  }

  private onDown(e: PointerEvent) {
    this.mouse.copy(this.px(e));
    if (this.modal) {
      e.preventDefault();
      if (e.button === 0) this.confirmModal();
      else this.cancelModal();
      return;
    }
    if (e.button !== 1 && (this.paths.onDown(e, this.mouse.x, this.mouse.y) || (this.paths.tool === 'edit' && this.gizmo2d.onDown(e, this.mouse.x, this.mouse.y)))) {
      e.preventDefault();
      return;
    }
    const navBtn = e.button === 1 || (e.button === 0 && e.altKey);
    if (navBtn) {
      if (!this.canNavigate()) return;
      e.preventDefault();
      this.el.setPointerCapture(e.pointerId);
      if (this.ui.mode === 'camera') this.setMode('free');
      this.nav = { kind: e.shiftKey ? 'pan' : e.ctrlKey ? 'zoom' : 'orbit', last: this.mouse.clone() };
      return;
    }
    if (engine.lastCamera && e.button === 0 && !this.tc.dragging && this.tc.axis === null) this.click = this.mouse.clone();
  }

  private onMove(e: PointerEvent) {
    const m = this.px(e);
    const d = m.clone().sub(this.mouse);
    this.mouse.copy(m);
    if (this.modal) {
      this.modal.eff.addScaledVector(d, e.shiftKey ? 0.1 : 1);
      this.modal.ctrl = e.ctrlKey;
      this.updateModal();
      return;
    }
    if (!this.nav && (this.gizmo2d.onMove(e, m.x, m.y) || this.paths.onMove(e, m.x, m.y))) return;
    if (!this.nav) return;
    const n = this.nav;
    const dx = m.x - n.last.x;
    const dy = m.y - n.last.y;
    n.last.copy(m);
    if (n.kind === 'orbit') {
      this.yaw -= dx * 0.008;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.008, -Math.PI / 2 + 1e-3, Math.PI / 2 - 1e-3);
    } else if (n.kind === 'pan') {
      const k = (2 * this.dist * Math.tan((this.camera.fov * DEG) / 2)) / this.size().y;
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      this.pivot.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
    } else this.dist = Math.max(0.05, this.dist * Math.exp(dy * 0.01));
    this.updateCamera();
  }

  private onUp(e: PointerEvent) {
    if (this.paths.onUp(e) || this.gizmo2d.onUp(e)) return;
    if (this.nav) {
      this.nav = null;
      if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
      return;
    }
    const c = this.click;
    this.click = null;
    if (c && e.button === 0 && c.distanceTo(this.px(e)) < 4) this.pick(c, e.shiftKey);
  }

  private onWheel(e: WheelEvent) {
    if (this.modal || !this.canNavigate()) return;
    e.preventDefault();
    if (this.ui.mode === 'camera') this.setMode('free');
    this.dist = Math.max(0.05, this.dist * Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 100) * 0.0015));
    this.updateCamera();
  }

  /** Click: select the object under the mouse (lights / camera by their markers). */
  private pick(at: THREE.Vector2, _extend: boolean) {
    const cam = engine.lastCamera;
    if (!cam) return;
    const st = useEditor.getState();
    // markers first: lights and (in free view) the scene camera, within 14 px
    let best: string | null = null;
    let bestD = 14;
    const consider = (id: string, pos: number[] | undefined) => {
      if (!pos) return;
      const v = new THREE.Vector3().fromArray(pos);
      if (v.clone().project(cam).z > 1) return;
      const d = this.toScreen(v, cam).distanceTo(at);
      if (d < bestD) (bestD = d), (best = id);
    };
    for (const id of engine.frameObjects.keys()) if (findNode(st.project, id)?.node.type === 'light') consider(id, engine.frameParams.get(id)?.position);
    for (const id of engine.frameFields) consider(id, engine.frameParams.get(id)?.position ?? [0, 0, 0]);
    if (this.ui.mode === 'free') for (const id of engine.frameCameras.keys()) consider(id, engine.frameParams.get(id)?.position);
    if (!best) {
      const s = this.size();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((at.x / s.x) * 2 - 1, 1 - (at.y / s.y) * 2), cam);
      const owner = new Map<THREE.Object3D, string>();
      for (const [id, o] of engine.frameObjects) owner.set(o, id);
      const hits = ray.intersectObjects([...engine.frameObjects.values()].filter((o) => o.visible), true);
      for (const h of hits) {
        let o: THREE.Object3D | null = h.object;
        while (o && !owner.has(o)) o = o.parent;
        if (o) {
          best = owner.get(o)!;
          break;
        }
      }
    }
    if (best) st.selectNode(best);
  }

  // ---------- keyboard ----------

  private onKey(e: KeyboardEvent) {
    if (this.modal) return this.modalKey(e);
    if (!this.hovered || isTextEntry(document.activeElement) || isTextEntry(e.target as Element)) return;
    if (this.paths.onKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const st = useEditor.getState();
    const sel = st.selectedNodeId;
    const f = sel ? findNode(st.project, sel) : null;
    // the scene camera can't be moved while looking through it
    const transformable = !!f && TRANSFORMABLE.has(f.node.type) && !!engine.frameParams.get(sel!) && (f.node.type !== 'camera' || this.ui.mode === 'free');
    const mod = e.ctrlKey || e.metaKey;
    const handled = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    switch (e.code) {
      case 'Numpad0':
        handled();
        if (mod && e.altKey) this.cameraToView();
        else this.setMode(this.ui.mode === 'camera' ? 'free' : 'camera');
        return;
      case 'Numpad1':
        return handled(), this.viewAxis('front', mod);
      case 'Numpad3':
        return handled(), this.viewAxis('right', mod);
      case 'Numpad7':
        return handled(), this.viewAxis('top', mod);
      case 'Numpad4':
      case 'Numpad6':
      case 'Numpad8':
      case 'Numpad2':
        handled();
        if (this.ui.mode === 'camera') this.setMode('free');
        if (e.code === 'Numpad4') this.yaw -= 15 * DEG;
        if (e.code === 'Numpad6') this.yaw += 15 * DEG;
        if (e.code === 'Numpad8') this.pitch = Math.min(this.pitch + 15 * DEG, Math.PI / 2 - 1e-3);
        if (e.code === 'Numpad2') this.pitch = Math.max(this.pitch - 15 * DEG, -Math.PI / 2 + 1e-3);
        return this.updateCamera();
      case 'NumpadAdd':
      case 'NumpadSubtract':
        handled();
        if (this.ui.mode === 'camera') this.setMode('free');
        this.dist *= e.code === 'NumpadAdd' ? 0.85 : 1 / 0.85;
        return this.updateCamera();
      case 'NumpadDecimal':
      case 'KeyF':
        if (mod) return;
        return handled(), this.frameSelected();
      case 'KeyA':
        if (e.shiftKey && !mod) {
          handled();
          this.onAddMenu?.(this.mouse.x, this.mouse.y);
        }
        return;
      case 'KeyG':
      case 'KeyR':
      case 'KeyS':
        if (mod || !transformable) return;
        handled();
        if (e.altKey) return this.clearTransform(e.code === 'KeyG' ? 'position' : e.code === 'KeyR' ? 'rotation' : 'scale');
        if ((f!.node.type === 'light' || f!.node.type === 'camera') && e.code !== 'KeyG') return;
        return this.startModal(e.code === 'KeyG' ? 'G' : e.code === 'KeyR' ? 'R' : 'S');
      case 'KeyD':
        if (e.shiftKey && !mod && transformable && f!.node.type !== 'camera') {
          handled();
          const id = st.duplicateNode(sel!);
          if (id) requestAnimationFrame(() => requestAnimationFrame(() => this.startModal('G')));
        }
        return;
      case 'KeyX':
      case 'Delete':
        if (mod || !transformable || f!.node.type === 'camera') return;
        handled();
        st.removeNode(sel!);
        return;
      case 'KeyH':
        if (mod) return;
        if (e.altKey) {
          handled();
          return this.unhideAll();
        }
        if (!transformable || !f || !('visible' in f.node.params)) return;
        handled();
        st.setParam(sel!, 'visible', [(engine.frameParams.get(sel!)?.visible?.[0] ?? 1) >= 0.5 ? 0 : 1], keyTimeNow(f.sceneId));
        return;
    }
  }

  private clearTransform(name: 'position' | 'rotation' | 'scale') {
    const st = useEditor.getState();
    const sel = st.selectedNodeId;
    if (sel) st.resetParams(sel, [name]);
  }

  private unhideAll() {
    const st = useEditor.getState();
    const sceneId = engine.lastFrame.sceneId;
    const sc = st.project.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    beginGesture();
    for (const n of sc.graph.nodes) if ((n.params.visible?.[0] ?? 1) < 0.5) st.setParam(n.id, 'visible', [1], keyTimeNow(sc.id));
    endGesture();
  }

  // ---------- gizmo ----------

  private syncProxy(p: ParamValues, posOnly: boolean) {
    this.proxy.position.fromArray(p.position ?? [0, 0, 0]);
    if (posOnly) {
      this.proxy.rotation.set(0, 0, 0);
      this.proxy.scale.set(1, 1, 1);
    } else {
      const r = p.rotation ?? [0, 0, 0];
      this.proxy.rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG);
      this.proxy.scale.fromArray(p.scale ?? [1, 1, 1]);
    }
    this.proxy.updateMatrixWorld();
  }

  private gizmoValues(): Record<string, number[]> {
    const id = this.gizmoNode;
    const type = id ? findNode(useEditor.getState().project, id)?.node.type : '';
    const r = (v: number) => Math.round(v * 1e4) / 1e4;
    const out: Record<string, number[]> = { position: this.proxy.position.toArray().map(r) };
    if (type !== 'light' && type !== 'camera') {
      out.rotation = [this.proxy.rotation.x, this.proxy.rotation.y, this.proxy.rotation.z].map((v) => r(v / DEG));
      out.scale = this.proxy.scale.toArray().map(r);
    }
    return out;
  }

  private previewGizmo() {
    if (this.gizmoNode) engine.paramOverrides.set(this.gizmoNode, this.gizmoValues());
  }

  private commitGizmo() {
    const id = this.gizmoNode;
    if (!id) return;
    const values = engine.paramOverrides.get(id);
    engine.paramOverrides.delete(id);
    if (!values) return;
    const st = useEditor.getState();
    const f = findNode(st.project, id);
    if (f) st.setParams(id, values, keyTimeNow(f.sceneId));
  }

  // ---------- modal G / R / S ----------

  private startModal(op: 'G' | 'R' | 'S') {
    const cam = engine.lastCamera;
    const st = useEditor.getState();
    const id = st.selectedNodeId;
    const f = id ? findNode(st.project, id) : null;
    const p = id ? engine.frameParams.get(id) : undefined;
    if (!cam || !f || !p) return;
    const start = { position: [...(p.position ?? [0, 0, 0])], rotation: [...(p.rotation ?? [0, 0, 0])], scale: [...(p.scale ?? [1, 1, 1])] };
    const s0 = this.toScreen(new THREE.Vector3().fromArray(start.position), cam);
    this.modal = { op, nodeId: id!, type: f.node.type, start, m0: this.mouse.clone(), eff: this.mouse.clone(), last: this.mouse.clone(), s0, axis: null, plane: false, typed: '', ctrl: false, values: {} };
    this.tc.enabled = false;
    this.tc.getHelper().visible = false;
    this.updateModal();
  }

  private modalKey(e: KeyboardEvent) {
    const m = this.modal!;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'Escape') return this.cancelModal();
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') return this.confirmModal();
    if (e.code === 'KeyX' || e.code === 'KeyY' || e.code === 'KeyZ') {
      const a = e.code.slice(3).toLowerCase() as 'x' | 'y' | 'z';
      if (m.axis === a && m.plane === e.shiftKey) m.axis = null;
      else (m.axis = a), (m.plane = e.shiftKey);
    } else if (/^(Digit|Numpad)[0-9]$/.test(e.code)) m.typed += e.code.slice(-1);
    else if (e.code === 'Period' || e.code === 'NumpadDecimal') m.typed += m.typed.includes('.') ? '' : '.';
    else if (e.code === 'Minus' || e.code === 'NumpadSubtract') m.typed = m.typed.startsWith('-') ? m.typed.slice(1) : `-${m.typed}`;
    else if (e.code === 'Backspace') m.typed = m.typed.slice(0, -1);
    else if (e.code === 'KeyG' || e.code === 'KeyR' || e.code === 'KeyS') {
      // switch operator, keeping the start state
      const op = e.code === 'KeyG' ? 'G' : e.code === 'KeyR' ? 'R' : 'S';
      if ((m.type === 'light' || m.type === 'camera') && op !== 'G') return;
      m.op = op;
      m.m0.copy(this.mouse);
      m.eff.copy(this.mouse);
    } else if (e.key === 'Control') m.ctrl = true;
    this.updateModal();
  }

  private updateModal() {
    const m = this.modal;
    const cam = engine.lastCamera;
    if (!m || !cam) return;
    const typed = m.typed && m.typed !== '-' && m.typed !== '.' ? parseFloat(m.typed) : null;
    const axisV = m.axis ? AXES[m.axis] : null;
    const pos0 = new THREE.Vector3().fromArray(m.start.position);
    const values: Record<string, number[]> = {};
    const round = (v: number) => Math.round(v * 1e4) / 1e4;
    let info = '';

    if (m.op === 'G') {
      let delta = new THREE.Vector3();
      if (typed !== null) delta.copy(axisV ?? AXES.x).multiplyScalar(typed);
      else if (axisV && !m.plane) {
        const a = this.toScreen(pos0, cam);
        const b = this.toScreen(pos0.clone().add(axisV), cam);
        const dir = b.sub(a);
        const L = dir.length();
        const amount = L > 1e-3 ? m.eff.clone().sub(m.m0).dot(dir) / (L * L) : 0;
        delta.copy(axisV).multiplyScalar(amount);
      } else {
        const s = this.size();
        const ndc0 = pos0.clone().project(cam);
        const dm = m.eff.clone().sub(m.m0);
        const ndc1 = new THREE.Vector3(ndc0.x + (dm.x / s.x) * 2, ndc0.y - (dm.y / s.y) * 2, ndc0.z);
        delta = ndc1.unproject(cam).sub(pos0);
        if (axisV && m.plane) delta.addScaledVector(axisV, -delta.dot(axisV));
      }
      if (m.ctrl && typed === null) delta.set(snap(delta.x, 0.25), snap(delta.y, 0.25), snap(delta.z, 0.25));
      values.position = pos0.clone().add(delta).toArray().map(round);
      info = `D: ${delta.x.toFixed(3)}  ${delta.y.toFixed(3)}  ${delta.z.toFixed(3)}`;
    } else if (m.op === 'R') {
      const a0 = Math.atan2(m.m0.y - m.s0.y, m.m0.x - m.s0.x);
      const a1 = Math.atan2(m.eff.y - m.s0.y, m.eff.x - m.s0.x);
      let ang = typed !== null ? typed * DEG : a1 - a0;
      if (m.ctrl && typed === null) ang = snap(ang / DEG, 5) * DEG;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      // a positive turn about the view direction looks clockwise on screen, like the mouse angle (y down)
      let axis = fwd;
      if (axisV) {
        axis = axisV.clone();
        if (typed === null && axisV.dot(fwd) < 0) ang = -ang;
      }
      const r0 = m.start.rotation;
      const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(r0[0] * DEG, r0[1] * DEG, r0[2] * DEG));
      const q = new THREE.Quaternion().setFromAxisAngle(axis, ang).multiply(q0);
      const e = new THREE.Euler().setFromQuaternion(q);
      values.rotation = [e.x, e.y, e.z].map((v) => round(v / DEG));
      info = `${(ang / DEG).toFixed(1)}°`;
    } else {
      const d0 = Math.max(4, m.m0.distanceTo(m.s0));
      let k = typed !== null ? typed : m.eff.distanceTo(m.s0) / d0;
      if (m.ctrl && typed === null) k = snap(k, 0.1);
      const s0 = m.start.scale;
      const idx = m.axis ? { x: 0, y: 1, z: 2 }[m.axis] : -1;
      values.scale = s0.map((v, i) => round(idx < 0 ? v * k : m.plane ? (i === idx ? v : v * k) : i === idx ? v * k : v));
      info = `Scale ${k.toFixed(3)}`;
    }
    m.values = values;
    engine.paramOverrides.set(m.nodeId, values);

    // axis guide line and the dashed mouse line
    if (axisV) {
      this.axisLine.visible = true;
      this.axisLine.position.copy(pos0);
      this.axisLine.quaternion.setFromUnitVectors(AXES.x, axisV);
      (this.axisLine.material as THREE.LineBasicMaterial).color.setHex(AXIS_COLOR[m.axis!]);
    } else this.axisLine.visible = false;
    if (m.op !== 'G') {
      this.svg.style.display = '';
      this.guide.setAttribute('x1', String(m.s0.x));
      this.guide.setAttribute('y1', String(m.s0.y));
      this.guide.setAttribute('x2', String(this.mouse.x));
      this.guide.setAttribute('y2', String(this.mouse.y));
    } else this.svg.style.display = 'none';

    const opName = { G: 'Move', R: 'Rotate', S: 'Scale' }[m.op];
    const axisName = m.axis ? ` along ${m.plane ? `${m.axis.toUpperCase()}-plane (excl.)` : m.axis.toUpperCase()}` : '';
    this.emit({ status: `${opName}${axisName}  ${m.typed ? `[${m.typed}]  ` : ''}${info}   ·  X/Y/Z axis (Shift = plane) · type a value · Ctrl snap · Shift precise · LMB/Enter confirm · RMB/Esc cancel` });
  }

  private endModal() {
    const m = this.modal;
    this.modal = null;
    if (m) engine.paramOverrides.delete(m.nodeId);
    this.axisLine.visible = false;
    this.svg.style.display = 'none';
    this.tc.enabled = true;
    this.gizmoNode = null; // re-attach on the next frame
    this.emit({ status: '' });
    return m;
  }

  private confirmModal() {
    const m = this.endModal();
    if (!m || !Object.keys(m.values).length) return;
    const st = useEditor.getState();
    const f = findNode(st.project, m.nodeId);
    if (f) st.setParams(m.nodeId, m.values, keyTimeNow(f.sceneId));
  }

  cancelModal(): void {
    this.endModal();
  }

  /** Where a ray through the given viewport pixel meets the floor (y = 0), for dropping objects. */
  floorPoint(x: number, y: number): number[] {
    const cam = engine.lastCamera;
    if (!cam) return [0, 0, 0];
    const s = this.size();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / s.x) * 2 - 1, 1 - (y / s.y) * 2), cam);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (!hit || hit.distanceTo(cam.position) > 50) return [0, 0, 0];
    return hit.toArray().map((v) => Math.round(v * 100) / 100);
  }
}

const snap = (v: number, step: number) => Math.round(v / step) * step;
const LIGHT_GEO = new THREE.OctahedronGeometry(1, 0);
const FIELD_SPHERE = new THREE.IcosahedronGeometry(1, 2);
const FIELD_BOX = new THREE.BoxGeometry(1, 1, 1);
const FIELD_MAT = new THREE.MeshBasicMaterial({ color: 0x4fc3d9, wireframe: true, transparent: true, opacity: 0.25, depthTest: false });
const FIELD_MAT_SEL = new THREE.MeshBasicMaterial({ color: 0x4fc3d9, wireframe: true, transparent: true, opacity: 0.7, depthTest: false });
const LIGHT_MAT = new THREE.MeshBasicMaterial({ color: 0xffe070, wireframe: true, depthTest: false });
const LIGHT_MAT_SEL = new THREE.MeshBasicMaterial({ color: 0xffa040, wireframe: true, depthTest: false });
