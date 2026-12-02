// VJ mode workspace: Preview / Program monitors with Take + crossfader, the scene deck, the live audio
// bar, and the Inspector for tweaking the queued (or on-air) scene's sliders.
import { useEffect, useReducer, useRef, useState } from 'react';
import { TRANSITIONS, type TransitionType } from '../../engine/project';

const LABEL: Record<TransitionType, string> = { cut: 'Cut', crossfade: 'Crossfade', fadeblack: 'Fade through black', wipe: 'Wipe', flash: 'Flash', zoom: 'Zoom' };
import { Inspector, LiveEditContext, type LiveEdit } from '../panels/Inspector';
import { liveNodes, NODE_TYPES } from '../../engine/graph/graph';
import { canvas, engine, stats } from '../runtime';
import { useEditor } from '../store/store';
import { beatNow, nowSec } from './live';
import { LiveAudio } from './liveAudio';
import { liveAudio, meters, setProgramMonitor, TEMPO_RANGES, useVJ, type Quantize } from './vjStore';
import { LISTEN_LABELS, type Listen } from '../../engine/hits';
import { MUSIC_ACCEPT } from '../../engine/tracker';

const isTextEntry = (el: Element | null) =>
  !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['range', 'checkbox', 'button', 'color', 'radio'].includes((el as HTMLInputElement).type)) || (el as HTMLElement).isContentEditable || !!el.closest('.cm-editor'));

function useMeters() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    meters.listeners.add(force);
    return () => void meters.listeners.delete(force);
  }, []);
}

/** Beat lights for the bar, level meter, fps. */
function LiveMeters() {
  useMeters();
  const bpb = useVJ((s) => s.live.beatsPerBar);
  const b = meters.beat;
  const inBar = ((Math.floor(b) % bpb) + bpb) % bpb;
  const flash = 1 - (b - Math.floor(b));
  return (
    <span className="vj-meters">
      <span className="beats" title="Beat in the bar">
        {Array.from({ length: bpb }, (_, i) => (
          <i key={i} className={i === inBar ? (i === 0 ? 'on down' : 'on') : ''} style={i === inBar ? { opacity: 0.35 + 0.65 * flash } : undefined} />
        ))}
      </span>
      <span className="level" title="Input level">
        <i style={{ width: `${Math.min(100, meters.level * 300).toFixed(0)}%` }} />
      </span>
      <span className="bands" title="Bass · low-mid · high-mid · treble">
        {meters.audio.fft.map((v, i) => (
          <i key={i} style={{ height: `${(v * 100).toFixed(0)}%` }} />
        ))}
      </span>
      <span className="muted small">{stats.fps.toFixed(0)} fps</span>
    </span>
  );
}

function TakeButton() {
  useMeters();
  const pending = useVJ((s) => s.pendingTakeAt);
  const quantize = useVJ((s) => s.quantize);
  const left = pending !== null ? Math.max(0, pending - nowSec()) : 0;
  return (
    <button className={`vj-take ${pending !== null ? 'armed' : ''}`} title="Put the preview on air (Space). Waits for the next beat / bar when quantised; Esc cancels." onClick={() => (pending !== null ? useVJ.getState().cancelTake() : useVJ.getState().take())}>
      {pending !== null ? `TAKE in ${left.toFixed(1)}s` : 'TAKE'}
      <small>{quantize === 'off' ? 'now' : `on next ${quantize}`}</small>
    </button>
  );
}

const SCOPE_SECONDS = 4;

/**
 * Beat scope: the last 4 s of hit strength (amber = above the threshold, i.e. counts as a hit) against the
 * beat clock (white lines, amber = downbeat). In sync when the lines sit on the amber bars; a line between
 * every pair of bars means double time (press ÷2).
 */
function BeatScope() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const dpr = Math.min(2, window.devicePixelRatio);
      const W = c.clientWidth, H = c.clientHeight;
      if (c.width !== Math.round(W * dpr)) (c.width = Math.round(W * dpr)), (c.height = Math.round(H * dpr));
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#0c0d11';
      g.fillRect(0, 0, W, H);
      const now = nowSec();
      const xOf = (t: number) => W - ((now - t) / SCOPE_SECONDS) * W;
      const { live, threshold } = useVJ.getState();
      // beat lines
      const b0 = Math.ceil(beatNow(live, now - SCOPE_SECONDS));
      const b1 = Math.floor(beatNow(live, now));
      for (let b = b0; b <= b1; b++) {
        const t = live.anchor + live.offsetMs / 1000 + (b * 60) / live.bpm;
        const x = Math.round(xOf(t)) + 0.5;
        const down = ((b % live.beatsPerBar) + live.beatsPerBar) % live.beatsPerBar === 0;
        g.strokeStyle = down ? 'rgba(242,177,61,0.9)' : 'rgba(255,255,255,0.45)';
        g.lineWidth = down ? 2 : 1;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, H);
        g.stroke();
      }
      // hit strength
      const h = liveAudio.history;
      const n = h.t.length;
      for (let k = 0; k < n; k++) {
        const i = (h.head - k + n) % n;
        const t = h.t[i];
        if (!t || now - t > SCOPE_SECONDS) break;
        const v = h.v[i];
        g.fillStyle = v >= threshold ? '#f2b13d' : '#4a4e60';
        const x = xOf(t);
        g.fillRect(x - 1.5, H - v * (H - 2), 3, v * (H - 2));
      }
      // threshold
      const ty = Math.round(H - threshold * (H - 2)) + 0.5;
      g.strokeStyle = 'rgba(255,90,120,0.9)';
      g.setLineDash([4, 3]);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, ty);
      g.lineTo(W, ty);
      g.stroke();
      g.setLineDash([]);
    };
    meters.listeners.add(draw);
    return () => void meters.listeners.delete(draw);
  }, []);
  return <canvas className="vj-scope" ref={ref} title="Beat scope (last 4 s): amber bars = hits above the threshold (dashed line); white lines = the beat clock, amber line = downbeat. In sync when lines sit on the hits; a line between every pair of hits = double time (÷2)." />;
}

/** Tuning the beat: what counts as a hit, how strong, tempo range / octave, phase. */
function BeatTuning() {
  const listen = useVJ((s) => s.listen);
  const threshold = useVJ((s) => s.threshold);
  const range = useVJ((s) => s.tempoRange);
  const st = useVJ.getState();
  return (
    <div className="vj-beat">
      <BeatScope />
      <label title="Which part of the sound counts as a hit">
        <span className="lbl">Listen</span>
        <select value={listen} onChange={(e) => st.setListen(e.target.value as Listen)}>
          {(Object.keys(LISTEN_LABELS) as Listen[]).map((k) => (
            <option key={k} value={k}>
              {LISTEN_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <label title="Only hits stronger than this count (dashed line). Raise it if hats or bass notes fire; lower it if kicks are missed.">
        <span className="lbl">Threshold</span>
        <input type="range" min={0.05} max={0.95} step={0.01} value={threshold} onChange={(e) => st.setThreshold(Number(e.target.value))} />
        <span className="num">{threshold.toFixed(2)}</span>
      </label>
      <label title="Tempos the detector may choose (stops it locking onto double or half time)">
        <span className="lbl">Range</span>
        <select value={range} onChange={(e) => st.setTempoRange(e.target.value)}>
          {Object.entries(TEMPO_RANGES).map(([k, r]) => (
            <option key={k} value={k}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <span className="grp">
        <button title="Half the tempo: things fire on every other beat (fixes double time)" onClick={() => st.scaleTempo(0.5)}>
          ÷2
        </button>
        <button title="Double the tempo" onClick={() => st.scaleTempo(2)}>
          ×2
        </button>
        <button title="Beats 10 ms earlier" onClick={() => st.nudgePhase(-10)}>
          ‹
        </button>
        <button title="Beats 10 ms later" onClick={() => st.nudgePhase(10)}>
          ›
        </button>
      </span>
    </div>
  );
}

function AudioBar() {
  const kind = useVJ((s) => s.audioKind);
  const label = useVJ((s) => s.audioLabel);
  const error = useVJ((s) => s.audioError);
  const bpm = useVJ((s) => s.live.bpm);
  const offset = useVJ((s) => s.live.offsetMs);
  const auto = useVJ((s) => s.autoBpm);
  const conf = useVJ((s) => s.confidence);
  const clockSync = useVJ((s) => s.clockSync);
  const clockLive = useVJ((s) => s.clockLive);
  const outputOpen = useVJ((s) => s.outputOpen);
  const hasMusic = useEditor((s) => s.project.audioClips.length > 0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const st = useVJ.getState();
  const refresh = () => void LiveAudio.devices().then(setDevices);
  useEffect(refresh, [kind]);
  const pick = (v: string) => {
    if (v === 'none') st.stopAudio();
    else if (v === 'file') file.current?.click();
    else if (v === 'project') st.startProjectMusic();
    else if (v.startsWith('in:')) void st.startInput(v.slice(3) || undefined);
  };
  return (
    <div className="vj-audio">
      <label className="grp" title="Where the music comes in: an audio interface / line-in from the mixer, a loopback device, a mic, or a file for rehearsing">
        <span className="lbl">Audio</span>
        <select value={kind === 'input' ? 'in:cur' : kind} onChange={(e) => pick(e.target.value)}>
          <option value="none">— no audio —</option>
          {kind === 'input' && <option value="in:cur">{label}</option>}
          <option value="in:">Default input (line-in / mic)</option>
          {devices
            .filter((d) => d.deviceId && d.deviceId !== 'default')
            .map((d, i) => (
              <option key={d.deviceId} value={`in:${d.deviceId}`}>
                {d.label || `Input ${i + 1}`}
              </option>
            ))}
          <option value="file">Audio file… (rehearse)</option>
          {hasMusic && <option value="project">Project music (looped)</option>}
        </select>
        <input ref={file} type="file" accept={MUSIC_ACCEPT} hidden onChange={(e) => e.target.files?.[0] && void st.startFile(e.target.files[0])} />
      </label>
      {kind === 'file' || kind === 'project' ? <span className="muted small">{label}</span> : null}
      {error && <span className="err small">{error}</span>}
      <LiveMeters />
      <span className="grp" title="Tempo. Auto follows the detected beat; tapping switches Auto off.">
        <span className="lbl">BPM</span>
        <input type="number" step={0.1} value={bpm.toFixed(1)} onChange={(e) => st.setBpm(Number(e.target.value))} />
        <label className={`auto ${auto ? 'on' : ''}`}>
          <input type="checkbox" checked={auto} onChange={(e) => st.setAutoBpm(e.target.checked)} /> auto
          {auto && kind !== 'none' && <span className={`lock ${conf > 0.45 ? 'good' : conf > 0.25 ? 'ok' : ''}`} title={`Beat confidence ${(conf * 100).toFixed(0)}%`} />}
        </label>
        <label
          className={`auto ${clockSync ? 'on' : ''}`}
          title="Follow MIDI clock from a DAW, drum machine or DJ mixer: its tempo and beat. Its Start (or song position) sets the first beat of the bar"
        >
          <input type="checkbox" checked={clockSync} onChange={(e) => st.setClockSync(e.target.checked)} /> MIDI clock
          {clockSync && <span className={`lock ${clockLive ? 'good' : ''}`} title={clockLive ? 'Receiving MIDI clock' : 'No MIDI clock coming in'} />}
        </label>
        <button title="Tap on the beat (T)" onClick={st.tap}>
          Tap
        </button>
        <button title="Now is the first beat of a bar (R)" onClick={st.resync}>
          Resync ⤒
        </button>
      </span>
      <label className="grp" title="Shift the beat clock to match what the crowd hears (projector / sound system latency)">
        <span className="lbl">Offset</span>
        <input type="number" step={5} value={offset} onChange={(e) => st.setOffset(Number(e.target.value) || 0)} /> ms
      </label>
      <span className="spacer" />
      {outputOpen ? (
        <button className="on" title="Close the output window" onClick={st.closeOutput}>
          ▣ Output open · close
        </button>
      ) : (
        <button className="primary" title="Open the fullscreen output for the projector (on a second screen when the browser allows it)" onClick={() => void st.openOutput()}>
          ▣ Open output
        </button>
      )}
    </div>
  );
}

function SceneDeck() {
  const scenes = useEditor((s) => s.project.scenes);
  const program = useVJ((s) => s.live.program?.sceneId);
  const preview = useVJ((s) => s.live.preview?.sceneId);
  const overrides = useVJ((s) => s.live.overrides);
  const st = useVJ.getState();
  return (
    <div className="vj-deck">
      {scenes.map((s, i) => {
        const is3D = s.graph.nodes.some((n) => n.type === 'render3d');
        const key = i < 9 ? String(i + 1) : i === 9 ? '0' : '';
        return (
          <button
            key={s.id}
            className={`vj-card ${s.id === program ? 'program' : ''} ${s.id === preview ? 'preview' : ''}`}
            title={`Click: queue in Preview${key ? ` (${key})` : ''} · double-click: take · Shift+click: cut to it now${key ? ` (Shift+${key})` : ''}`}
            onClick={(e) => (e.shiftKey ? st.cutTo(s.id) : st.setPreview(s.id))}
            onDoubleClick={() => {
              st.setPreview(s.id);
              st.take();
            }}
          >
            <span className="key">{key}</span>
            <span className="kind">{is3D ? '◆' : '◐'}</span>
            <span className="name">
              {s.name}
              {s.graph.nodes.some((n) => overrides[n.id]) && <span className="tweaked" title="Has live tweaks"> ●</span>}
            </span>
            {s.id === program && <span className="badge pgm">ON AIR</span>}
            {s.id === preview && s.id !== program && <span className="badge pvw">PREVIEW</span>}
          </button>
        );
      })}
    </div>
  );
}

const LIVE_EDIT: LiveEdit = {
  get: (nodeId, name) => useVJ.getState().live.overrides[nodeId]?.[name],
  set: (nodeId, name, value) => useVJ.getState().setOverride(nodeId, name, value),
  reset: (nodeId, names) => useVJ.getState().clearOverrides(nodeId, names),
};

/** Live tweaks are temporary: revert them, or save them into the scenes. */
function TweakBar() {
  const overrides = useVJ((s) => s.live.overrides);
  const n = Object.values(overrides).reduce((a, o) => a + Object.keys(o).length, 0);
  return (
    <div className={`vj-tweaks ${n ? 'on' : ''}`}>
      {n ? (
        <>
          <span>
            ● {n} live tweak{n > 1 ? 's' : ''} <span className="muted">(not in the scene)</span>
          </span>
          <button title="Drop all live tweaks: back to the scenes as saved" onClick={() => useVJ.getState().clearOverrides()}>
            Revert
          </button>
          <button title="Write the live tweaks into the scenes (one undo step in Create mode)" onClick={() => useVJ.getState().saveOverrides()}>
            Save to scene
          </button>
        </>
      ) : (
        <span className="muted small">Tweaks here are live only; the scenes in Create mode stay as they are.</span>
      )}
    </div>
  );
}

/** The nodes that make the selected scene's picture (what's actually rendered), to pick which one to tweak. */
function NodePicker() {
  const project = useEditor((s) => s.project);
  const sceneId = useEditor((s) => s.selectedSceneId);
  const nodeId = useEditor((s) => s.selectedNodeId);
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) return null;
  const nodes = liveNodes(scene.graph);
  return (
    <div className="vj-nodes">
      <span className="muted small">{scene.name}:</span>
      {nodes.map((n) => (
        <button key={n.id} className={n.id === nodeId ? 'on' : ''} title={NODE_TYPES[n.type]?.label ?? n.type} onClick={() => useEditor.getState().selectNode(n.id)}>
          {n.name ?? NODE_TYPES[n.type]?.label ?? n.type}
        </button>
      ))}
    </div>
  );
}

export function VJWorkspace() {
  const host = useRef<HTMLDivElement>(null);
  const pgm = useRef<HTMLCanvasElement>(null);
  const live = useVJ((s) => s.live);
  const quantize = useVJ((s) => s.quantize);
  const transition = useVJ((s) => s.transition);
  const beats = useVJ((s) => s.transitionBeats);
  const scenes = useEditor((s) => s.project.scenes);
  const st = useVJ.getState();
  const nameOf = (id?: string) => scenes.find((s) => s.id === id)?.name ?? '—';

  // the shared engine canvas becomes the Preview monitor; the Program monitor is a 2D copy
  useEffect(() => {
    const el = host.current!;
    el.prepend(canvas);
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) engine.setSize(r.width, r.height, Math.min(window.devicePixelRatio, 2));
    });
    ro.observe(el);
    setProgramMonitor(pgm.current);
    return () => {
      ro.disconnect();
      setProgramMonitor(null);
    };
  }, []);

  // keys: 1-9/0 queue, Shift+number cut, Space/Enter take, Esc cancel, B blackout, T tap, R resync
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTextEntry(document.activeElement) || isTextEntry(e.target as Element)) return;
      const s = useVJ.getState();
      const list = useEditor.getState().project.scenes;
      const handled = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const digit = /^Digit([0-9])$/.exec(e.code);
      if (digit) {
        const i = digit[1] === '0' ? 9 : Number(digit[1]) - 1;
        const sc = list[i];
        if (!sc) return;
        handled();
        if (e.shiftKey) s.cutTo(sc.id);
        else s.setPreview(sc.id);
      } else if (e.code === 'Space' || e.code === 'Enter') {
        if ((e.target as HTMLElement).tagName === 'SELECT') return;
        handled();
        if (s.pendingTakeAt !== null) s.cancelTake();
        else s.take();
      } else if (e.code === 'Escape') (handled(), s.cancelTake());
      else if (e.code === 'KeyB') (handled(), s.toggleBlackout());
      else if (e.code === 'KeyT') (handled(), s.tap());
      else if (e.code === 'KeyR') (handled(), s.resync());
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, []);

  return (
    <div className="vj-ws">
      <div className="vj-main">
        <div className="vj-monitors">
          <figure className="vj-mon preview">
            <figcaption>
              <b>PREVIEW</b> {nameOf(live.preview?.sceneId)}
            </figcaption>
            <div className="screen" ref={host} />
          </figure>
          <div className="vj-switch">
            <TakeButton />
            <label title="Transition used by Take">
              <select value={transition} onChange={(e) => st.setTransition(e.target.value as TransitionType)}>
                {TRANSITIONS.map((t) => (
                  <option key={t} value={t}>
                    {LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            {transition !== 'cut' && (
              <label className="beats" title="Transition length in beats">
                <input type="number" min={0.25} step={1} value={beats} onChange={(e) => st.setTransition(transition, Math.max(0.25, Number(e.target.value) || 1))} /> beats
              </label>
            )}
            <label title="Take waits for the next beat or bar">
              <select value={quantize} onChange={(e) => st.setQuantize(e.target.value as Quantize)}>
                <option value="bar">on next bar</option>
                <option value="beat">on next beat</option>
                <option value="off">immediately</option>
              </select>
            </label>
            <div className="fader" title="Crossfader: drag towards Preview; let go past halfway to keep it on air">
              <span>PGM</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.001}
                value={live.fader}
                onChange={(e) => st.setFader(Number(e.target.value))}
                onPointerUp={st.releaseFader}
                onKeyUp={st.releaseFader}
              />
              <span>PVW</span>
            </div>
            <select className="small" value={live.faderType} title="Crossfader blend" onChange={(e) => st.setFaderType(e.target.value as TransitionType)}>
              {TRANSITIONS.filter((t) => t !== 'cut').map((t) => (
                <option key={t} value={t}>
                  fader: {LABEL[t]}
                </option>
              ))}
            </select>
            <button className={`vj-black ${live.blackout ? 'on' : ''}`} title="Fade the output to black and back (B)" onClick={st.toggleBlackout}>
              ■ Blackout
            </button>
          </div>
          <figure className="vj-mon program">
            <figcaption>
              <b>PROGRAM</b> {nameOf(live.program?.sceneId)}
              {live.transition && <span className="muted"> ← {nameOf(live.from?.sceneId)}</span>}
            </figcaption>
            <div className="screen">
              <canvas ref={pgm} />
            </div>
          </figure>
        </div>
        <div className="vj-deck-head">
          <span>Scenes</span>
          <span className="muted small">1–9 queue · Space take · Shift+number cut · B blackout · T tap · R resync · beat {beatNow(live, nowSec()).toFixed(0)}</span>
        </div>
        <SceneDeck />
      </div>
      <aside className="vj-side">
        <div className="vj-side-head">Live sliders</div>
        <NodePicker />
        <TweakBar />
        <LiveEditContext.Provider value={LIVE_EDIT}>
          <Inspector hideClips />
        </LiveEditContext.Provider>
      </aside>
      <div className="vj-bottom">
        <BeatTuning />
        <AudioBar />
      </div>
    </div>
  );
}
