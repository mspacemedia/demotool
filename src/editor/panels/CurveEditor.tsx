import { useEffect, useRef } from 'react';
import { evalCurve } from '../../engine/curves';
import { paramSpecs } from '../../engine/graph/graph';
import type { Interp, Keyframe } from '../../engine/project';
import { beatAt, snapToBeat, timeOfBeat } from '../../engine/transport';
import { onTime, transport } from '../runtime';
import { beginGesture, endGesture, findNode, useEditor } from '../store/store';
import { useView, zoomAt } from '../store/view';
import { snapDivision } from './Timeline';
import { scopeTimeOffset } from '../keyTime';

const INTERPS: Interp[] = ['step', 'linear', 'smooth', 'ramp'];
const COMP = ['x', 'y', 'z', 'w'];
const COLOR_COMP = ['r', 'g', 'b', 'a'];

/** Automation paths belonging to the selected node, with display labels. */
function useCurveList() {
  const project = useEditor((s) => s.project);
  const nodeId = useEditor((s) => s.selectedNodeId);
  const found = nodeId ? findNode(project, nodeId) : undefined;
  if (!found) return { list: [] as { path: string; label: string }[], found };
  const prefix = `${found.sceneId}/${found.node.id}/`;
  const specs = paramSpecs(found.node);
  const list = Object.keys(project.automation)
    .filter((p) => p.startsWith(prefix))
    .map((path) => {
      const [name, comp] = path.slice(prefix.length).split('/');
      const spec = specs.find((s) => s.name === name);
      const c = Number(comp);
      const label = spec && spec.size > 1 ? `${spec.label ?? name}.${(spec.color ? COLOR_COMP : COMP)[c]}` : (spec?.label ?? name);
      return { path, label };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return { list, found };
}

export function CurveEditor() {
  const ref = useRef<HTMLCanvasElement>(null);
  const { list, found } = useCurveList();
  const selectedCurve = useEditor((s) => s.selectedCurve);
  const active = list.find((c) => c.path === selectedCurve) ?? list[0];
  const activePath = useRef<string | null>(null);
  activePath.current = active?.path ?? null;

  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    const P = () => useEditor.getState().project;
    const V = () => useView.getState();
    let selKey: Keyframe | null = null; // identity of the selected key object
    let drag: { key: Keyframe; vmin: number; vmax: number } | { pan: true; x0: number; start0: number } | null = null;
    let frozenRange: [number, number] | null = null;
    const PAD = 14;

    const curve = () => (activePath.current ? P().automation[activePath.current] : undefined);
    /** song time = key time + off (scene keys are clip-relative; master keys are song time) */
    const off = () => (activePath.current ? scopeTimeOffset(P(), activePath.current.split('/')[0], transport.time(), useEditor.getState().selectedClipId) : 0);
    const xOf = (t: number) => (t - V().start) * V().pxPerSec;
    const tOf = (x: number) => V().start + x / V().pxPerSec;
    const range = (): [number, number] => {
      if (frozenRange) return frozenRange;
      const c = curve();
      if (!c || !c.keys.length) return [0, 1];
      let mn = Math.min(...c.keys.map((k) => k.v));
      let mx = Math.max(...c.keys.map((k) => k.v));
      if (mx - mn < 1e-3) {
        mn -= 0.5;
        mx += 0.5;
      }
      const pad = (mx - mn) * 0.15;
      return [mn - pad, mx + pad];
    };
    const yOf = (v: number, r = range()) => PAD + (1 - (v - r[0]) / (r[1] - r[0])) * (cv.clientHeight - PAD * 2);
    const vOf = (y: number, r = range()) => r[0] + (1 - (y - PAD) / (cv.clientHeight - PAD * 2)) * (r[1] - r[0]);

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
      const c = curve();
      const r = range();
      const o = off();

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
      // value grid
      // value grid step: 1/2/5 x 10^n, at least ~22px apart
      const span = r[1] - r[0];
      const maxLines = Math.max(2, Math.floor((h - PAD * 2) / 22));
      const base = Math.pow(10, Math.floor(Math.log10(span / maxLines)));
      const stepV = [1, 2, 5, 10].map((m) => m * base).find((s) => span / s <= maxLines) ?? base * 10;
      ctx.fillStyle = '#5d6270';
      for (let v = Math.ceil(r[0] / stepV) * stepV; v <= r[1]; v += stepV) {
        const y = Math.round(yOf(v, r)) + 0.5;
        ctx.strokeStyle = Math.abs(v) < stepV / 2 ? '#34374a' : '#1d1f26';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        ctx.fillText(Number(v.toPrecision(4)).toString(), 4, y - 2);
      }

      if (!c) {
        ctx.fillStyle = '#6c7180';
        ctx.fillText(found ? 'No animated params on this node. Click ◇ next to a param in the Inspector to add a key.' : 'Select a scene or master node.', 12, h / 2);
      } else {
        // curve
        ctx.strokeStyle = '#f2b13d';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let px = 0; px <= w; px += 1) {
          const y = yOf(evalCurve(c, tOf(px) - o), r);
          if (px === 0) ctx.moveTo(px, y);
          else ctx.lineTo(px, y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        // keys
        for (const k of c.keys) {
          const kx = xOf(k.t + o);
          const ky = yOf(k.v, r);
          const sel = selKey && k.t === selKey.t && k.v === selKey.v;
          ctx.fillStyle = sel ? '#fff' : '#f2b13d';
          ctx.fillRect(kx - 4, ky - 4, 8, 8);
          if (sel) {
            ctx.fillStyle = '#fff';
            ctx.fillText(`${k.v.toFixed(3)} @ ${(k.t + o).toFixed(2)}s · ${k.interp} (right-click to change)`, kx + 8, ky - 8);
          }
        }
      }
      // playhead
      const px = Math.round(xOf(transport.time())) + 0.5;
      ctx.strokeStyle = '#ff4d6a';
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    };

    const local = (e: { clientX: number; clientY: number }) => {
      const b = cv.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const keyAt = (x: number, y: number): Keyframe | null => {
      const c = curve();
      if (!c) return null;
      const o = off();
      for (const k of c.keys) if (Math.abs(xOf(k.t + o) - x) <= 6 && Math.abs(yOf(k.v) - y) <= 6) return k;
      return null;
    };
    const write = (keys: Keyframe[]) => {
      const path = activePath.current;
      if (path) useEditor.getState().setCurve(path, { keys: [...keys].sort((a, b) => a.t - b.t) });
    };
    const snapT = (t: number, free: boolean) => {
      const p = P();
      return Math.max(0, free ? t : snapToBeat(t, p.bpm, p.beatOffset, snapDivision(V().pxPerSec, p.bpm) * 2));
    };

    const down = (e: PointerEvent) => {
      cv.focus();
      const { x, y } = local(e);
      cv.setPointerCapture(e.pointerId);
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        drag = { pan: true, x0: x, start0: V().start };
        return;
      }
      if (e.button !== 0) return;
      const k = keyAt(x, y);
      selKey = k;
      if (k) {
        frozenRange = range();
        beginGesture();
        drag = { key: k, vmin: frozenRange[0], vmax: frozenRange[1] };
      } else {
        transport.seek(snapT(tOf(x), e.shiftKey));
      }
      draw();
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const { x, y } = local(e);
      if ('pan' in drag) {
        V().setView({ start: drag.start0 - (x - drag.x0) / V().pxPerSec });
        return;
      }
      const c = curve();
      if (!c) return;
      const d = drag;
      const old = c.keys.find((k) => k.t === d.key.t && k.v === d.key.v) ?? d.key;
      const moved: Keyframe = { ...old, t: snapT(tOf(x), e.shiftKey) - off(), v: vOf(y, frozenRange!) };
      // don't let two keys share a time
      if (c.keys.some((k) => k !== old && Math.abs(k.t - moved.t) < 1e-4)) moved.t = old.t;
      write(c.keys.map((k) => (k === old ? moved : k)));
      drag.key = moved;
      selKey = moved;
    };
    const up = () => {
      if (drag && !('pan' in drag)) endGesture();
      drag = null;
      frozenRange = null;
      draw();
    };
    const dbl = (e: MouseEvent) => {
      const c = curve();
      if (!c) return;
      const { x, y } = local(e);
      if (keyAt(x, y)) return;
      const t = snapT(tOf(x), e.shiftKey) - off();
      const key: Keyframe = { t, v: vOf(y), interp: 'smooth' };
      write([...c.keys.filter((k) => Math.abs(k.t - t) > 1e-4), key]);
      selKey = key;
    };
    const ctxMenu = (e: MouseEvent) => {
      e.preventDefault();
      const c = curve();
      const { x, y } = local(e);
      const k = keyAt(x, y);
      if (!c || !k) return;
      const next: Keyframe = { ...k, interp: INTERPS[(INTERPS.indexOf(k.interp) + 1) % INTERPS.length] };
      write(c.keys.map((q) => (q === k ? next : q)));
      selKey = next;
    };
    const key = (e: KeyboardEvent) => {
      const c = curve();
      if (!c || !selKey || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
      e.preventDefault();
      e.stopPropagation();
      const s = selKey;
      write(c.keys.filter((k) => !(k.t === s.t && k.v === s.v)));
      selKey = null;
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
    cv.addEventListener('dblclick', dbl);
    cv.addEventListener('contextmenu', ctxMenu);
    cv.addEventListener('keydown', key);
    cv.addEventListener('wheel', wheel, { passive: false });
    const offs = [onTime(draw), useEditor.subscribe(draw), useView.subscribe(draw)];
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    draw();
    return () => {
      offs.forEach((f) => f());
      ro.disconnect();
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('dblclick', dbl);
      cv.removeEventListener('contextmenu', ctxMenu);
      cv.removeEventListener('keydown', key);
      cv.removeEventListener('wheel', wheel);
    };
  }, [found?.node.id]);

  return (
    <div className="curve-editor">
      <div className="panel-bar">
        <select value={active?.path ?? ''} onChange={(e) => useEditor.getState().selectCurve(e.target.value)} disabled={!list.length}>
          {list.length === 0 && <option value="">(no curves)</option>}
          {list.map((c) => (
            <option key={c.path} value={c.path}>
              {c.label}
            </option>
          ))}
        </select>
        <span className="hint" title="Drag keys · double-click to add · right-click: step/linear/smooth/ramp · Del removes · Shift = no snap">Drag keys · double-click to add · right-click: step/linear/smooth/ramp · Del removes · Shift = no snap</span>
      </div>
      <canvas className="curve-canvas" ref={ref} tabIndex={0} />
    </div>
  );
}
