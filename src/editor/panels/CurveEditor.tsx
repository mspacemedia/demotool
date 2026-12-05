import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { evalCurve } from '../../engine/curves';
import { paramSpecs } from '../../engine/graph/graph';
import { isModelMotionParam } from '../../engine/modelMotion';
import type { Curve, Interp, Keyframe } from '../../engine/project';
import { beatAt, snapToBeat, timeOfBeat } from '../../engine/transport';
import { onTime, transport } from '../runtime';
import { beginGesture, endGesture, findNode, useEditor } from '../store/store';
import { useView, zoomAt } from '../store/view';
import { snapDivision } from './Timeline';
import { scopeTimeOffset, seekKeyframe } from '../keyTime';
import { keyframeDirection } from '../keyframeNavigation';
import { KeyframeButtons } from '../KeyframeButtons';

const INTERPS: Interp[] = ['step', 'linear', 'smooth', 'ramp'];
const EASE_LABELS: Record<Interp, string> = { step: 'Step', linear: 'Linear', smooth: 'Smooth', ramp: 'Ramp' };
const COMP = ['x', 'y', 'z', 'w'];
const COLOR_COMP = ['r', 'g', 'b', 'a'];
const COLORS = ['#f2b13d', '#70c9ff', '#c3a3ff', '#79dfad'];
const KEY_TIME_EPSILON = 1e-4;
const NO_KEYS: ReadonlySet<string> = new Set();
const HELP = 'Drag empty space to box-select · Shift adds to the box selection · Ctrl/⌘-click toggles a key · Double-click to add to the chosen curve · Shift while moving keys skips snap · Del removes';

interface CurveChannel {
  path: string;
  parameter: string;
  label: string;
  component: number;
  axis: string;
  color: string;
}

type Point = { x: number; y: number };
type KeyPoint = { path: string; key: Keyframe; id: string };
type Drag = { pointer: number } & (
  | { type: 'pan'; x: number; start: number }
  | { type: 'box'; origin: Point; end: Point; base: ReadonlySet<string>; moved: boolean }
  | {
    type: 'keys';
    origin: Point;
    anchor: Keyframe;
    offset: number;
    range: [number, number];
    curves: { path: string; before: Curve; current: Curve; moving: Set<Keyframe> }[];
    minSongTime: number;
    dt: number;
    dv: number;
    started: boolean;
  }
);

const keyId = (path: string, t: number) => `${path}:${t}`;

function plotCurves(visible: CurveChannel[], automation: Record<string, Curve>) {
  return visible.flatMap((channel) => {
    const curve = automation[channel.path];
    return curve?.keys.length ? [{ ...channel, curve }] : [];
  });
}

function keyPoints(curves: ReturnType<typeof plotCurves>): KeyPoint[] {
  return curves.flatMap(({ path, curve }) => curve.keys.map((key) => ({ path, key, id: keyId(path, key.t) })));
}

/** Automation paths belonging to the selected node, with display labels. */
function useCurveList() {
  const project = useEditor((s) => s.project);
  const nodeId = useEditor((s) => s.selectedNodeId);
  const found = nodeId ? findNode(project, nodeId) : undefined;
  if (!found) return { list: [] as CurveChannel[], found };
  const prefix = `${found.sceneId}/${found.node.id}/`;
  const specs = paramSpecs(found.node);
  const list = Object.keys(project.automation)
    .filter((p) => p.startsWith(prefix))
    .flatMap((path) => {
      const [name, comp] = path.slice(prefix.length).split('/');
      const spec = specs.find((s) => s.name === name);
      if (found.node.type === 'model' && isModelMotionParam(name) && !spec) return [];
      const c = Number(comp);
      const axis = spec && spec.size > 1 ? ((spec.color ? COLOR_COMP : COMP)[c] ?? comp) : '';
      const nameLabel = spec?.label ?? name;
      return [{
        path,
        parameter: prefix + name,
        label: axis ? `${nameLabel}.${axis}` : nameLabel,
        component: c,
        axis,
        color: COLORS[c] ?? COLORS[0],
      }];
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return { list, found };
}

export function CurveEditor() {
  const { list, found } = useCurveList();
  const selectedCurve = useEditor((s) => s.selectedCurve);
  const [allComponents, setAllComponents] = useState(false);
  const active = list.find((c) => c.path === selectedCurve) ?? list[0];
  const components = active?.axis ? list
    .filter((c) => c.parameter === active.parameter)
    .sort((a, b) => a.component - b.component) : [];
  const combined = allComponents && components.length > 1;
  const visible = combined ? components : active ? [active] : [];
  return (
    <CurvePlot
      active={active}
      list={list}
      visible={visible}
      hasNode={!!found}
      combined={combined}
      toggleComponents={components.length > 1 ? () => setAllComponents(!allComponents) : undefined}
    />
  );
}

function CurvePlot({ active, list, visible, hasNode, combined, toggleComponents }: {
  active: CurveChannel | undefined;
  list: CurveChannel[];
  visible: CurveChannel[];
  hasNode: boolean;
  combined: boolean;
  toggleComponents?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const redraw = useRef<(() => void) | null>(null);
  const selection = useRef(NO_KEYS);
  const [selected, setSelected] = useState(selection.current);
  const automation = useEditor((s) => s.project.automation);
  const curves = plotCurves(visible, automation);
  const points = keyPoints(curves);
  const selectedPoints = points.filter(({ id }) => selected.has(id));
  const easeTypes = new Set(selectedPoints.map(({ key }) => key.interp));
  const easeValue = easeTypes.size === 1 ? selectedPoints[0].key.interp : '';
  const paths = visible.map(({ path }) => path);
  const plotScope = combined ? active?.parameter : active?.path;
  const select = useCallback((keys: ReadonlySet<string>) => {
    selection.current = keys;
    setSelected(keys);
  }, []);
  const plot = useEffectEvent(() => ({ active, visible, hasNode, combined }));
  useLayoutEffect(() => { select(NO_KEYS); }, [plotScope, select]);
  useEffect(() => { redraw.current?.(); }, [selected, hasNode]);

  const applyEase = (interp: Interp) => {
    const edits: Record<string, Curve> = {};
    for (const { path, curve } of plotCurves(visible, useEditor.getState().project.automation)) {
      const keys = curve.keys.map((k) => selection.current.has(keyId(path, k.t)) && k.interp !== interp ? { ...k, interp } : k);
      if (keys.some((k, i) => k !== curve.keys[i])) edits[path] = { keys };
    }
    if (Object.keys(edits).length) useEditor.getState().setCurves(edits);
  };

  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    const P = () => useEditor.getState().project;
    const V = () => useView.getState();
    let drag: Drag | null = null;
    const PAD = 14;

    const curves = () => plotCurves(plot().visible, P().automation);
    /** song time = key time + off (scene keys are clip-relative; master keys are song time) */
    const off = () => {
      const path = plot().active?.path;
      return path ? scopeTimeOffset(P(), path.split('/')[0], transport.time(), useEditor.getState().selectedClipId) : 0;
    };
    const xOf = (t: number) => (t - V().start) * V().pxPerSec;
    const tOf = (x: number) => V().start + x / V().pxPerSec;
    const range = (visible = curves()): [number, number] => {
      if (drag?.type === 'keys') return drag.range;
      if (!visible.length) return [0, 1];
      let mn = Infinity;
      let mx = -Infinity;
      for (const { curve } of visible) {
        for (const { v } of curve.keys) {
          mn = Math.min(mn, v);
          mx = Math.max(mx, v);
        }
      }
      if (mx - mn < 1e-3) {
        mn -= 0.5;
        mx += 0.5;
      }
      const pad = (mx - mn) * 0.15;
      return [mn - pad, mx + pad];
    };
    const valueScale = ([min, max]: [number, number], height = cv.clientHeight) => {
      const inset = Math.min(PAD, height * 0.2);
      const plotHeight = Math.max(1, height - inset * 2);
      const pixelsPerValue = plotHeight / (max - min);
      return {
        plotHeight,
        yOf: (v: number) => inset + (max - v) * pixelsPerValue,
        vOf: (y: number) => max - (y - inset) / pixelsPerValue,
      };
    };

    const draw = () => {
      const dpr = window.devicePixelRatio;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#121317';
      ctx.fillRect(0, 0, w, h);
      ctx.font = '10px ui-monospace, Consolas, monospace';
      const p = P();
      const visible = curves();
      const r = range(visible);
      const { yOf, plotHeight } = valueScale(r, h);
      const o = drag?.type === 'keys' ? drag.offset : off();

      // bar lines
      const pxPerBeat = (V().pxPerSec * 60) / p.bpm;
      const b0 = Math.floor(beatAt(tOf(0), p.bpm, p.beatOffset));
      const b1 = Math.ceil(beatAt(tOf(w), p.bpm, p.beatOffset));
      for (let b = b0; b <= b1; b++) {
        const bar = ((b % p.beatsPerBar) + p.beatsPerBar) % p.beatsPerBar === 0;
        if (!bar && pxPerBeat < 8) continue;
        const bx = Math.round(xOf(timeOfBeat(b, p.bpm, p.beatOffset))) + 0.5;
        ctx.strokeStyle = bar ? '#262833' : '#1b1d23';
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx, h);
        ctx.stroke();
      }
      // value grid step: 1/2/5 x 10^n, at least ~22px apart
      const span = r[1] - r[0];
      const maxLines = Math.max(2, Math.floor(plotHeight / 22));
      const base = Math.pow(10, Math.floor(Math.log10(span / maxLines)));
      const stepV = [1, 2, 5, 10].map((m) => m * base).find((s) => span / s <= maxLines) ?? base * 10;
      ctx.fillStyle = '#5d6270';
      for (let v = Math.ceil(r[0] / stepV) * stepV; v <= r[1]; v += stepV) {
        const y = Math.round(yOf(v)) + 0.5;
        ctx.strokeStyle = Math.abs(v) < stepV / 2 ? '#34374a' : '#1d1f26';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        ctx.fillText(Number(v.toPrecision(4)).toString(), 4, y - 2);
      }

      if (!visible.length) {
        ctx.fillStyle = '#6c7180';
        ctx.fillText(plot().hasNode ? 'No animated params on this node. Click ◇ next to a param in the Inspector to add a key.' : 'Select a scene or master node.', 12, h / 2);
      }
      const combined = plot().combined;
      for (const { color, curve } of visible) {
        ctx.strokeStyle = combined ? color : COLORS[0];
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let px = 0; px <= w; px += 1) {
          const y = yOf(evalCurve(curve, tOf(px) - o));
          if (px === 0) ctx.moveTo(px, y);
          else ctx.lineTo(px, y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      // playhead
      const px = Math.round(xOf(transport.time())) + 0.5;
      ctx.strokeStyle = '#ff4d6a';
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();

      // Draw selected keys on top so they remain visible where curves overlap.
      const selected: Keyframe[] = [];
      for (const { path, color, curve } of visible) {
        ctx.fillStyle = combined ? color : COLORS[0];
        for (const k of curve.keys) {
          ctx.fillRect(xOf(k.t + o) - 4, yOf(k.v) - 4, 8, 8);
          if (selection.current.size && selection.current.has(keyId(path, k.t))) selected.push(k);
        }
      }
      ctx.strokeStyle = '#fff';
      for (const key of selected) ctx.strokeRect(xOf(key.t + o) - 5.5, yOf(key.v) - 5.5, 11, 11);
      if (selected.length === 1) {
        const [key] = selected;
        const label = `${key.v.toFixed(3)} @ ${(key.t + o).toFixed(2)}s`;
        const x = xOf(key.t + o);
        const y = yOf(key.v);
        const labelWidth = ctx.measureText(label).width;
        ctx.fillStyle = '#fff';
        ctx.fillText(label, x + 8 + labelWidth <= w ? x + 8 : x - 8 - labelWidth, y >= 18 ? y - 8 : y + 16);
      }
      if (drag?.type === 'box' && drag.moved) {
        const { origin, end } = drag;
        ctx.fillStyle = '#8b6cff35';
        ctx.strokeStyle = '#ad98ff';
        ctx.fillRect(origin.x, origin.y, end.x - origin.x, end.y - origin.y);
        ctx.strokeRect(origin.x, origin.y, end.x - origin.x, end.y - origin.y);
      }
    };

    const local = (e: { clientX: number; clientY: number }) => {
      const b = cv.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const keyAt = ({ x, y }: Point) => {
      const visible = curves();
      const { yOf } = valueScale(range(visible));
      const o = off();
      let nearest: KeyPoint | undefined;
      let distance = Infinity;
      for (const point of keyPoints(visible)) {
        const dx = Math.abs(xOf(point.key.t + o) - x);
        const dy = Math.abs(yOf(point.key.v) - y);
        if (dx > 6 || dy > 6) continue;
        const d = dx * dx + dy * dy;
        if (d < distance || (d === distance && point.path === plot().active?.path)) {
          distance = d;
          nearest = point;
        }
      }
      return nearest;
    };
    const snapT = (t: number, free: boolean) => {
      const p = P();
      return Math.max(0, free ? t : snapToBeat(t, p.bpm, p.beatOffset, snapDivision(V().pxPerSec, p.bpm) * 2));
    };

    const down = (e: PointerEvent) => {
      if (drag || (e.button !== 0 && e.button !== 1)) return;
      cv.focus();
      const origin = local(e);
      cv.setPointerCapture(e.pointerId);
      const pointer = e.pointerId;
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        e.preventDefault();
        drag = { type: 'pan', pointer, x: origin.x, start: V().start };
        return;
      }
      const point = keyAt(origin);
      const additive = e.ctrlKey || e.metaKey;
      if (!point) {
        drag = {
          type: 'box', pointer, origin, end: origin, moved: false,
          base: additive || e.shiftKey ? selection.current : new Set(),
        };
        return;
      }
      if (additive) {
        const next = new Set(selection.current);
        if (!next.delete(point.id)) next.add(point.id);
        select(next);
        return;
      }
      if (!selection.current.has(point.id)) select(new Set([point.id]));
      const offset = off();
      let minSongTime = point.key.t + offset;
      const affected = curves().flatMap(({ path, curve }) => {
        const moving = new Set(curve.keys.filter((k) => selection.current.has(keyId(path, k.t))));
        for (const k of moving) minSongTime = Math.min(minSongTime, k.t + offset);
        return moving.size ? [{ path, before: curve, current: curve, moving }] : [];
      });
      drag = {
        type: 'keys', pointer, origin, anchor: point.key, offset, range: range(), curves: affected,
        minSongTime, dt: 0, dv: 0, started: false,
      };
    };
    const moveKeys = (d: Extract<Drag, { type: 'keys' }>, pos: Point, free: boolean) => {
      if (!d.started && Math.hypot(pos.x - d.origin.x, pos.y - d.origin.y) < 3) return;
      // A project edit during the gesture may have replaced one of these curves.
      if (d.curves.some(({ path, current }) => P().automation[path] !== current)) return;
      const anchorTime = d.anchor.t + d.offset;
      const dx = pos.x - d.origin.x;
      let dt = dx === 0 ? 0 : snapT(anchorTime + dx / V().pxPerSec, free) - anchorTime;
      dt = Math.max(-Math.max(0, d.minSongTime), dt);
      const { vOf } = valueScale(d.range);
      const dv = vOf(pos.y) - vOf(d.origin.y);
      // Keep the group's current time when any selected key would collide on its own curve.
      if (d.curves.some(({ before, moving }) => {
        const movedTimes = [...moving].map((k) => k.t + dt);
        return before.keys.some((k) => !moving.has(k) && movedTimes.some((t) => Math.abs(t - k.t) < KEY_TIME_EPSILON));
      })) {
        dt = d.dt;
      }
      if (dt === d.dt && dv === d.dv) return;
      const next = new Set<string>();
      const edits: Record<string, Curve> = {};
      for (const { path, before, moving } of d.curves) {
        const keys = before.keys.map((k) => {
          if (!moving.has(k)) return k;
          const moved = { ...k, t: k.t + dt, v: k.v + dv };
          next.add(keyId(path, moved.t));
          return moved;
        });
        edits[path] = { keys: keys.sort((a, b) => a.t - b.t) };
      }
      if (!d.started) beginGesture();
      d.started = true;
      d.dt = dt;
      d.dv = dv;
      select(next);
      useEditor.getState().setCurves(edits);
      for (const curve of d.curves) curve.current = P().automation[curve.path];
    };
    const move = (e: PointerEvent) => {
      if (!drag || drag.pointer !== e.pointerId) return;
      const pos = local(e);
      if (drag.type === 'pan') {
        V().setView({ start: drag.start - (pos.x - drag.x) / V().pxPerSec });
        return;
      }
      if (drag.type === 'keys') {
        moveKeys(drag, pos, e.shiftKey);
        return;
      }
      const { origin } = drag;
      if (!drag.moved && Math.hypot(pos.x - origin.x, pos.y - origin.y) < 3) return;
      drag.moved = true;
      drag.end = { x: Math.max(0, Math.min(pos.x, cv.clientWidth)), y: Math.max(0, Math.min(pos.y, cv.clientHeight)) };
      const visible = curves();
      const { yOf } = valueScale(range(visible));
      const o = off();
      const next = new Set(drag.base);
      const xMin = Math.min(origin.x, drag.end.x);
      const xMax = Math.max(origin.x, drag.end.x);
      const yMin = Math.min(origin.y, drag.end.y);
      const yMax = Math.max(origin.y, drag.end.y);
      for (const { key, id } of keyPoints(visible)) {
        const x = xOf(key.t + o);
        const y = yOf(key.v);
        if (x >= xMin && x <= xMax && y >= yMin && y <= yMax) next.add(id);
      }
      select(next);
    };
    const finish = () => {
      if (drag?.type === 'keys' && drag.started) endGesture();
      drag = null;
    };
    const up = (e: PointerEvent) => {
      if (!drag || drag.pointer !== e.pointerId) return;
      if (drag.type === 'box' && !drag.moved && e.type === 'pointerup') {
        select(drag.base);
        transport.seek(snapT(tOf(local(e).x), e.shiftKey));
      }
      finish();
      draw();
    };
    const dbl = (e: MouseEvent) => {
      const path = plot().active?.path;
      if (!path || e.ctrlKey || e.metaKey || e.altKey) return;
      const c = P().automation[path];
      const pos = local(e);
      if (!c || keyAt(pos)) return;
      const { x, y } = pos;
      const t = snapT(tOf(x), e.shiftKey) - off();
      const key: Keyframe = { t, v: valueScale(range()).vOf(y), interp: 'smooth' };
      const keys = [...c.keys.filter((k) => Math.abs(k.t - t) > KEY_TIME_EPSILON), key].sort((a, b) => a.t - b.t);
      select(new Set([keyId(path, t)]));
      useEditor.getState().setCurves({ [path]: { keys } });
    };
    const ctxMenu = (e: MouseEvent) => {
      e.preventDefault();
      const point = keyAt(local(e));
      if (!point || e.ctrlKey || e.metaKey || drag) return;
      const { path, key, id } = point;
      const interp = INTERPS[(INTERPS.indexOf(key.interp) + 1) % INTERPS.length];
      const keys = P().automation[path].keys.map((k) => k === key ? { ...k, interp } : k);
      if (!selection.current.has(id)) select(new Set([id]));
      useEditor.getState().setCurves({ [path]: { keys } });
    };
    const key = (e: KeyboardEvent) => {
      if (drag) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
        e.preventDefault();
        select(new Set(keyPoints(curves()).map(({ id }) => id)));
        return;
      }
      if (!selection.current.size) return;
      if (e.key === 'Escape') {
        select(new Set());
        return;
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      e.stopPropagation();
      const edits: Record<string, Curve> = {};
      for (const { path, curve } of curves()) {
        const keys = curve.keys.filter((k) => !selection.current.has(keyId(path, k.t)));
        if (keys.length !== curve.keys.length) edits[path] = { keys };
      }
      select(new Set());
      if (Object.keys(edits).length) useEditor.getState().setCurves(edits);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x } = local(e);
      if (e.ctrlKey || e.metaKey) zoomAt(tOf(x), Math.exp(-e.deltaY * 0.0015));
      else V().setView({ start: V().start + (e.deltaX || e.deltaY) / V().pxPerSec });
    };

    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('lostpointercapture', up);
    cv.addEventListener('dblclick', dbl);
    cv.addEventListener('contextmenu', ctxMenu);
    cv.addEventListener('keydown', key);
    cv.addEventListener('wheel', wheel, { passive: false });
    const offs = [onTime(draw), useEditor.subscribe(draw), useView.subscribe(draw)];
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    redraw.current = draw;
    draw();
    return () => {
      finish();
      redraw.current = null;
      offs.forEach((f) => f());
      ro.disconnect();
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('lostpointercapture', up);
      cv.removeEventListener('dblclick', dbl);
      cv.removeEventListener('contextmenu', ctxMenu);
      cv.removeEventListener('keydown', key);
      cv.removeEventListener('wheel', wheel);
    };
  }, [plotScope, select]);

  return (
    <div className="curve-editor" onKeyDown={(event) => {
      const step = keyframeDirection(event.nativeEvent);
      if (!step || !active || (event.target as HTMLElement).closest('input, textarea, select')) return;
      event.preventDefault();
      event.stopPropagation();
      seekKeyframe(step, paths);
    }}>
      <div className="panel-bar">
        <select className="curve-picker" aria-label="Curve" value={active?.path ?? ''} onChange={(e) => useEditor.getState().selectCurve(e.target.value)} disabled={!list.length}>
          {list.length === 0 && <option value="">(no curves)</option>}
          {list.map((c) => (
            <option key={c.path} value={c.path}>
              {c.label}
            </option>
          ))}
        </select>
        {toggleComponents && (
          <button type="button" className={combined ? 'on' : ''} aria-pressed={combined} onClick={toggleComponents} title="Show this parameter’s animated components together">
            All components
          </button>
        )}
        <div className="curve-edit-controls">
          <button type="button" aria-label="Select all keys" title="Select all keys on the displayed curves (Ctrl/⌘+A)" disabled={!points.length} onClick={() => {
            select(new Set(points.map(({ id }) => id)));
            ref.current?.focus();
          }}>Select all</button>
          <label title="Easing from each selected key to its next key">
            Ease
            <select value={easeValue} onChange={(e) => applyEase(e.target.value as Interp)} disabled={!selectedPoints.length}>
              <option value="" disabled>{selectedPoints.length ? 'Mixed' : 'Select keys'}</option>
              {INTERPS.map((interp) => <option key={interp} value={interp}>{EASE_LABELS[interp]}</option>)}
            </select>
          </label>
        </div>
        {active && <KeyframeButtons paths={paths} />}
        {combined && (
          <span className="curve-legend" aria-label="Component colors">
            {visible.map(({ path, axis, label, color }) => <span key={path} title={label} style={{ color }}>{axis.toUpperCase()}</span>)}
          </span>
        )}
        <span className="hint" title={HELP}>{selectedPoints.length ? `${selectedPoints.length} selected` : 'Drag to box-select'}</span>
      </div>
      <canvas className="curve-canvas" ref={ref} tabIndex={0} aria-label="Keyframe curves" title={HELP} />
    </div>
  );
}
