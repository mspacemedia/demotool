import { useEffect, useReducer, useRef } from 'react';
import { TrackerFilter, useTrackerSync } from './TrackerFilter';
import { DEFAULT_HITS, HIT_RATE, LISTEN_LABELS, type Listen } from '../../engine/hits';
import { MASTER_SCOPE, productionEnd, type Clip, type Project } from '../../engine/project';
import { beatAt, snapToBeat, timeOfBeat } from '../../engine/transport';
import type { AudioClip } from '../../engine/audioMix';
import { assetPeaks, audioBuffers, hitData, onTime, peaks, transport } from '../runtime';
import { scopeTimeOffset } from '../keyTime';
import { beginGesture, endGesture, findNode, useEditor } from '../store/store';
import { useView, zoomAt } from '../store/view';
import { ShortcutsButton } from '../ShortcutsOverlay';
import { clipsInBox, moveGroup, trimEnd, trimStart, type ClipPatches } from '../timelineEdit';

const RULER = 20;
const WAVE = 44;
const MAX_ROW = 26;
const MIN_ROW = 12;
const KEYS = 16;
const EDGE = 6;
/** audio fade handles: square size, and how far down the clip they can be grabbed */
const FADE_HANDLE = 7;
const FADE_GRAB = 9;

const COLORS = ['#5b45c4', '#3c7dd9', '#2fa37a', '#c4733c', '#c4456f', '#8a9a2f'];

/** Grid snap division (per beat) appropriate for the zoom level. */
export function snapDivision(pxPerSec: number, bpm: number): number {
  const pxPerBeat = (pxPerSec * 60) / bpm;
  return pxPerBeat > 120 ? 4 : pxPerBeat > 50 ? 2 : 1;
}

type Drag =
  | { kind: 'scrub' }
  // snapshot: every clip as it was when the drag began; touched: clips this drag has changed so far
  | { kind: 'move'; clip: Clip; grabT: number; ids: string[]; snapshot: Clip[]; touched: Set<string>; moved: boolean; collapse: boolean }
  | { kind: 'resize-l' | 'resize-r'; clip: Clip; snapshot: Clip[]; touched: Set<string> }
  | { kind: 'box'; t0: number; y0: number; t1: number; y1: number; base: string[] }
  | { kind: 'pan'; x0: number; start0: number }
  | { kind: 'amove'; clip: AudioClip; grabT: number }
  | { kind: 'aresize-l' | 'aresize-r'; clip: AudioClip }
  | { kind: 'afade-in' | 'afade-out'; clip: AudioClip };

/** Hit detection settings: which band counts as a hit, and how strong it must be. */
function HitsBar() {
  const saved = useEditor((s) => s.project.hits);
  const hits = { ...DEFAULT_HITS, ...saved };
  const hasMusic = useEditor((s) => s.project.audioClips.length > 0);
  const show = useView((s) => s.showHits);
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    hitData.listeners.add(force);
    return () => void hitData.listeners.delete(force);
  }, []);
  const st = useEditor.getState();
  const sync = useTrackerSync();
  const tracker = hits.source === 'tracker';
  const bpmish = hitData.times.length > 4 ? (60 * (hitData.times.length - 1)) / (hitData.times[hitData.times.length - 1] - hitData.times[0]) : 0;
  return (
    <div className="hits-bar" title="Hits are the moments the music actually hits (kicks by default). uHit and the ∿ 'Hits' modulator fire on them, instead of on every beat of the grid.">
      <label className={`hits-show ${show ? 'on' : ''}`}>
        <input type="checkbox" checked={show} onChange={(e) => useView.getState().set({ showHits: e.target.checked })} /> Hits
      </label>
      {(sync || tracker) && (
        <label title="Hits from the sound (detected), or from the notes of the tracker module (exact)">
          from
          <select value={hits.source ?? 'audio'} onChange={(e) => st.setHits({ source: e.target.value as 'audio' | 'tracker' })}>
            <option value="audio">the sound</option>
            <option value="tracker">tracker notes</option>
          </select>
        </label>
      )}
      {tracker ? (
        <TrackerFilter channel={hits.channel ?? 0} instrument={hits.instrument ?? 0} onChange={(p) => st.setHits(p)} />
      ) : (
      <>
      <label>
        listen
        <select value={hits.listen} onChange={(e) => st.setHits({ listen: e.target.value as Listen })}>
          {(Object.keys(LISTEN_LABELS) as Listen[]).map((k) => (
            <option key={k} value={k}>
              {LISTEN_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <label title="Only hits stronger than this count (the dashed line in the waveform strip). Raise it so hats, bass notes and fills stop firing.">
        threshold
        <input type="range" min={0.05} max={0.95} step={0.01} value={hits.threshold} onPointerDown={beginGesture} onPointerUp={endGesture} onChange={(e) => st.setHits({ threshold: Number(e.target.value) })} />
        <span className="num">{hits.threshold.toFixed(2)}</span>
      </label>
      </>
      )}
      {hasMusic ? (
        <span className="muted small">
          {hitData.times.length} hits{bpmish ? ` · avg ${bpmish.toFixed(1)} per min` : ''}
        </span>
      ) : (
        <span className="muted small">load music to detect hits</span>
      )}
    </div>
  );
}

function RippleToggle() {
  const ripple = useView((s) => s.ripple);
  return (
    <label className={`ripple-toggle ${ripple ? 'on' : ''}`} title="Ripple: trimming a clip moves every clip after it, on all tracks, so the gaps stay. Hold Ctrl while trimming to do the opposite for one drag. Music clips don't move.">
      <input type="checkbox" checked={ripple} onChange={(e) => useView.getState().set({ ripple: e.target.checked })} /> Ripple
    </label>
  );
}

export function Timeline() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    let drag: Drag | null = null;
    let hoverCursor = 'default';

    const P = () => useEditor.getState().project;
    const V = () => useView.getState();
    const tracksTop = RULER + WAVE + 4;
    // row height shrinks so scene tracks, audio tracks and the keys strip always fit the panel
    let ROW = MAX_ROW;
    const relayout = () => {
      const p = P();
      const rows = trackCount(p) + audioTrackCount(p);
      const avail = cv.clientHeight - tracksTop - 10 - KEYS - 6;
      ROW = Math.max(MIN_ROW, Math.min(MAX_ROW, Math.floor(avail / Math.max(1, rows)) - 2));
    };
    const trackCount = (p: Project) => p.timeline.clips.reduce((m, c) => Math.max(m, c.track), 0) + 2;
    // audio tracks sit under the scene tracks
    const audioTop = (p: Project) => tracksTop + trackCount(p) * (ROW + 2) + 10;
    const audioTrackCount = (p: Project) => p.audioClips.reduce((m, c) => Math.max(m, c.track), -1) + 2;
    const audioTrackAt = (p: Project, y: number) => Math.max(0, Math.floor((y - audioTop(p)) / (ROW + 2)));
    const xOf = (t: number) => (t - V().start) * V().pxPerSec;
    const tOf = (x: number) => V().start + x / V().pxPerSec;
    /** x of an audio clip's fade-in / fade-out handles, kept inside the clip */
    const fadeHandleXs = (c: AudioClip) => {
      const x0 = xOf(c.start);
      const x1 = xOf(c.start + c.duration);
      const half = FADE_HANDLE / 2;
      return { fi: Math.min(Math.max(xOf(c.start + c.fadeIn), x0 + half), x1 - half), fo: Math.max(Math.min(xOf(c.start + c.duration - c.fadeOut), x1 - half), x0 + half) };
    };
    const snap = (t: number, free: boolean) => {
      const p = P();
      return free ? t : snapToBeat(t, p.bpm, p.beatOffset, snapDivision(V().pxPerSec, p.bpm));
    };

    /** the timeline selection: the Inspector's clip first, then the others selected with it */
    const selection = () => {
      const st = useEditor.getState();
      return st.selectedClipId ? [st.selectedClipId, ...st.extraClipIds] : [];
    };
    /** Apply a drag's patches; clips it changed earlier but not now go back to how they were (ripple switched off mid-drag). */
    const applyPatches = (d: { snapshot: Clip[]; touched: Set<string> }, patches: ClipPatches) => {
      for (const id of d.touched) {
        if (patches[id]) continue;
        const o = d.snapshot.find((c) => c.id === id);
        if (o) patches[id] = { start: o.start, duration: o.duration, track: o.track, offset: o.offset };
      }
      for (const id of Object.keys(patches)) d.touched.add(id);
      useEditor.getState().updateClips(patches);
    };
    const rippleOn = (e: { ctrlKey: boolean; metaKey: boolean }) => V().ripple !== (e.ctrlKey || e.metaKey);

    const draw = () => {
      relayout();
      const t = transport.time();
      const p = P();
      const v = V();
      const st = useEditor.getState();
      const dpr = window.devicePixelRatio;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#15161a';
      ctx.fillRect(0, 0, w, h);
      ctx.font = '10px ui-monospace, Consolas, monospace';

      // beyond project end
      const endX = xOf(p.duration);
      if (endX < w) {
        ctx.fillStyle = '#0c0d10';
        ctx.fillRect(Math.max(0, endX), 0, w - endX, h);
      }

      // beat grid
      const pxPerBeat = (v.pxPerSec * 60) / p.bpm;
      const bpb = p.beatsPerBar;
      const div = snapDivision(v.pxPerSec, p.bpm);
      const barStep = pxPerBeat * bpb < 24 ? Math.ceil(24 / (pxPerBeat * bpb)) : 1;
      const b0 = Math.floor(beatAt(tOf(0), p.bpm, p.beatOffset)) - 1;
      const b1 = Math.ceil(beatAt(tOf(w), p.bpm, p.beatOffset)) + 1;
      for (let b = b0; b <= b1; b++) {
        const bar = ((b % bpb) + bpb) % bpb === 0;
        const barIndex = Math.floor(b / bpb);
        if (!bar && pxPerBeat < 6) continue;
        if (bar && barIndex % barStep !== 0 && pxPerBeat * bpb < 24) continue;
        const bx = Math.round(xOf(timeOfBeat(b, p.bpm, p.beatOffset))) + 0.5;
        ctx.strokeStyle = bar ? '#30333e' : '#20222a';
        ctx.beginPath();
        ctx.moveTo(bx, bar ? 0 : RULER - 5);
        ctx.lineTo(bx, h);
        ctx.stroke();
        if (bar) {
          ctx.fillStyle = '#8a8f9c';
          ctx.fillText(String(barIndex + 1), bx + 3, 12);
        }
        if (div > 1) {
          ctx.strokeStyle = '#1a1c22';
          for (let d = 1; d < div; d++) {
            const sx = Math.round(xOf(timeOfBeat(b + d / div, p.bpm, p.beatOffset))) + 0.5;
            ctx.beginPath();
            ctx.moveTo(sx, tracksTop);
            ctx.lineTo(sx, h);
            ctx.stroke();
          }
        }
      }
      ctx.strokeStyle = '#2a2c35';
      ctx.beginPath();
      ctx.moveTo(0, RULER + 0.5);
      ctx.lineTo(w, RULER + 0.5);
      ctx.stroke();

      // waveform
      const wy = RULER + WAVE / 2;
      if (peaks && transport.duration > 0) {
        const n = peaks.length / 2;
        const audioDur = transport.duration;
        ctx.fillStyle = '#3b6ea8';
        for (let px = 0; px < w; px++) {
          const tt = tOf(px);
          if (tt < 0 || tt > audioDur) continue;
          const i0 = Math.floor((tt / audioDur) * n);
          const i1 = Math.max(i0 + 1, Math.floor((tOf(px + 1) / audioDur) * n));
          let mn = 0;
          let mx = 0;
          for (let i = i0; i < Math.min(n, i1); i++) {
            mn = Math.min(mn, peaks[i * 2]);
            mx = Math.max(mx, peaks[i * 2 + 1]);
          }
          ctx.fillRect(px, wy - mx * (WAVE / 2), 1, Math.max(1, (mx - mn) * (WAVE / 2)));
        }
        // hits: strength (amber bars from the bottom of the strip), the threshold line, and a tick per hit
        const hs = hitData.strength;
        if (useView.getState().showHits) {
          if (hs) {
          const thr = { ...DEFAULT_HITS, ...p.hits }.threshold;
          const base = RULER + WAVE - 1;
          ctx.fillStyle = 'rgba(242, 177, 61, 0.55)';
          for (let px = 0; px < w; px++) {
            const i0 = Math.max(0, Math.floor(tOf(px) * HIT_RATE));
            const i1 = Math.min(hs.length, Math.max(i0 + 1, Math.floor(tOf(px + 1) * HIT_RATE)));
            let mx = 0;
            for (let i = i0; i < i1; i++) mx = Math.max(mx, hs[i]);
            if (mx > 0.02) ctx.fillRect(px, base - mx * (WAVE - 4), 1, mx * (WAVE - 4));
          }
          const ty = Math.round(base - thr * (WAVE - 4)) + 0.5;
          ctx.strokeStyle = 'rgba(255, 90, 120, 0.85)';
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(0, ty);
          ctx.lineTo(w, ty);
          ctx.stroke();
          ctx.setLineDash([]);
          }
          // a tick per hit (tracker hits have no strength curve, only the ticks)
          ctx.fillStyle = '#f2b13d';
          for (const ht of hitData.times) {
            const x = xOf(ht);
            if (x < -2 || x > w + 2) continue;
            ctx.fillRect(Math.round(x) - 1, RULER + 1, 2, 5);
          }
        }
      } else {
        ctx.fillStyle = '#555a66';
        ctx.fillText('No music loaded. Use “Load music” (mp3/ogg/wav, or a .mod/.xm/.s3m/.it module); the beat grid will lock to it.', 8, wy + 3);
      }

      // tracks + clips
      const tc = trackCount(p);
      for (let tr = 0; tr < tc; tr++) {
        ctx.fillStyle = tr % 2 ? '#17181d' : '#191a20';
        ctx.globalAlpha = 0.6;
        ctx.fillRect(0, tracksTop + tr * (ROW + 2), w, ROW);
        ctx.globalAlpha = 1;
      }
      for (const c of p.timeline.clips) {
        const si = p.scenes.findIndex((s) => s.id === c.sceneId);
        const sc = p.scenes[si];
        const y = tracksTop + c.track * (ROW + 2);
        const x0 = xOf(c.start);
        const x1 = xOf(c.start + c.duration);
        if (x1 < 0 || x0 > w) continue;
        const selected = c.id === st.selectedClipId || (!!st.selectedClipId && st.extraClipIds.includes(c.id));
        ctx.fillStyle = COLORS[si % COLORS.length] ?? '#444';
        ctx.globalAlpha = c.sceneId === st.selectedSceneId ? 1 : 0.65;
        ctx.fillRect(x0 + 1, y, x1 - x0 - 2, ROW);
        ctx.globalAlpha = 1;
        if (c.transition && c.transition.type !== 'cut' && c.transition.duration > 0) {
          const tx = xOf(c.start + c.transition.duration);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.beginPath();
          ctx.moveTo(x0 + 1, y);
          ctx.lineTo(x0 + 1, y + ROW);
          ctx.lineTo(tx, y);
          ctx.fill();
        }
        if (c.transitionOut && c.transitionOut.type !== 'cut' && c.transitionOut.duration > 0) {
          const tx = xOf(c.start + c.duration - c.transitionOut.duration);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.beginPath();
          ctx.moveTo(x1 - 1, y);
          ctx.lineTo(x1 - 1, y + ROW);
          ctx.lineTo(tx, y);
          ctx.fill();
        }
        if (selected) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x0 + 1.5, y + 0.5, x1 - x0 - 3, ROW - 1);
          ctx.lineWidth = 1;
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0 + 1, y, x1 - x0 - 2, ROW);
        ctx.clip();
        ctx.fillStyle = '#f1effa';
        const label = `${sc?.name ?? '?'}${c.transition && c.transition.type !== 'cut' ? `  ⟋ ${c.transition.type}` : ''}${c.transitionOut && c.transitionOut.type !== 'cut' ? `  ⟍ ${c.transitionOut.type}` : ''}`;
        ctx.fillText(label, Math.max(x0, 0) + 6, y + Math.min(16, ROW - 3));
        ctx.restore();
      }

      // audio tracks: clips with their own waveform and fade envelope
      const at = audioTop(p);
      ctx.fillStyle = '#5a6a78';
      ctx.fillText('♫ audio', 4, at - 2);
      for (let tr = 0; tr < audioTrackCount(p); tr++) {
        ctx.fillStyle = tr % 2 ? '#141a1d' : '#161d20';
        ctx.fillRect(0, at + tr * (ROW + 2), w, ROW);
      }
      for (const c of p.audioClips) {
        const y = at + c.track * (ROW + 2);
        const x0 = xOf(c.start);
        const x1 = xOf(c.start + c.duration);
        if (x1 < 0 || x0 > w) continue;
        const sel = c.id === st.selectedAudioClipId;
        // analysis-only clips (stems): muted, drawn in amber
        const stem = !!c.analysisOnly;
        ctx.fillStyle = stem ? (sel ? '#5a4a1e' : '#3d3418') : sel ? '#1f6b63' : '#1a4a46';
        ctx.fillRect(x0 + 1, y, x1 - x0 - 2, ROW);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0 + 1, y, x1 - x0 - 2, ROW);
        ctx.clip();
        const pk = assetPeaks.get(c.assetId);
        const buf = audioBuffers.get(c.assetId);
        if (pk && buf) {
          const n = pk.length / 2;
          ctx.fillStyle = stem ? '#e0c341' : '#5fd4c8';
          const mid = y + ROW / 2;
          for (let px = Math.max(0, Math.floor(x0)); px < Math.min(w, x1); px++) {
            const ft = c.offset + (tOf(px) - c.start);
            if (ft < 0 || ft > buf.duration) continue;
            const i = Math.min(n - 1, Math.floor((ft / buf.duration) * n));
            const a = Math.min(1, Math.max(Math.abs(pk[i * 2]), pk[i * 2 + 1]) * c.gain);
            ctx.fillRect(px, mid - a * (ROW / 2 - 2), 1, Math.max(1, a * (ROW - 4)));
          }
        }
        // fade envelope
        ctx.strokeStyle = '#f2b13d';
        ctx.beginPath();
        ctx.moveTo(x0, y + ROW);
        ctx.lineTo(xOf(c.start + c.fadeIn), y + 2);
        ctx.lineTo(xOf(c.start + c.duration - c.fadeOut), y + 2);
        ctx.lineTo(x1, y + ROW);
        ctx.stroke();
        const name = p.assets.find((a) => a.id === c.assetId)?.name ?? '?';
        ctx.fillStyle = '#e6fffb';
        ctx.fillText(name, Math.max(x0, 0) + 6, y + Math.min(11, ROW - 2));
        // fade handles at the top of each slope (at the corners when there is no fade): drag to set the fade
        const fx = fadeHandleXs(c);
        for (const [hx, kind] of [[fx.fi, 'afade-in'], [fx.fo, 'afade-out']] as const) {
          const active = drag?.kind === kind && drag.clip.id === c.id;
          ctx.fillStyle = active ? '#fff' : '#f2b13d';
          ctx.fillRect(Math.round(hx - FADE_HANDLE / 2), y + 1, FADE_HANDLE, FADE_HANDLE - 1);
          if (active) {
            const len = kind === 'afade-in' ? c.fadeIn : c.fadeOut;
            const label = `${len.toFixed(2)} s · ${(len / (60 / p.bpm)).toFixed(1)} beats`;
            const tw = ctx.measureText(label).width;
            const lx = kind === 'afade-in' ? hx + 8 : hx - tw - 8;
            ctx.fillStyle = 'rgba(10,11,14,0.9)';
            ctx.fillRect(lx - 4, y, tw + 8, Math.max(ROW, 14));
            ctx.fillStyle = '#fff';
            ctx.fillText(label, lx, y + Math.max(ROW, 14) / 2 + 4);
          }
        }
        ctx.restore();
        if (sel) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x0 + 1.5, y + 0.5, x1 - x0 - 3, ROW - 1);
          ctx.lineWidth = 1;
        }
      }

      // automation keys for the selected node
      const ky = h - KEYS / 2;
      const found = st.selectedNodeId ? findNode(p, st.selectedNodeId) : undefined;
      if (found) {
        const prefix = `${found.sceneId}/${found.node.id}/`;
        // scene keys are in scene-local time: draw them where they play (the clip under the playhead / selected)
        const keyOff = scopeTimeOffset(p, found.sceneId, t, st.selectedClipId);
        for (const [path, curve] of Object.entries(p.automation)) {
          if (!path.startsWith(prefix)) continue;
          ctx.fillStyle = path === st.selectedCurve ? '#ffd27a' : '#f2b13d';
          for (const k of curve.keys) {
            const kx = xOf(k.t + keyOff);
            if (kx < -5 || kx > w + 5) continue;
            ctx.beginPath();
            ctx.moveTo(kx, ky - 4);
            ctx.lineTo(kx + 4, ky);
            ctx.lineTo(kx, ky + 4);
            ctx.lineTo(kx - 4, ky);
            ctx.fill();
          }
        }
        ctx.fillStyle = '#6c7180';
        ctx.fillText(found.sceneId === MASTER_SCOPE ? `keys: ${found.node.name}` : 'keys', 4, ky + 3);
      }

      // end of production (end of the last clip): player and video export stop here
      const pe = productionEnd(p);
      if (p.timeline.clips.length && pe < p.duration - 1e-3) {
        const ex = Math.round(xOf(pe)) + 0.5;
        ctx.strokeStyle = '#5fd49a';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(ex, 0);
        ctx.lineTo(ex, h);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#5fd49a';
        ctx.fillText('END', ex + 3, h - 4);
      }

      // box selection
      if (drag?.kind === 'box') {
        const bx0 = xOf(Math.min(drag.t0, drag.t1));
        const bx1 = xOf(Math.max(drag.t0, drag.t1));
        const by0 = Math.min(drag.y0, drag.y1);
        const by1 = Math.max(drag.y0, drag.y1);
        ctx.fillStyle = 'rgba(139,108,255,0.15)';
        ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
        ctx.strokeStyle = '#8b6cff';
        ctx.strokeRect(Math.round(bx0) + 0.5, Math.round(by0) + 0.5, Math.round(bx1 - bx0), Math.round(by1 - by0));
      }

      // a seconds control hovered or dragged in the Inspector: where its time falls, in each clip of its scene
      const mark = v.timeMark;
      if (mark) {
        const clips = p.timeline.clips.filter((c) => c.sceneId === mark.scope);
        const places: { base: number; clip: Clip | null }[] = clips.length ? clips.map((c) => ({ base: c.start - (c.offset ?? 0), clip: c })) : [{ base: 0, clip: null }];
        for (const { base, clip } of places) {
          const t0 = base + (mark.from ?? 0);
          const t1 = t0 + mark.at;
          const before = !!clip && t1 < clip.start - 1e-6;
          const after = !!clip && t1 > clip.start + clip.duration + 1e-6;
          const colour = before || after ? '#ff9f43' : '#4dd8ff';
          const x1 = Math.round(xOf(t1)) + 0.5;
          if (mark.from !== undefined) {
            // a length: the span it covers, from the time it starts at
            const x0 = Math.round(xOf(t0)) + 0.5;
            ctx.fillStyle = before || after ? 'rgba(255, 159, 67, 0.22)' : 'rgba(77, 216, 255, 0.22)';
            ctx.fillRect(Math.min(x0, x1), RULER, Math.abs(x1 - x0), h - RULER);
            ctx.strokeStyle = before || after ? 'rgba(255, 159, 67, 0.6)' : 'rgba(77, 216, 255, 0.6)';
            ctx.beginPath();
            ctx.moveTo(x0, RULER);
            ctx.lineTo(x0, h);
            ctx.stroke();
          }
          ctx.strokeStyle = colour;
          ctx.setLineDash(before || after ? [4, 3] : []);
          ctx.beginPath();
          ctx.moveTo(x1, 0);
          ctx.lineTo(x1, h);
          ctx.stroke();
          ctx.setLineDash([]);
          const beat = beatAt(t1, p.bpm, p.beatOffset);
          const bar = Math.floor(beat / p.beatsPerBar);
          const inBar = Math.floor(beat - bar * p.beatsPerBar);
          const text = (x1 > w ? '→ ' : x1 < 0 ? '← ' : '') + `${mark.label} ${Number(mark.at.toFixed(3))} s · bar ${bar + 1}.${inBar + 1}${after ? ' · past the clip’s end' : before ? ' · before the clip starts' : ''}`;
          const tw = ctx.measureText(text).width + 8;
          // keep the label on screen when the line is off it
          const lx = Math.max(2, Math.min(w - tw - 2, x1 + 4));
          const ly = RULER + 2;
          ctx.fillStyle = 'rgba(12, 13, 16, 0.85)';
          ctx.fillRect(lx, ly, tw, 14);
          ctx.fillStyle = colour;
          ctx.fillText(text, lx + 4, ly + 10);
        }
      }

      // playhead
      const px = Math.round(xOf(t)) + 0.5;
      ctx.strokeStyle = '#ff4d6a';
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      ctx.fillStyle = '#ff4d6a';
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.fill();
    };

    const hit = (x: number, y: number): { clip: Clip; zone: 'l' | 'r' | 'body' } | null => {
      const p = P();
      for (const c of [...p.timeline.clips].reverse()) {
        const cy = tracksTop + c.track * (ROW + 2);
        if (y < cy || y >= cy + ROW) continue;
        const x0 = xOf(c.start);
        const x1 = xOf(c.start + c.duration);
        if (x < x0 || x > x1) continue;
        if (x - x0 <= EDGE) return { clip: c, zone: 'l' };
        if (x1 - x <= EDGE) return { clip: c, zone: 'r' };
        return { clip: c, zone: 'body' };
      }
      return null;
    };
    const hitAudio = (x: number, y: number): { clip: AudioClip; zone: 'l' | 'r' | 'body' | 'fi' | 'fo' } | null => {
      const p = P();
      const at = audioTop(p);
      for (const c of [...p.audioClips].reverse()) {
        const cy = at + c.track * (ROW + 2);
        if (y < cy || y >= cy + ROW) continue;
        const x0 = xOf(c.start);
        const x1 = xOf(c.start + c.duration);
        if (x < x0 || x > x1) continue;
        if (y < cy + FADE_GRAB) {
          // fade handles win over the trim edges in the clip's top band; the nearer one if they meet
          const fx = fadeHandleXs(c);
          const dIn = Math.abs(x - fx.fi);
          const dOut = Math.abs(x - fx.fo);
          if (Math.min(dIn, dOut) <= FADE_HANDLE) return { clip: c, zone: dIn <= dOut ? 'fi' : 'fo' };
        }
        if (x - x0 <= EDGE) return { clip: c, zone: 'l' };
        if (x1 - x <= EDGE) return { clip: c, zone: 'r' };
        return { clip: c, zone: 'body' };
      }
      return null;
    };
    const local = (e: { clientX: number; clientY: number }) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const trackAt = (y: number) => Math.max(0, Math.floor((y - tracksTop) / (ROW + 2)));

    // Delete/Backspace removes the selected clip only while the timeline has keyboard focus
    const keydown = (e: KeyboardEvent) => {
      const st = useEditor.getState();
      const sel = selection();
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) {
        e.preventDefault();
        if (sel.length > 1) st.deleteClips(sel);
        else st.deleteClip(sel[0]);
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
        e.preventDefault();
        const all = P().timeline.clips.map((c) => c.id);
        if (all.length) st.setClipSelection(st.selectedClipId ?? all[0], all);
      } else if (e.key === 'Escape' && sel.length > 1) {
        e.preventDefault();
        st.setClipSelection(sel[0], []);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedAudioClipId) {
        e.preventDefault();
        st.deleteAudioClip(st.selectedAudioClipId);
      }
    };
    const down = (e: PointerEvent) => {
      relayout();
      cv.focus();
      const { x, y } = local(e);
      cv.setPointerCapture(e.pointerId);
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        drag = { kind: 'pan', x0: x, start0: V().start };
        return;
      }
      if (e.button !== 0) return;
      const st = useEditor.getState();
      if (y >= audioTop(P()) - 4) {
        const ha = hitAudio(x, y);
        if (ha) {
          st.selectAudioClip(ha.clip.id);
          beginGesture();
          drag =
            ha.zone === 'body'
              ? { kind: 'amove', clip: ha.clip, grabT: tOf(x) - ha.clip.start }
              : ha.zone === 'fi' || ha.zone === 'fo'
                ? { kind: ha.zone === 'fi' ? 'afade-in' : 'afade-out', clip: ha.clip }
                : { kind: ha.zone === 'l' ? 'aresize-l' : 'aresize-r', clip: ha.clip };
          return;
        }
        st.selectAudioClip(null);
        drag = { kind: 'scrub' };
        transport.seek(Math.max(0, snap(tOf(x), e.shiftKey)));
        return;
      }
      const h = y >= tracksTop ? hit(x, y) : null;
      const mod = e.ctrlKey || e.metaKey;
      if (h) {
        const id = h.clip.id;
        const sel = selection();
        if (mod && h.zone === 'body') {
          // Ctrl+click: add the clip to the selection, or take it out
          if (sel.includes(id)) {
            const rest = sel.filter((x) => x !== id);
            st.setClipSelection(rest[0] ?? null, rest);
          } else st.setClipSelection(id, sel);
          return;
        }
        const inGroup = sel.length > 1 && sel.includes(id);
        if (!inGroup) st.selectClip(id);
        else if (sel[0] !== id) st.setClipSelection(id, sel);
        beginGesture();
        const snapshot = P().timeline.clips.map((c) => ({ ...c }));
        if (h.zone === 'body')
          drag = { kind: 'move', clip: h.clip, grabT: tOf(x) - h.clip.start, ids: inGroup ? sel : [id], snapshot, touched: new Set(), moved: false, collapse: inGroup };
        else drag = { kind: h.zone === 'l' ? 'resize-l' : 'resize-r', clip: h.clip, snapshot, touched: new Set() };
        return;
      }
      if (y >= tracksTop && mod) {
        // Ctrl+drag on empty lanes: box selection, added to what is selected
        const t = tOf(x);
        drag = { kind: 'box', t0: t, y0: y, t1: t, y1: y, base: selection() };
        return;
      }
      if (y >= tracksTop) st.selectClip(null);
      drag = { kind: 'scrub' };
      transport.seek(Math.max(0, snap(tOf(x), e.shiftKey)));
    };
    const move = (e: PointerEvent) => {
      const { x, y } = local(e);
      if (!drag) {
        const h = y >= audioTop(P()) - 4 ? hitAudio(x, y) : y >= tracksTop ? hit(x, y) : null;
        const c = h ? (h.zone === 'body' ? 'grab' : h.zone === 'fi' || h.zone === 'fo' ? 'col-resize' : 'ew-resize') : y < tracksTop ? 'text' : 'default';
        if (c !== hoverCursor) cv.style.cursor = hoverCursor = c;
        return;
      }
      const st = useEditor.getState();
      const free = e.shiftKey;
      switch (drag.kind) {
        case 'scrub':
          transport.seek(Math.max(0, snap(tOf(x), free)));
          break;
        case 'pan':
          V().setView({ start: drag.start0 - (x - drag.x0) / V().pxPerSec });
          break;
        case 'move': {
          const start = Math.max(0, snap(tOf(x) - drag.grabT, free));
          const patches = moveGroup(drag.snapshot, drag.ids, drag.clip.id, start, trackAt(y));
          const p0 = patches[drag.clip.id];
          if (!drag.moved && p0 && p0.start === drag.clip.start && p0.track === drag.clip.track) break;
          drag.moved = true;
          applyPatches(drag, patches);
          break;
        }
        case 'resize-l':
          // trim the in-point: content (and its keys) stay where they are in song time; with ripple the
          // clip keeps its start and everything after it moves instead
          applyPatches(drag, trimStart(drag.snapshot, drag.clip.id, snap(tOf(x), free), rippleOn(e)));
          break;
        case 'resize-r':
          applyPatches(drag, trimEnd(drag.snapshot, drag.clip.id, snap(tOf(x), free), rippleOn(e)));
          break;
        case 'box': {
          drag.t1 = tOf(x);
          drag.y1 = y;
          const inBox = clipsInBox(P().timeline.clips, drag.t0, drag.t1, trackAt(Math.min(drag.y0, y)), trackAt(Math.max(drag.y0, y)));
          const ids = [...new Set([...drag.base, ...inBox])];
          const cur = selection();
          if (ids.length !== cur.length || ids.some((id) => !cur.includes(id))) st.setClipSelection(cur.find((id) => ids.includes(id)) ?? ids[0] ?? null, ids);
          draw();
          break;
        }
        case 'amove': {
          const start = Math.max(0, snap(tOf(x) - drag.grabT, free));
          st.updateAudioClip(drag.clip.id, { start, track: audioTrackAt(P(), y) });
          break;
        }
        case 'aresize-l': {
          // trim the in-point: the audio stays where it is in song time
          const c = drag.clip;
          const end = c.start + c.duration;
          let start = Math.min(end - 0.05, snap(tOf(x), free));
          start = Math.max(start, c.start - c.offset, 0); // can't trim before the start of the file
          st.updateAudioClip(c.id, { start, duration: end - start, offset: c.offset + (start - c.start) });
          break;
        }
        case 'afade-in': {
          // the fade ends where the pointer is (snapped in song time); it can't run into the fade-out
          const c = drag.clip;
          const fadeIn = Math.min(Math.max(0, snap(tOf(x), free) - c.start), c.duration - c.fadeOut);
          st.updateAudioClip(c.id, { fadeIn });
          break;
        }
        case 'afade-out': {
          const c = drag.clip;
          const end = c.start + c.duration;
          const fadeOut = Math.min(Math.max(0, end - snap(tOf(x), free)), c.duration - c.fadeIn);
          st.updateAudioClip(c.id, { fadeOut });
          break;
        }
        case 'aresize-r': {
          const c = drag.clip;
          const fileLen = audioBuffers.get(c.assetId)?.duration ?? Infinity;
          const end = Math.min(c.start + (fileLen - c.offset), Math.max(c.start + 0.05, snap(tOf(x), free)));
          st.updateAudioClip(c.id, { duration: end - c.start });
          break;
        }
      }
    };
    const up = () => {
      if (drag && drag.kind !== 'scrub' && drag.kind !== 'pan' && drag.kind !== 'box') endGesture();
      // a plain click on one clip of a selection (no drag) selects just that clip
      if (drag?.kind === 'move' && drag.collapse && !drag.moved) useEditor.getState().selectClip(drag.clip.id);
      const wasBox = drag?.kind === 'box';
      drag = null;
      if (wasBox) draw();
    };
    const dbl = (e: MouseEvent) => {
      relayout();
      const { x, y } = local(e);
      if (y < tracksTop || y >= audioTop(P()) - 4 || hit(x, y)) return;
      const st = useEditor.getState();
      const p = P();
      const sceneId = st.selectedSceneId ?? p.scenes[0]?.id;
      if (!sceneId) return;
      const start = Math.max(0, snapToBeat(tOf(x), p.bpm, p.beatOffset, 1));
      st.addClip(sceneId, start, (60 / p.bpm) * p.beatsPerBar * 4, trackAt(y));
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
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('keydown', keydown);

    // fit the whole production on first show
    const fit = () => {
      const w = cv.clientWidth;
      if (w > 0) V().setView({ start: 0, pxPerSec: Math.max(2, (w - 20) / Math.max(1, P().duration)) });
    };
    fit();

    hitData.listeners.add(draw);
    const offTime = onTime((t) => {
      const v = V();
      if (transport.isPlaying && v.follow && !drag) {
        const w = cv.clientWidth;
        const x = (t - v.start) * v.pxPerSec;
        if (x > w * 0.9 || x < 0) v.setView({ start: t - (w * 0.1) / v.pxPerSec });
      }
      draw();
    });
    const offStore = useEditor.subscribe((s, prev) => {
      // bring a newly selected/added clip into view
      if (s.selectedClipId && s.selectedClipId !== prev.selectedClipId) {
        const c = s.project.timeline.clips.find((x) => x.id === s.selectedClipId);
        const v = V();
        const w = cv.clientWidth;
        if (c && w > 0) {
          const x0 = (c.start - v.start) * v.pxPerSec;
          if (x0 < 0 || x0 > w - 40) v.setView({ start: Math.max(0, c.start - (w * 0.1) / v.pxPerSec) });
        }
      }
      draw();
    });
    const offView = useView.subscribe(draw);
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    return () => {
      hitData.listeners.delete(draw);
      offTime();
      offStore();
      offView();
      ro.disconnect();
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('dblclick', dbl);
      cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('keydown', keydown);
    };
  }, []);

  return (
    <div className="timeline-wrap">
      <HitsBar />
      <canvas className="timeline" ref={ref} tabIndex={0} />
      <div className="timeline-help">
        <RippleToggle />
        Drag clips to move or resize · Ctrl+click / Ctrl+drag to select several · double-click an empty lane to add a clip{' '}
        <ShortcutsButton title="Shift = no snap · Ctrl while trimming = ripple on/off · Ctrl+A all clips · Ctrl+wheel zoom · wheel / Alt+drag scroll. Click for every shortcut (? or F1)." />
      </div>
    </div>
  );
}
