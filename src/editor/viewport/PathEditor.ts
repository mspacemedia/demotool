// Path tools for the viewport. Edit mode: the selected Path 2D's points and Bezier handles, or the selected
// Spline's 3D points (selecting a Camera or Follow path edits the Spline it follows), can be dragged; double-click
// the curve to add a point, Delete removes the selected ones. Pen (P): click adds a corner point, click and drag
// pulls out smooth handles, clicking the first point closes the path. Pencil (Shift+P, 2D): draw freehand.
// Edits preview through engine.paramOverrides and commit as one undo step (auto-keyed when animated), like the
// 3D gizmos. Nothing here is part of the exported player.
import * as THREE from 'three';
import { NODE_TYPES } from '../../engine/graph/graph';
import { pointCount } from '../../engine/graph/points';
import type { GraphNode, ParamValues, Project } from '../../engine/project';
import { makeCurve } from '../../engine/render/geometry/spline';
import { fitStroke, flattenBezier, insertOnSegment, nearestOnPath, POINT_MODE, type BezierPoint, type V2 } from '../../engine/shape2d/bezier';
import { apply } from '../../engine/shape2d/geom';
import { transformOf } from '../../engine/shape2d/style';
import type { Affine } from '../../engine/shape2d/types';
import { keyTimeNow } from '../keyTime';
import { engine } from '../runtime';
import { beginGesture, endGesture, findNode, useEditor } from '../store/store';

export type PathTool = 'edit' | 'pen' | 'pencil';

type Pt = { a: number[]; hin: number[]; hout: number[] };
type Hit = { kind: 'anchor' | 'hin' | 'hout'; i: number } | { kind: 'curve'; seg: number; t: number; world?: number[] };

interface Target {
  kind: '2d' | '3d';
  node: GraphNode;
  sceneId: string;
  pts: Pt[];
  closed: boolean;
  modes: number[];
  toPx(local: number[]): V2 | null;
  /** the local point under a pixel: 2D exact; 3D on the plane facing the view through `ref` (local) */
  fromPx(x: number, y: number, ref: number[] | null, snap: boolean): number[] | null;
  /** the curve on screen, for drawing */
  curvePx(): V2[][];
}

type Drag =
  | { kind: 'move'; grab: number; orig: Map<number, number[]>; off: number[]; ref: number[]; moved: boolean }
  | { kind: 'handle'; i: number; which: 'hin' | 'hout'; free: boolean }
  | { kind: 'pull'; i: number; backwards: boolean; moved: boolean; alt: boolean }
  | { kind: 'pencil'; pts: V2[] };

const HIT = 8;
const R = (v: number) => Math.round(v * 100) / 100;
const DEG = Math.PI / 180;
const SPLINE_HOSTS = new Set(['camera', 'followPath']);

function invAffine(m: Affine): Affine {
  const [a, b, c, d, tx, ty] = m;
  const det = a * d - b * c || 1e-12;
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
  return [ia, ib, ic, id, -(ia * tx + ic * ty), -(ib * tx + id * ty)];
}

const fresh = (): Project => useEditor.getState().project;

export class PathEditor {
  tool: PathTool = 'edit';
  private sel = new Set<number>();
  private selNode: string | null = null;
  private drag: Drag | null = null;
  private values: Record<string, number[]> = {};
  private modes: number[] | null = null;
  /** pen: the path being continued, and from which end */
  private cont: { nodeId: string; end: 'start' | 'end' } | null = null;
  /** pen in 3D: the first point of a new spline, until the second click makes it */
  private pending: number[] | null = null;
  private mouse: V2 = [0, 0];
  private hover: Hit | null = null;
  private svg: SVGSVGElement;

  /** a new camera path is wired to its camera when the pen finishes (looking through it, the view would jump) */
  private wireLater: { sceneId: string; spline: string; host: string } | null = null;

  constructor(private el: HTMLElement, private onTool: (t: PathTool) => void, private freeView: () => void) {
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'vp-paths');
    el.appendChild(this.svg);
  }

  dispose(): void {
    this.cancel();
    this.svg.remove();
  }

  setTool(t: PathTool): void {
    if (t === this.tool) return;
    this.finishPen();
    this.tool = t;
    if (t === 'pen') {
      // drawing a camera's path: from the free view (which starts where the camera is), not through the camera
      const st = useEditor.getState();
      const sel = st.selectedNodeId ? findNode(st.project, st.selectedNodeId)?.node : undefined;
      if (sel?.type === 'camera' && engine.lastCamera) this.freeView();
    }
    // the pen continues the selected open path from its selected end
    const tg = t === 'pen' ? this.target() : null;
    if (tg && !tg.closed && tg.pts.length && this.sel.size === 1) {
      const i = [...this.sel][0];
      if (i === 0 || i === tg.pts.length - 1) this.cont = { nodeId: tg.node.id, end: i === 0 && tg.pts.length > 1 ? 'start' : 'end' };
    }
    this.onTool(t);
  }

  /** Points are selected, so the 3D gizmo of the whole spline steps aside. */
  get busy(): boolean {
    return this.sel.size > 0 || !!this.drag || this.tool !== 'edit';
  }

  /** The viewport shows a Render 2D (its camera is known). */
  has2D(): boolean {
    return !!engine.frame2DView;
  }

  status(): string {
    if (this.tool === 'pen') {
      return this.cont
        ? 'Pen: click = corner · drag = smooth · click the first point to close · Enter / Esc = finish · Ctrl snap'
        : this.pending
          ? 'Pen (3D): click the second point to make the spline · Esc cancel'
          : 'Pen: click to start a path (2D: a Path, 3D: a Spline; with a Camera or Follow path selected it becomes its path) · P = back to editing';
    }
    if (this.tool === 'pencil') return 'Pencil: drag to draw a path freehand · P = back to editing';
    const tg = this.target();
    if (!tg) return '';
    const n = this.sel.size;
    return `${tg.kind === '2d' ? 'Path' : 'Spline'}: ${n ? `${n} point${n > 1 ? 's' : ''} selected · ` : ''}drag points${tg.kind === '2d' ? ' and handles (Alt = break / pull handles)' : ''} · Shift+click add to selection · double-click the line = add a point · Delete = remove · Ctrl snap · P pen`;
  }

  // ---------- the target ----------

  /** The path being edited: the selected Path 2D (drawn points, no wired spline) or Spline (or a Camera's / Follow path's spline). */
  target(): Target | null {
    const st = useEditor.getState();
    let id = st.selectedNodeId;
    if (!id) return null;
    let f = findNode(st.project, id);
    if (!f) return null;
    if (SPLINE_HOSTS.has(f.node.type)) {
      const sc = st.project.scenes.find((s) => s.id === f!.sceneId);
      const e = sc?.graph.edges.find((x) => x.to === id && x.toPort === 'path');
      if (!e) return null;
      id = e.from;
      f = findNode(st.project, id);
      if (!f || f.node.type !== 'spline') return null;
    }
    const node = f.node;
    if (node.type !== 'path2d' && node.type !== 'spline') return null;
    if (this.selNode !== node.id) {
      this.selNode = node.id;
      this.sel.clear();
    }
    const over = engine.paramOverrides.get(node.id);
    const p: ParamValues = { ...(engine.frameParams.get(node.id) ?? node.params), ...over, ...this.values };
    const n = pointCount(node);
    if (node.type === 'path2d') {
      const sc = st.project.scenes.find((s) => s.id === f!.sceneId);
      if (sc?.graph.edges.some((e) => e.to === node.id && e.toPort === 'spline')) return null; // drawn by its wired Spline
      const view = engine.frame2DView;
      if (!view) return null;
      const pts: Pt[] = [];
      for (let i = 1; i <= n; i++) pts.push({ a: p[`pt${i}`] ?? [0, 0], hin: p[`hin${i}`] ?? [0, 0], hout: p[`hout${i}`] ?? [0, 0] });
      const xf = engine.frameShapeXf.get(node.id) ?? transformOf(p);
      const toPx = this.px2D(view, xf);
      const fromPx = this.unpx2D(view, xf);
      const closed = (p.closed?.[0] ?? 0) >= 0.5;
      const modes = Array.isArray(node.data.pointModes) ? (node.data.pointModes as number[]) : [];
      return {
        kind: '2d', node, sceneId: f.sceneId, pts, closed, modes, toPx, fromPx: (x, y, _r, snap) => fromPx(x, y, snap),
        curvePx: () => {
          if (pts.length < 2) return [];
          const flat = flattenBezier(pts as BezierPoint[], closed, 1.5).pts;
          const out: V2[] = [];
          for (let k = 0; k < flat.length; k += 2) out.push(toPx([flat[k], flat[k + 1]])!);
          if (closed) out.push(out[0]);
          return [out];
        },
      };
    }
    // 3D spline
    const cam = engine.lastCamera;
    if (!cam) return null;
    const M = splineMatrix(p);
    const Mi = M.clone().invert();
    const pts: Pt[] = [];
    for (let i = 1; i <= n; i++) pts.push({ a: p[`p${i}`] ?? [0, 0, 0], hin: [0, 0, 0], hout: [0, 0, 0] });
    const closed = (p.closed?.[0] ?? 0) >= 0.5;
    const smooth = Math.round(p.kind?.[0] ?? 0) === 0;
    const tension = p.tension?.[0] ?? 0.5;
    const world = (l: number[]) => new THREE.Vector3(l[0], l[1], l[2]).applyMatrix4(M);
    const toPx = (l: number[]) => this.px3D(world(l), cam);
    return {
      kind: '3d', node, sceneId: f.sceneId, pts, closed, modes: [], toPx,
      fromPx: (x, y, ref, snap) => {
        const w = this.unpx3D(x, y, ref ? world(ref) : null, cam);
        if (!w) return null;
        if (snap) w.set(Math.round(w.x * 4) / 4, Math.round(w.y * 4) / 4, Math.round(w.z * 4) / 4);
        return w.applyMatrix4(Mi).toArray().map(R);
      },
      curvePx: () => {
        if (pts.length < 2) return [];
        const curve = makeCurve(pts.map((q) => world(q.a)), closed, smooth, tension);
        const S = Math.max(32, pts.length * 24);
        const runs: V2[][] = [[]];
        for (let k = 0; k <= S; k++) {
          const q = this.px3D(curve.getPoint(k / S), cam);
          if (q) runs[runs.length - 1].push(q);
          else if (runs[runs.length - 1].length) runs.push([]);
        }
        return runs;
      },
    };
  }

  private size(): V2 {
    const r = this.el.getBoundingClientRect();
    return [r.width, r.height];
  }

  private px2D(view: THREE.Matrix4, xf: Affine) {
    return (l: number[]): V2 => {
      const [wx, wy] = apply(xf, l[0], l[1]);
      const v = new THREE.Vector4(wx, wy, 0, 1).applyMatrix4(view);
      const [w, h] = this.size();
      return [((v.x / v.w + 1) / 2) * w, ((1 - v.y / v.w) / 2) * h];
    };
  }

  /** pixel -> Render 2D space */
  private world2D(view: THREE.Matrix4, x: number, y: number): V2 {
    const [w, h] = this.size();
    const v = new THREE.Vector4((x / w) * 2 - 1, 1 - (y / h) * 2, 0, 1).applyMatrix4(view.clone().invert());
    return [v.x / v.w, v.y / v.w];
  }

  private unpx2D(view: THREE.Matrix4, xf: Affine) {
    const inv = invAffine(xf);
    return (x: number, y: number, snap: boolean): number[] => {
      let [wx, wy] = this.world2D(view, x, y);
      if (snap) (wx = Math.round(wx / 10) * 10), (wy = Math.round(wy / 10) * 10);
      const l = apply(inv, wx, wy);
      return [R(l[0]), R(l[1])];
    };
  }

  private px3D(v: THREE.Vector3, cam: THREE.Camera): V2 | null {
    const n = v.clone().project(cam);
    if (n.z > 1 || n.z < -1) return null;
    const [w, h] = this.size();
    return [((n.x + 1) / 2) * w, ((1 - n.y) / 2) * h];
  }

  /** The world point under a pixel: on the plane facing the view through `ref`, else on the floor (or ahead). */
  private unpx3D(x: number, y: number, ref: THREE.Vector3 | null, cam: THREE.PerspectiveCamera): THREE.Vector3 | null {
    const [w, h] = this.size();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, 1 - (y / h) * 2), cam);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const out = new THREE.Vector3();
    if (ref) return ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(fwd, ref), out);
    const floor = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), out);
    if (floor && floor.distanceTo(cam.position) < 60) return floor;
    return ray.ray.at(6, out);
  }

  // ---------- hit tests ----------

  private hit(tg: Target, x: number, y: number): Hit | null {
    const d = (q: V2 | null) => (q ? Math.hypot(q[0] - x, q[1] - y) : Infinity);
    let best: Hit | null = null;
    let bd = HIT;
    if (tg.kind === '2d') {
      for (const i of this.sel) {
        const q = tg.pts[i];
        if (!q) continue;
        for (const which of ['hin', 'hout'] as const) {
          if (!this.showHandle(tg, i, which)) continue;
          const dd = d(tg.toPx([q.a[0] + q[which][0], q.a[1] + q[which][1]]));
          if (dd < bd) (bd = dd), (best = { kind: which, i });
        }
      }
      if (best) return best;
    }
    tg.pts.forEach((q, i) => {
      const dd = d(tg.toPx(q.a));
      if (dd < bd) (bd = dd), (best = { kind: 'anchor', i });
    });
    if (best) return best;
    return this.hitCurve(tg, x, y);
  }

  private hitCurve(tg: Target, x: number, y: number): Hit | null {
    if (tg.pts.length < 2) return null;
    if (tg.kind === '2d') {
      const near = nearestOnPath(tg.pts as BezierPoint[], tg.closed, x, y, (q) => tg.toPx(q) ?? [1e9, 1e9]);
      return near && near.dist < HIT ? { kind: 'curve', seg: near.seg, t: near.t } : null;
    }
    // 3D: sample each span between two points (smooth: the Catmull-Rom curve's own parameter)
    const st = fresh();
    const f = findNode(st, tg.node.id);
    const p = { ...(engine.frameParams.get(tg.node.id) ?? f?.node.params ?? {}), ...this.values };
    const M = splineMatrix(p);
    const world = tg.pts.map((q) => new THREE.Vector3(q.a[0], q.a[1], q.a[2]).applyMatrix4(M));
    const smooth = Math.round(p.kind?.[0] ?? 0) === 0;
    const curve = makeCurve(world, tg.closed, smooth, p.tension?.[0] ?? 0.5);
    const segs = tg.closed ? world.length : world.length - 1;
    const cam = engine.lastCamera!;
    let best: Hit | null = null;
    let bd = HIT;
    for (let s = 0; s < segs; s++) {
      for (let k = 1; k < 24; k++) {
        const u = k / 24;
        const w = smooth ? curve.getPoint((s + u) / segs) : world[s].clone().lerp(world[(s + 1) % world.length], u);
        const q = this.px3D(w, cam);
        const dd = q ? Math.hypot(q[0] - x, q[1] - y) : Infinity;
        if (dd < bd) (bd = dd), (best = { kind: 'curve', seg: s, t: u, world: w.applyMatrix4(M.clone().invert()).toArray() });
      }
    }
    return best;
  }

  private showHandle(tg: Target, i: number, which: 'hin' | 'hout'): boolean {
    const q = tg.pts[i];
    if (!tg.closed && ((which === 'hin' && i === 0) || (which === 'hout' && i === tg.pts.length - 1))) return q[which][0] !== 0 || q[which][1] !== 0;
    return (tg.modes[i] ?? 1) !== POINT_MODE.corner || q[which][0] !== 0 || q[which][1] !== 0;
  }

  // ---------- pointer ----------

  /** Returns true when the path tools took the click. */
  onDown(e: PointerEvent, x: number, y: number): boolean {
    this.mouse = [x, y];
    if (e.button !== 0) {
      if (this.tool !== 'edit' && e.button === 2) {
        this.finishPen();
        return true;
      }
      return false;
    }
    const tg = this.target();
    if (this.tool === 'pencil') {
      if (!this.has2D()) return false;
      this.drag = { kind: 'pencil', pts: [this.world2D(engine.frame2DView!, x, y)] };
      this.el.setPointerCapture(e.pointerId);
      return true;
    }
    if (this.tool === 'pen') return this.penDown(e, tg, x, y);
    if (!tg) return e.altKey ? false : this.pick2D(x, y);
    const h = this.hit(tg, x, y);
    if (!h) {
      if (this.sel.size && !e.altKey) this.sel.clear();
      return false;
    }
    if (h.kind === 'curve') {
      if (!e.shiftKey) this.sel.clear();
      return true;
    }
    this.el.setPointerCapture(e.pointerId);
    beginGesture();
    if (h.kind === 'anchor') {
      if (e.shiftKey) {
        if (this.sel.has(h.i)) this.sel.delete(h.i);
        else this.sel.add(h.i);
      } else if (!this.sel.has(h.i)) this.sel = new Set([h.i]);
      if (e.altKey && tg.kind === '2d') {
        this.sel = new Set([h.i]);
        this.drag = { kind: 'pull', i: h.i, backwards: false, moved: false, alt: true };
      } else this.startMove(tg, h.i, x, y);
    } else this.drag = { kind: 'handle', i: h.i, which: h.kind, free: e.altKey };
    return true;
  }

  private startMove(tg: Target, grab: number, x: number, y: number) {
    const orig = new Map<number, number[]>();
    for (const i of this.sel) if (tg.pts[i]) orig.set(i, [...tg.pts[i].a]);
    const ref = [...tg.pts[grab].a];
    const at = tg.fromPx(x, y, ref, false) ?? ref;
    this.drag = { kind: 'move', grab, orig, off: at.map((v, k) => v - ref[k]), ref, moved: false };
  }

  onMove(e: PointerEvent, x: number, y: number): boolean {
    this.mouse = [x, y];
    const d = this.drag;
    if (!d) {
      const tg = this.tool === 'edit' || this.tool === 'pen' ? this.target() : null;
      this.hover = tg ? this.hit(tg, x, y) : null;
      return false;
    }
    if (d.kind === 'pencil') {
      const w = this.world2D(engine.frame2DView!, x, y);
      const last = d.pts[d.pts.length - 1];
      if (Math.hypot(w[0] - last[0], w[1] - last[1]) > 1) d.pts.push(w);
      return true;
    }
    const tg = this.target();
    if (!tg) return true;
    const snap = e.ctrlKey || e.metaKey;
    const names = (i: number) => (tg.kind === '2d' ? { a: `pt${i + 1}`, hin: `hin${i + 1}`, hout: `hout${i + 1}` } : { a: `p${i + 1}`, hin: '', hout: '' });
    if (d.kind === 'move') {
      const at = tg.fromPx(x, y, d.ref, snap);
      if (!at) return true;
      const g = d.orig.get(d.grab)!;
      const delta = at.map((v, k) => v - d.off[k] - g[k]);
      if (snap) {
        // the grabbed point lands on the grid (the rest keep their distance)
        const target = tg.fromPx(x, y, d.ref, true)!;
        delta.splice(0, delta.length, ...target.map((v, k) => v - g[k]));
      }
      d.moved ||= delta.some((v) => Math.abs(v) > 1e-6);
      for (const [i, o] of d.orig) this.values[names(i).a] = o.map((v, k) => R(v + delta[k]));
    } else if (d.kind === 'handle') {
      const q = tg.pts[d.i];
      const at = tg.fromPx(x, y, q.a, snap);
      if (!at) return true;
      const h = [R(at[0] - q.a[0]), R(at[1] - q.a[1])];
      const other = d.which === 'hin' ? 'hout' : 'hin';
      this.values[names(d.i)[d.which]] = h;
      const mode = this.modeOf(tg, d.i);
      if (d.free || e.altKey) this.setMode(tg, d.i, POINT_MODE.broken);
      else if (mode !== POINT_MODE.broken) {
        // smooth: the other handle turns to stay opposite (keeping its length)
        const o = q[other];
        const L = Math.hypot(o[0], o[1]) || Math.hypot(h[0], h[1]);
        const H = Math.hypot(h[0], h[1]) || 1;
        this.values[names(d.i)[other]] = [R((-h[0] / H) * L), R((-h[1] / H) * L)];
        this.setMode(tg, d.i, POINT_MODE.smooth);
      }
    } else if (d.kind === 'pull') {
      const q = tg.pts[d.i];
      const at = tg.fromPx(x, y, q.a, snap);
      if (!at || tg.kind !== '2d') return true;
      let h = [R(at[0] - q.a[0]), R(at[1] - q.a[1])];
      if (!d.moved && Math.hypot(...(tg.toPx(at)!.map((v, k) => v - tg.toPx(q.a)![k]) as V2)) < 3) return true;
      d.moved = true;
      if (d.backwards) h = h.map((v) => -v);
      this.values[names(d.i).hout] = h;
      this.values[names(d.i).hin] = h.map((v) => -v);
      this.setMode(tg, d.i, POINT_MODE.smooth);
    }
    engine.paramOverrides.set(tg.node.id, { ...this.values });
    return true;
  }

  onUp(e: PointerEvent): boolean {
    const d = this.drag;
    if (!d) return false;
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
    if (d.kind === 'pencil') {
      this.drag = null;
      this.finishPencil(d.pts);
      return true;
    }
    const tg = this.target();
    // Alt+click on a point without dragging: a sharp corner (no handles)
    if (tg && d.kind === 'pull' && d.alt && !d.moved) {
      this.values[`hin${d.i + 1}`] = [0, 0];
      this.values[`hout${d.i + 1}`] = [0, 0];
      this.setMode(tg, d.i, POINT_MODE.corner);
    }
    this.commit();
    return true;
  }

  onDouble(x: number, y: number): boolean {
    if (this.tool !== 'edit') return false;
    const tg = this.target();
    if (!tg) return false;
    const h = this.hitCurve(tg, x, y);
    if (!h || h.kind !== 'curve') return false;
    this.insertOnCurve(tg, h);
    return true;
  }

  private insertOnCurve(tg: Target, h: Extract<Hit, { kind: 'curve' }>) {
    const st = useEditor.getState();
    const id = tg.node.id;
    beginGesture();
    if (tg.kind === '2d') {
      const { points, index } = insertOnSegment(tg.pts as BezierPoint[], h.seg, h.t);
      const prev = h.seg, next = (h.seg + 1) % tg.pts.length;
      // neighbours' handles shorten so the curve keeps its shape (their indices move up past the new point)
      const values: Record<string, number[]> = {};
      values[`hout${prev + 1}`] = points[prev].hout.map(R);
      const nextAfter = next >= index ? next + 1 : next;
      values[`hin${nextAfter + 1}`] = points[nextAfter].hin.map(R);
      const np = points[index];
      const smooth = np.hin[0] !== 0 || np.hin[1] !== 0;
      st.insertPoint(id, index, [np.a.map(R), np.hin.map(R), np.hout.map(R)], smooth ? POINT_MODE.smooth : POINT_MODE.corner);
      useEditor.getState().setParams(id, values, keyTimeNow(tg.sceneId));
      this.sel = new Set([index]);
    } else {
      st.insertPoint(id, h.seg + 1, [h.world!.map(R)]);
      this.sel = new Set([h.seg + 1]);
    }
    endGesture();
  }

  private modeOf(tg: Target, i: number): number {
    return (this.modes ?? tg.modes)[i] ?? POINT_MODE.smooth;
  }

  private setMode(tg: Target, i: number, mode: number) {
    if (tg.kind !== '2d') return;
    const list = [...(this.modes ?? tg.modes)];
    while (list.length < tg.pts.length) list.push(POINT_MODE.smooth);
    if (list[i] === mode) return;
    list[i] = mode;
    this.modes = list;
  }

  private commit() {
    const tg = this.target();
    const values = this.values;
    const modes = this.modes;
    this.drag = null;
    this.values = {};
    this.modes = null;
    if (tg) {
      engine.paramOverrides.delete(tg.node.id);
      const st = useEditor.getState();
      if (Object.keys(values).length) st.setParams(tg.node.id, values, keyTimeNow(tg.sceneId), 'Edit path');
      if (modes) st.setNodeData(tg.node.id, { pointModes: modes });
    }
    endGesture();
  }

  cancel(): void {
    const tg = this.selNode;
    if (tg) engine.paramOverrides.delete(tg);
    if (this.drag && this.drag.kind !== 'pencil') endGesture();
    this.drag = null;
    this.values = {};
    this.modes = null;
  }

  /** Edit mode, nothing selected to edit: a click on a Path 2D's line selects it. */
  private pick2D(x: number, y: number): boolean {
    const view = engine.frame2DView;
    if (!view) return false;
    const st = useEditor.getState();
    const sc = st.project.scenes.find((s) => s.id === engine.lastFrame.sceneId);
    if (!sc) return false;
    for (const node of [...sc.graph.nodes].reverse()) {
      if (node.type !== 'path2d') continue;
      const xf = engine.frameShapeXf.get(node.id);
      const p = engine.frameParams.get(node.id);
      if (!xf || !p) continue;
      const pts: BezierPoint[] = [];
      for (let i = 1; i <= pointCount(node); i++) pts.push({ a: (p[`pt${i}`] ?? [0, 0]) as V2, hin: (p[`hin${i}`] ?? [0, 0]) as V2, hout: (p[`hout${i}`] ?? [0, 0]) as V2 });
      const toPx = this.px2D(view, xf);
      const near = nearestOnPath(pts, (p.closed?.[0] ?? 0) >= 0.5, x, y, toPx);
      if (near && near.dist < HIT) {
        st.selectNode(node.id);
        return true;
      }
    }
    return false;
  }

  // ---------- pen ----------

  private penDown(e: PointerEvent, tg: Target | null, x: number, y: number): boolean {
    const snap = e.ctrlKey || e.metaKey;
    if (tg && this.cont?.nodeId !== tg.node.id) this.cont = null;
    if (tg) {
      const h = this.hit(tg, x, y);
      const n = tg.pts.length;
      if (h?.kind === 'anchor') {
        const end = !tg.closed && (h.i === 0 || h.i === n - 1);
        if (this.cont && end && n >= 2 && ((this.cont.end === 'end' && h.i === 0) || (this.cont.end === 'start' && h.i === n - 1))) {
          // click the other end: close the path
          useEditor.getState().setParam(tg.node.id, 'closed', [1], keyTimeNow(tg.sceneId));
          this.cont = null;
          this.sel.clear();
          return true;
        }
        if (end) {
          this.cont = { nodeId: tg.node.id, end: h.i === 0 && n > 1 ? 'start' : 'end' };
          this.sel = new Set([h.i]);
          return true;
        }
      }
      if (h && h.kind !== 'curve' && !this.cont) return this.onDownEdit(e, tg, h, x, y);
      if (h?.kind === 'curve' && !this.cont) {
        this.insertOnCurve(tg, h);
        return true;
      }
      if (this.cont) {
        // add a point at the end being drawn
        const atEnd = this.cont.end === 'end';
        const endPt = tg.pts[atEnd ? n - 1 : 0]?.a ?? null;
        const at = tg.fromPx(x, y, endPt, snap);
        if (!at) return true;
        beginGesture();
        const index = atEnd ? n : 0;
        useEditor.getState().insertPoint(tg.node.id, index, tg.kind === '2d' ? [at, [0, 0], [0, 0]] : [at], tg.kind === '2d' ? POINT_MODE.corner : undefined);
        this.sel = new Set([index]);
        if (tg.kind === '2d') {
          this.el.setPointerCapture(e.pointerId);
          this.drag = { kind: 'pull', i: index, backwards: !atEnd, moved: false, alt: false };
        } else endGesture();
        return true;
      }
    }
    return this.newPath(e, x, y, snap);
  }

  private onDownEdit(e: PointerEvent, tg: Target, h: Hit, x: number, y: number): boolean {
    if (h.kind === 'curve') return true;
    this.el.setPointerCapture(e.pointerId);
    beginGesture();
    if (h.kind === 'anchor') {
      this.sel = new Set([h.i]);
      this.startMove(tg, h.i, x, y);
    } else this.drag = { kind: 'handle', i: h.i, which: h.kind, free: e.altKey };
    return true;
  }

  /** Pen click with no path to continue: start a new Path 2D (2D view) or Spline (3D view). */
  private newPath(e: PointerEvent, x: number, y: number, snap: boolean): boolean {
    const st = useEditor.getState();
    const sceneId = engine.lastFrame.sceneId ?? st.selectedSceneId;
    const sc = st.project.scenes.find((s) => s.id === sceneId);
    if (!sc) return false;
    const sel = st.selectedNodeId ? findNode(st.project, st.selectedNodeId)?.node : undefined;
    const want3D = !!engine.lastCamera && (!this.has2D() || (sel && NODE_TYPES[sel.type]?.category === '3d'));
    if (!want3D && this.has2D()) {
      const view = engine.frame2DView!;
      let [wx, wy] = this.world2D(view, x, y);
      if (snap) (wx = Math.round(wx / 10) * 10), (wy = Math.round(wy / 10) * 10);
      beginGesture();
      const id = this.addPathNode(sc.id, [{ a: [R(wx), R(wy)], hin: [0, 0], hout: [0, 0] }], [POINT_MODE.corner]);
      if (!id) return endGesture(), true;
      this.cont = { nodeId: id, end: 'end' };
      this.selNode = id;
      this.sel = new Set([0]);
      this.el.setPointerCapture(e.pointerId);
      this.drag = { kind: 'pull', i: 0, backwards: false, moved: false, alt: false };
      return true;
    }
    const cam = engine.lastCamera;
    if (!cam) return false;
    const w = this.unpx3D(x, y, this.pending ? new THREE.Vector3().fromArray(this.pending) : null, cam);
    if (!w) return true;
    if (snap) w.set(Math.round(w.x * 4) / 4, Math.round(w.y * 4) / 4, Math.round(w.z * 4) / 4);
    if (!this.pending) {
      this.pending = w.toArray().map(R);
      return true;
    }
    const a = this.pending;
    this.pending = null;
    this.addSpline(sc.id, sel, [a, w.toArray().map(R)]);
    return true;
  }

  /** A new Path 2D with these points, wired into the scene's Render 2D; returns its id. */
  private addPathNode(sceneId: string, pts: Pt[], modes: number[]): string | null {
    const st = useEditor.getState();
    const sc = st.project.scenes.find((s) => s.id === sceneId)!;
    const r2d = sc.graph.nodes.find((n) => n.type === 'render2d');
    const fed = r2d ? sc.graph.edges.filter((e) => e.to === r2d.id).length : 0;
    const pos: [number, number] = r2d?.pos ? [r2d.pos[0] - 280, r2d.pos[1] + fed * 70] : [0, 0];
    st.addNode(sceneId, 'path2d', { pos, name: 'Path', data: { pointCount: pts.length, pointModes: modes } });
    const id = useEditor.getState().selectedNodeId;
    if (!id) return null;
    const values: Record<string, number[]> = {};
    pts.forEach((q, i) => {
      values[`pt${i + 1}`] = q.a;
      values[`hin${i + 1}`] = q.hin;
      values[`hout${i + 1}`] = q.hout;
    });
    st.setParams(id, values, keyTimeNow(sceneId));
    if (r2d) st.connectPorts(sceneId, id, 'shape', r2d.id, 'shapes');
    return id;
  }

  /** A new Spline through two points: the path of the selected Camera / Follow path, else a line in the Render 3D. */
  private addSpline(sceneId: string, sel: GraphNode | undefined, pts: number[][]) {
    const st = useEditor.getState();
    const sc = st.project.scenes.find((s) => s.id === sceneId)!;
    const host = sel && SPLINE_HOSTS.has(sel.type) && sc.graph.nodes.includes(sel) ? sel : undefined;
    const r3d = sc.graph.nodes.find((n) => n.type === 'render3d');
    const near = host?.pos ?? r3d?.pos;
    beginGesture();
    st.addNode(sceneId, 'spline', { pos: near ? [near[0] - 260, near[1] + 140] : [0, 0], name: host ? `${host.type === 'camera' ? 'Camera' : 'Follow'} path` : 'Spline', data: { pointCount: 2 } });
    const id = useEditor.getState().selectedNodeId;
    if (id) {
      st.setParams(id, { p1: pts[0], p2: pts[1] }, keyTimeNow(sceneId));
      if (host?.type === 'camera') this.wireLater = { sceneId, spline: id, host: host.id };
      else if (host) st.connectPorts(sceneId, id, 'spline', host.id, 'path');
      else if (r3d) st.connectPorts(sceneId, id, 'object', r3d.id, 'objects');
      this.cont = { nodeId: id, end: 'end' };
      this.selNode = id;
      this.sel = new Set([1]);
    }
    endGesture();
  }

  private finishPen() {
    this.cont = null;
    this.pending = null;
    const w = this.wireLater;
    this.wireLater = null;
    if (w) useEditor.getState().connectPorts(w.sceneId, w.spline, 'spline', w.host, 'path');
  }

  private finishPencil(raw: V2[]) {
    const view = engine.frame2DView;
    if (!view || raw.length < 3) return;
    const st = useEditor.getState();
    const sceneId = engine.lastFrame.sceneId ?? st.selectedSceneId;
    if (!sceneId) return;
    // a tolerance of about 2.5 screen pixels
    const a = this.world2D(view, 0, 0), b = this.world2D(view, 2.5, 0);
    const pts = fitStroke(raw, Math.hypot(b[0] - a[0], b[1] - a[1])).slice(0, 256);
    if (pts.length < 2) return;
    const first = raw[0], last = raw[raw.length - 1];
    const a0 = this.world2D(view, 0, 0), a1 = this.world2D(view, 12, 0);
    const closeEnough = Math.hypot(last[0] - first[0], last[1] - first[1]) < Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
    beginGesture();
    const kept = closeEnough && pts.length > 3 ? pts.slice(0, -1) : pts;
    const id = this.addPathNode(sceneId, kept.map((q) => ({ a: q.a.map(R), hin: q.hin.map(R), hout: q.hout.map(R) })), kept.map(() => POINT_MODE.smooth));
    if (id && closeEnough && pts.length > 3) useEditor.getState().setParams(id, { closed: [1], fill: [1] }, keyTimeNow(sceneId));
    endGesture();
  }

  // ---------- keys ----------

  /** Returns true when the key was a path tool key. */
  onKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'KeyP' && !mod && !e.altKey) {
      this.setTool(e.shiftKey ? (this.tool === 'pencil' ? 'edit' : 'pencil') : this.tool === 'pen' ? 'edit' : 'pen');
      return true;
    }
    if (e.code === 'Escape') {
      if (this.drag) return this.cancel(), true;
      if (this.cont || this.pending || this.wireLater) return this.finishPen(), true;
      if (this.tool !== 'edit') return this.setTool('edit'), true;
      if (this.sel.size) return this.sel.clear(), true;
      return false;
    }
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && (this.cont || this.pending || this.wireLater)) return this.finishPen(), true;
    const tg = this.sel.size ? this.target() : null;
    if (tg && !mod && (e.code === 'Delete' || e.code === 'KeyX' || e.code === 'Backspace')) {
      const st = useEditor.getState();
      beginGesture();
      for (const i of [...this.sel].sort((a, b) => b - a)) st.removePoint(tg.node.id, i);
      endGesture();
      this.sel.clear();
      return true;
    }
    if (tg && mod && e.code === 'KeyA') {
      this.sel = new Set(tg.pts.map((_, i) => i));
      return true;
    }
    return false;
  }

  // ---------- drawing ----------

  frame(): void {
    const tg = this.target();
    const parts: string[] = [];
    if (tg) {
      for (const run of tg.curvePx()) if (run.length > 1) parts.push(`<polyline class="curve" points="${run.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ')}"/>`);
      if (tg.kind === '2d') {
        for (const i of this.sel) {
          const q = tg.pts[i];
          if (!q) continue;
          const a = tg.toPx(q.a)!;
          for (const which of ['hin', 'hout'] as const) {
            if (!this.showHandle(tg, i, which)) continue;
            const hp = tg.toPx([q.a[0] + q[which][0], q.a[1] + q[which][1]])!;
            const hov = this.hover?.kind === which && this.hover.i === i ? ' hover' : '';
            parts.push(`<line class="handle" x1="${a[0]}" y1="${a[1]}" x2="${hp[0]}" y2="${hp[1]}"/><circle class="knob${hov}" cx="${hp[0]}" cy="${hp[1]}" r="4"/>`);
          }
        }
      }
      tg.pts.forEach((q, i) => {
        const s = tg.toPx(q.a);
        if (!s) return;
        const cls = `pt${this.sel.has(i) ? ' sel' : ''}${this.hover?.kind === 'anchor' && this.hover.i === i ? ' hover' : ''}${i === 0 ? ' first' : ''}`;
        const r = 4.5;
        parts.push(`<rect class="${cls}" x="${s[0] - r}" y="${s[1] - r}" width="${r * 2}" height="${r * 2}"/>`);
      });
      // pen: a rubber band from the end being drawn to the mouse
      if (this.tool === 'pen' && this.cont?.nodeId === tg.node.id && !this.drag && tg.pts.length) {
        const end = tg.toPx(tg.pts[this.cont.end === 'end' ? tg.pts.length - 1 : 0].a);
        if (end) parts.push(`<line class="band" x1="${end[0]}" y1="${end[1]}" x2="${this.mouse[0]}" y2="${this.mouse[1]}"/>`);
      }
    }
    if (this.pending && engine.lastCamera) {
      const s = this.px3D(new THREE.Vector3().fromArray(this.pending), engine.lastCamera);
      if (s) parts.push(`<rect class="pt sel" x="${s[0] - 4.5}" y="${s[1] - 4.5}" width="9" height="9"/><line class="band" x1="${s[0]}" y1="${s[1]}" x2="${this.mouse[0]}" y2="${this.mouse[1]}"/>`);
    }
    const d = this.drag;
    if (d?.kind === 'pencil' && engine.frame2DView) {
      const toPx = this.px2D(engine.frame2DView, [1, 0, 0, 1, 0, 0]);
      parts.push(`<polyline class="curve" points="${d.pts.map((q) => toPx(q).map((v) => v.toFixed(1)).join(',')).join(' ')}"/>`);
    }
    const html = parts.join('');
    if (this.svg.innerHTML !== html) this.svg.innerHTML = html;
    this.svg.style.cursor = this.tool === 'pen' ? 'crosshair' : '';
  }
}

/** A Spline node's local -> world matrix. */
function splineMatrix(p: ParamValues): THREE.Matrix4 {
  const pos = p.position ?? [0, 0, 0], r = p.rotation ?? [0, 0, 0], s = p.scale ?? [1, 1, 1], k = p.size?.[0] ?? 1;
  return new THREE.Matrix4().compose(new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG)), new THREE.Vector3(s[0] * k, s[1] * k, s[2] * k));
}
