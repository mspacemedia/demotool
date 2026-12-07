// The 2D gizmo: click a shape in a Render 2D to select it (the node wired into the Render 2D it belongs to;
// double-click or Ctrl+click picks the shape node inside), drag to move it, drag a corner to scale it and the
// knob above it to turn it. Edits the node's position / scale / rotation through engine.paramOverrides and
// commits one undo step (auto-keyed when animated), like the 3D gizmo.
import * as THREE from 'three';
import { paramSpecs } from '../../engine/graph/graph';
import type { ParamValues } from '../../engine/project';
import { apply, insidePaths, mul, pathsBounds, type Bounds } from '../../engine/shape2d/geom';
import { transformOf } from '../../engine/shape2d/style';
import type { Affine, Path2, Shape2 } from '../../engine/shape2d/types';
import { keyTimeNow } from '../keyTime';
import { engine } from '../runtime';
import { beginGesture, endGesture, findNode, useEditor } from '../store/store';

type V2 = [number, number];
type Drag =
  | { kind: 'move'; id: string; sceneId: string; parentInv: Affine; w0: V2; pos0: number[]; moved: boolean }
  | { kind: 'scale'; id: string; sceneId: string; pivot: V2; d0: number; scale0: number[] }
  | { kind: 'rotate'; id: string; sceneId: string; pivot: V2; a0: number; rot0: number };

const KNOB = 22;
/** the turn knob sits above the box, or below it when the top of the view (the toolbar) is in the way */
const knobY = (b: { y0: number; y1: number }) => (b.y0 - KNOB < 44 ? b.y1 + KNOB : b.y0 - KNOB);
const boundsCache = new WeakMap<Path2[], Bounds>();
const boundsOf = (paths: Path2[]) => {
  let b = boundsCache.get(paths);
  if (!b) boundsCache.set(paths, (b = pathsBounds(paths)));
  return b;
};

function invAffine(m: Affine): Affine {
  const [a, b, c, d, tx, ty] = m;
  const det = a * d - b * c || 1e-12;
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
  return [ia, ib, ic, id, -(ia * tx + ic * ty), -(ib * tx + id * ty)];
}

function nearPolyline(p: Path2, x: number, y: number, tol: number): boolean {
  const n = p.pts.length / 2;
  const segs = p.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const ax = p.pts[i * 2], ay = p.pts[i * 2 + 1], bx = p.pts[j * 2], by = p.pts[j * 2 + 1];
    const dx = bx - ax, dy = by - ay;
    const L = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) <= tol) return true;
  }
  return false;
}

export class Gizmo2D {
  private svg: SVGSVGElement;
  private drag: Drag | null = null;
  /** the selected node's box on screen (for hit tests) */
  private box: { x0: number; y0: number; x1: number; y1: number; id: string } | null = null;
  status = '';

  constructor(private el: HTMLElement) {
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'vp-paths vp-gizmo2d');
    el.appendChild(this.svg);
  }

  dispose(): void {
    this.cancel();
    this.svg.remove();
  }

  get dragging(): boolean {
    return !!this.drag;
  }

  private size(): V2 {
    const r = this.el.getBoundingClientRect();
    return [r.width, r.height];
  }
  private toPx(w: V2): V2 {
    const v = new THREE.Vector4(w[0], w[1], 0, 1).applyMatrix4(engine.frame2DView!);
    const [W, H] = this.size();
    return [((v.x / v.w + 1) / 2) * W, ((1 - v.y / v.w) / 2) * H];
  }
  private toWorld(x: number, y: number): V2 {
    const [W, H] = this.size();
    const v = new THREE.Vector4((x / W) * 2 - 1, 1 - (y / H) * 2, 0, 1).applyMatrix4(engine.frame2DView!.clone().invert());
    return [v.x / v.w, v.y / v.w];
  }

  /** The shape (topmost) under a pixel, with the wire it came into the Render 2D through. */
  private pick(x: number, y: number): { shape: Shape2; layer: string } | null {
    const w = this.toWorld(x, y);
    const w2 = this.toWorld(x + 6, y);
    const tolWorld = Math.hypot(w2[0] - w[0], w2[1] - w[1]);
    const list = engine.frameShapes2D;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i].shape;
      if (s.opacity <= 0) continue;
      const inv = invAffine(s.xf);
      const [lx, ly] = apply(inv, w[0], w[1]);
      const k = Math.sqrt(Math.abs(inv[0] * inv[3] - inv[1] * inv[2]));
      const tol = tolWorld * k + (s.stroke ? s.strokeStyle.width / 2 : 0);
      const b = boundsOf(s.paths);
      if (lx < b.minX - tol || lx > b.maxX + tol || ly < b.minY - tol || ly > b.maxY + tol) continue;
      if ((s.fill && insidePaths(s.paths, lx, ly)) || s.paths.some((p) => nearPolyline(p, lx, ly, tol))) return list[i];
    }
    return null;
  }

  /** The node's shapes in this frame (as the wire into the Render 2D, or as the node that made them). */
  private shapesOf(id: string): { shape: Shape2; layer: string }[] {
    const own = engine.frameShapes2D.filter((e) => e.layer === id);
    return own.length ? own : engine.frameShapes2D.filter((e) => e.shape.src === id);
  }

  /** The node's params and the space its position is in (Render 2D space for a wire into the Render 2D). */
  private placement(id: string): { p: ParamValues; parent: Affine; sceneId: string } | null {
    const st = useEditor.getState();
    const f = findNode(st.project, id);
    if (!f || !paramSpecs(f.node).some((s) => s.name === 'position' && s.size === 2)) return null;
    const p = { ...(engine.frameParams.get(id) ?? f.node.params), ...engine.paramOverrides.get(id) };
    const entries = this.shapesOf(id);
    if (!entries.length) return null;
    const isLayer = entries[0].layer === id;
    const parent: Affine = isLayer ? [1, 0, 0, 1, 0, 0] : mul(entries[0].shape.xf, invAffine(transformOf(p)));
    return { p, parent, sceneId: f.sceneId };
  }

  onDown(e: PointerEvent, x: number, y: number): boolean {
    if (!engine.frame2DView || e.button !== 0 || e.altKey) return false;
    const st = useEditor.getState();
    const b = this.box;
    if (b && b.id === st.selectedNodeId && !e.ctrlKey) {
      const corner = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].some(([cx, cy]) => Math.hypot(cx - x, cy - y) < 8);
      const knob = Math.hypot((b.x0 + b.x1) / 2 - x, knobY(b) - y) < 8;
      if (corner || knob) return this.start(e, b.id, knob ? 'rotate' : 'scale', x, y);
      // inside the box of the selection: move it
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && this.pick(x, y)) return this.start(e, b.id, 'move', x, y);
    }
    const hit = this.pick(x, y);
    if (!hit) return false;
    // Ctrl+click: the shape node itself (inside its Group / Duplicator); click: what is wired into the Render 2D
    const id = e.ctrlKey || e.metaKey ? (hit.shape.src ?? hit.layer) : hit.layer;
    if (id && st.selectedNodeId !== id) st.selectNode(id);
    if (id) this.start(e, id, 'move', x, y);
    return true;
  }

  /** Double-click a shape: select the shape node inside its Group / Duplicator. */
  onDouble(x: number, y: number): boolean {
    if (!engine.frame2DView) return false;
    const hit = this.pick(x, y);
    if (!hit?.shape.src) return false;
    useEditor.getState().selectNode(hit.shape.src);
    return true;
  }

  private start(e: PointerEvent, id: string, kind: Drag['kind'], x: number, y: number): boolean {
    const pl = this.placement(id);
    if (!pl) return true;
    const pos0 = [...(pl.p.position ?? [0, 0])];
    const pivotW = apply(pl.parent, pos0[0], pos0[1]);
    const pivot = this.toPx(pivotW);
    this.el.setPointerCapture(e.pointerId);
    beginGesture();
    if (kind === 'move') this.drag = { kind, id, sceneId: pl.sceneId, parentInv: invAffine(pl.parent), w0: this.toWorld(x, y), pos0, moved: false };
    else if (kind === 'scale') this.drag = { kind, id, sceneId: pl.sceneId, pivot, d0: Math.max(4, Math.hypot(x - pivot[0], y - pivot[1])), scale0: [...(pl.p.scale ?? [1, 1])] };
    else this.drag = { kind, id, sceneId: pl.sceneId, pivot, a0: Math.atan2(y - pivot[1], x - pivot[0]), rot0: pl.p.rotation?.[0] ?? 0 };
    return true;
  }

  onMove(e: PointerEvent, x: number, y: number): boolean {
    const d = this.drag;
    if (!d) return false;
    const snap = e.ctrlKey || e.metaKey;
    const r = (v: number) => Math.round(v * 100) / 100;
    let values: Record<string, number[]>;
    if (d.kind === 'move') {
      const w = this.toWorld(x, y);
      const [a, b, c, dd] = d.parentInv;
      const dx = w[0] - d.w0[0], dy = w[1] - d.w0[1];
      let px = d.pos0[0] + a * dx + c * dy, py = d.pos0[1] + b * dx + dd * dy;
      if (snap) (px = Math.round(px / 10) * 10), (py = Math.round(py / 10) * 10);
      d.moved ||= Math.abs(dx) + Math.abs(dy) > 0;
      values = { position: [r(px), r(py)] };
      this.status = `Move  ${r(px - d.pos0[0])}, ${r(py - d.pos0[1])} px   ·  Ctrl snap`;
    } else if (d.kind === 'scale') {
      let k = Math.hypot(x - d.pivot[0], y - d.pivot[1]) / d.d0;
      if (snap) k = Math.round(k * 10) / 10;
      values = { scale: d.scale0.map((v) => r(v * k)) };
      this.status = `Scale ${k.toFixed(2)}   ·  Ctrl snap`;
    } else {
      // y is down on screen and up in Render 2D space: turning clockwise on screen is a negative angle
      let a = -(Math.atan2(y - d.pivot[1], x - d.pivot[0]) - d.a0) / (Math.PI / 180);
      a = ((a + 540) % 360) - 180;
      if (snap) a = Math.round(a / 15) * 15;
      values = { rotation: [r(d.rot0 + a)] };
      this.status = `Rotate ${a.toFixed(1)}°   ·  Ctrl snap 15°`;
    }
    engine.paramOverrides.set(d.id, values);
    return true;
  }

  onUp(e: PointerEvent): boolean {
    const d = this.drag;
    if (!d) return false;
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
    const values = engine.paramOverrides.get(d.id);
    engine.paramOverrides.delete(d.id);
    this.drag = null;
    this.status = '';
    if (values && (d.kind !== 'move' || d.moved)) useEditor.getState().setParams(d.id, values, keyTimeNow(d.sceneId), 'Transform 2D');
    endGesture();
    return true;
  }

  cancel(): void {
    if (!this.drag) return;
    engine.paramOverrides.delete(this.drag.id);
    this.drag = null;
    this.status = '';
    endGesture();
  }

  frame(hidden: boolean): void {
    this.box = null;
    let html = '';
    const id = useEditor.getState().selectedNodeId;
    if (!hidden && id && engine.frame2DView) {
      const entries = this.shapesOf(id);
      if (entries.length && entries.length <= 20000) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const { shape } of entries) {
          const b = boundsOf(shape.paths);
          for (const [lx, ly] of [[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]]) {
            const [sx, sy] = this.toPx(apply(shape.xf, lx, ly));
            x0 = Math.min(x0, sx), y0 = Math.min(y0, sy), x1 = Math.max(x1, sx), y1 = Math.max(y1, sy);
          }
        }
        if (Number.isFinite(x0)) {
          this.box = { x0, y0, x1, y1, id };
          const f = (v: number) => v.toFixed(1);
          html = `<rect class="box" x="${f(x0)}" y="${f(y0)}" width="${f(x1 - x0)}" height="${f(y1 - y0)}"/>`;
          if (this.placement(id)) {
            const cx = (x0 + x1) / 2, ky = knobY(this.box);
            html += `<line class="handle" x1="${f(cx)}" y1="${f(ky < y0 ? y0 : y1)}" x2="${f(cx)}" y2="${f(ky)}"/><circle class="knob" cx="${f(cx)}" cy="${f(ky)}" r="5"/>`;
            for (const [cx2, cy2] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) html += `<rect class="corner" x="${f(cx2 - 4)}" y="${f(cy2 - 4)}" width="8" height="8"/>`;
          }
        }
      }
    }
    if (this.svg.innerHTML !== html) this.svg.innerHTML = html;
  }
}
