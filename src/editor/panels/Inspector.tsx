import { POINT_LISTS, pointCount } from '../../engine/graph/points';
import { canConvert, CONVERTIBLE } from '../../engine/shape2d/convert';
import { createContext, Fragment, useContext, useEffect, useRef, useState } from 'react';
import { BUILTIN_FONTS, DEFAULT_FONT } from '../../engine/render/text';
import { TrackerFilter } from './TrackerFilter';
import type { AudioClip } from '../../engine/audioMix';
import { MOD_SOURCES, modSignal, type Modulator, type ModSource } from '../../engine/modulation';
import { channelBindings, type ChannelBinding, type TextureFilter, type TextureWrap } from '../../engine/channels';
import { DEFORMABLE, inputEdges, nodeById, NODE_TYPES, paramSpecs } from '../../engine/graph/graph';
import { isSignalType, signalChannels } from '../../engine/signals';
import type { ParamSpec } from '../../engine/paramSpec';
import { resolveParams } from '../../engine/params';
import { CLIP_BLEND_LABELS, CLIP_BLEND_MODES, type ClipBlendMode, MASTER_SCOPE, paramPath, TRANSITION_LABELS, TRANSITIONS, type Clip, type GraphNode, type Project, type TransitionType } from '../../engine/project';
import { beginGesture, endGesture, findNode, useEditor } from '../store/store';
import { useTime } from '../hooks';
import { useView, type TimeMark } from '../store/view';
import { keyTimeNow, scopeTimeOffset } from '../keyTime';
import { assetLoader, engine } from '../runtime';
import { curveGroups, ToneCurveWidget } from './ToneCurveWidget';
import { SignalPanel } from './SignalPanel';
import { ParameterTransfer, paramLabel } from './ParameterTransfer';
import { parseColour } from '../ui/colour';

type KeyState = 'none' | 'automated' | 'keyed';

/**
 * Live edit layer (VJ mode): when provided, sliders read and write temporary overrides instead of the
 * project, and keyframe / modulator / data editing is hidden, so live tweaks never change the scene.
 */
export interface LiveEdit {
  get(nodeId: string, name: string): number[] | undefined;
  set(nodeId: string, name: string, value: number[]): void;
  reset(nodeId: string, names?: string[]): void;
}
export const LiveEditContext = createContext<LiveEdit | null>(null);

function keyState(project: Project, scope: string, nodeId: string, spec: ParamSpec, t: number): KeyState {
  let state: KeyState = 'none';
  for (let c = 0; c < spec.size; c++) {
    const curve = project.automation[paramPath(scope, nodeId, spec.name, c)];
    if (!curve) continue;
    if (curve.keys.some((k) => Math.abs(k.t - t) < 1e-3)) return 'keyed';
    state = 'automated';
  }
  return state;
}

const toHex = (v: number[]) =>
  '#' + v.slice(0, 3).map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** Slider position 0..1 <-> value, optionally logarithmic. */
function toSlider(spec: ParamSpec, v: number, min: number, max: number) {
  if (spec.log && min > 0) return Math.log(v / min) / Math.log(max / min);
  return (v - min) / (max - min || 1);
}
function fromSlider(spec: ParamSpec, x: number, min: number, max: number) {
  const v = spec.log && min > 0 ? min * Math.pow(max / min, x) : min + x * (max - min);
  return spec.type === 'int' || spec.step === 1 ? Math.round(v) : v;
}

const AXIS = ['X', 'Y', 'Z', 'W'];

function fmt(v: number, spec: ParamSpec) {
  if (spec.type === 'int') return String(Math.round(v));
  return Math.abs(v) >= 1000 ? v.toFixed(0) : Number(v.toFixed(3)).toString();
}

/** The scene times a clip of this scene plays (the selected clip if it is one, else its first), or null. */
function clipSpan(project: Project, scope: string, selectedClipId: string | null): [number, number] | null {
  const clips = project.timeline.clips.filter((c) => c.sceneId === scope);
  const clip = clips.find((c) => c.id === selectedClipId) ?? clips[0];
  if (!clip || clip.duration <= 0) return null;
  const from = clip.offset ?? 0;
  return [from, from + clip.duration];
}

/**
 * A seconds control shows on the Timeline where its time falls while it is hovered, focused or dragged
 * (the props go on the control's element; none for other controls).
 */
function useTimeMark(scope: string, node: GraphNode, spec: ParamSpec, at: number) {
  const timed = spec.unit === 's' && spec.size === 1 && !spec.toggle && !spec.options;
  const [marking, setMarking] = useState(false);
  const hovering = useRef(false);
  const dragging = useRef(false);
  const from = spec.timeFrom ? node.params[spec.timeFrom]?.[0] ?? 0 : undefined;
  const label = paramLabel(spec);
  useEffect(() => {
    if (!marking) return;
    const mark: TimeMark = { scope, label, at, from };
    useView.getState().setTimeMark(mark);
    return () => {
      if (useView.getState().timeMark === mark) useView.getState().setTimeMark(null);
    };
  }, [marking, scope, label, at, from]);
  if (!timed) return {};
  const stop = () => {
    if (!hovering.current && !dragging.current) setMarking(false);
  };
  return {
    onPointerEnter: () => {
      hovering.current = true;
      setMarking(true);
    },
    onPointerLeave: () => {
      hovering.current = false;
      stop();
    },
    onPointerDownCapture: () => {
      dragging.current = true;
      window.addEventListener('pointerup', () => ((dragging.current = false), stop()), { once: true });
    },
    onFocus: () => setMarking(true),
    onBlur: stop,
  };
}

export function ParamControl({ scope, node, spec, value: resolved }: { scope: string; node: GraphNode; spec: ParamSpec; value: number[] }) {
  const liveEdit = useContext(LiveEditContext);
  const override = liveEdit?.get(node.id, spec.name);
  const value = override ?? resolved;
  const t = useTime(10);
  const project = useEditor((s) => s.project);
  const { setParam, toggleKey, selectCurve, setModulator, resetParams } = useEditor.getState();
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const ks = keyState(project, scope, node.id, spec, t - scopeTimeOffset(project, scope, t, selectedClipId));
  const modPaths = Array.from({ length: spec.size }, (_, c) => paramPath(scope, node.id, spec.name, c));
  const mod = project.modulators?.[modPaths[0]];
  const [modOpen, setModOpen] = useState(false);
  const stored = node.params[spec.name] ?? spec.default;
  const changed = liveEdit ? !!override : ks !== 'none' || !!mod || stored.some((v, i) => Math.abs(v - (spec.default[i] ?? 0)) > 1e-6);
  const commit = (next: number[]) => (liveEdit ? liveEdit.set(node.id, spec.name, next) : setParam(node.id, spec.name, next, keyTimeNow(scope)));
  const span = spec.sceneTime ? clipSpan(project, scope, selectedClipId) : null;
  // a moment in the scene: the slider spans its clip (the number box still takes any time)
  const min = span ? span[0] : spec.min ?? 0;
  const max = span ? span[1] : spec.max ?? (spec.type === 'float' || spec.type === 'int' ? 10 : 1);
  const set = (c: number, v: number) => {
    const next = value.slice();
    next[c] = v;
    commit(next);
  };
  const gesture = { onPointerDown: beginGesture, onPointerUp: endGesture, onPointerCancel: endGesture };
  const marks = useTimeMark(scope, node, spec, value[0]);
  let control: React.ReactNode;
  if (spec.color) {
    const hex = toHex(value);
    const hdr = value.slice(0, 3).some((v) => v > 1);
    control = (
      <span className="colour-control">
        <input type="color" aria-label={`${paramLabel(spec)} colour`} value={hex} onChange={(e) => commit([...fromHex(e.target.value), ...value.slice(3)])} />
        <input
          key={hex}
          className="hex"
          aria-label={`${paramLabel(spec)} hex`}
          defaultValue={hdr ? value.slice(0, 3).map((v) => Number(v.toFixed(2))).join(', ') : hex}
          title={hdr ? 'Brighter than white (glows with Bloom): type r, g, b values or a #hex colour' : 'Hex colour, or r, g, b values (above 1 glows with Bloom)'}
          spellCheck={false}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          onBlur={(e) => {
            const next = parseColour(e.target.value);
            if (next && next.some((v, i) => Math.abs(v - value[i]) > 1e-4)) commit([...next, ...value.slice(3)]);
          }}
        />
      </span>
    );
  } else if (spec.toggle) {
    control = <input type="checkbox" checked={value[0] >= 0.5} onChange={(e) => set(0, e.target.checked ? 1 : 0)} />;
  } else if (spec.options) {
    control = (
      <select value={Math.round(value[0])} onChange={(e) => set(0, Number(e.target.value))}>
        {spec.options.map((o, i) => (
          <option key={i} value={i}>
            {o}
          </option>
        ))}
      </select>
    );
  } else if (spec.size === 1) {
    control = (
      <div className="comp" {...marks}>
        <input type="range" min={0} max={1} step={0.001} value={toSlider(spec, value[0], min, max)} onChange={(e) => set(0, fromSlider(spec, Number(e.target.value), min, max))} {...gesture} />
        <input type="number" step={spec.step ?? (max - min) / 100} value={fmt(value[0], spec)} onChange={(e) => set(0, Number(e.target.value))} />
      </div>
    );
  } else {
    // vectors: one row of X / Y / Z (/ W) fields; drag an axis letter to scrub (Shift = fine, Ctrl = coarse)
    const step = spec.step ?? (max - min) / 1000;
    control = (
      <div className="vec">
        {value.map((v, c) => (
          <label className={`axis axis-${c}`} key={c}>
            <span
              className="axis-name"
              title="Drag to scrub (Shift fine, Ctrl coarse) · double-click resets this axis"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const el = e.currentTarget;
                el.setPointerCapture(e.pointerId);
                beginGesture();
                const x0 = e.clientX;
                const v0 = v;
                const move = (ev: PointerEvent) => {
                  const k = ev.shiftKey ? 0.1 : ev.ctrlKey ? 10 : 1;
                  const nv = v0 + (ev.clientX - x0) * step * k;
                  set(c, spec.type === 'int' || spec.step === 1 ? Math.round(nv) : Number(nv.toFixed(4)));
                };
                const up = () => {
                  el.removeEventListener('pointermove', move);
                  el.removeEventListener('pointerup', up);
                  el.removeEventListener('pointercancel', up);
                  endGesture();
                };
                el.addEventListener('pointermove', move);
                el.addEventListener('pointerup', up);
                el.addEventListener('pointercancel', up);
              }}
              onDoubleClick={() => set(c, spec.default[c] ?? 0)}
            >
              {AXIS[c]}
            </span>
            <input type="number" step={step * 10} value={fmt(v, spec)} onChange={(e) => set(c, Number(e.target.value))} />
          </label>
        ))}
      </div>
    );
  }
  return (
    <>
      <div className={`param ${spec.size > 1 && !spec.color ? 'param-vec' : ''} ${override ? 'live-tweaked' : ''}`} data-param={spec.name}>
        {liveEdit ? (
          <span className="live-dot" title={override ? 'Live tweak (not saved to the scene)' : 'Scene value'}>
            {override ? '●' : '·'}
          </span>
        ) : (
        <button
          className={`key key-${ks}`}
          title={ks === 'keyed' ? 'Remove key at playhead' : 'Add key at playhead'}
          onClick={() => toggleKey(scope, node.id, spec.name, keyTimeNow(scope), value)}
        >
          {ks === 'keyed' ? '◆' : ks === 'automated' ? '◈' : '◇'}
        </button>
        )}
        <label
          onClick={() => ks !== 'none' && selectCurve(paramPath(scope, node.id, spec.name, 0))}
          className={ks !== 'none' ? 'animated' : ''}
          {...(ks !== 'none'
            ? {
                role: 'button',
                tabIndex: 0,
                'aria-label': `${paramLabel(spec)}: show its curve`,
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    selectCurve(paramPath(scope, node.id, spec.name, 0));
                  }
                },
              }
            : {})}
        >
          <span className="pname">{paramLabel(spec)}</span>
          {spec.unit && <span className="unit">{spec.unit}</span>}
          {spec.tooltip && (
            <span className="pinfo" tabIndex={0} role="note" aria-label={spec.tooltip} data-tip={spec.tooltip} onClick={(e) => e.stopPropagation()}>
              i
            </span>
          )}
          <button
            className={`resetbtn ${changed ? 'on' : ''}`}
            disabled={!changed}
            title={liveEdit ? 'Back to the scene value' : `Reset to default (${spec.default.map((v) => Number(v.toFixed(3))).join(', ')})${ks !== 'none' || mod ? ', removing its keys and modulation' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setModOpen(false);
              if (liveEdit) liveEdit.reset(node.id, [spec.name]);
              else resetParams(node.id, [spec.name]);
            }}
          >
            ↺
          </button>
          {!liveEdit && (
          <button
            className={`modbtn ${mod ? 'on' : ''}`}
            title={mod ? `Driven by ${mod.source}. Click to edit` : 'Drive this from the music / beat'}
            onClick={(e) => {
              e.stopPropagation();
              setModOpen(!modOpen);
            }}
          >
            ∿
          </button>
          )}
        </label>
        <div className="param-inputs">{control}</div>
      </div>
      {!liveEdit && (modOpen || mod) && (
        <ModEditor
          signals={project.scenes.find((sc) => sc.id === scope)?.graph.nodes.filter((n) => isSignalType(n.type) && n.id !== node.id) ?? []}
          mod={mod}
          open={modOpen}
          range={max - min}
          onChange={(m) => setModulator(modPaths, m)}
          onToggle={() => setModOpen(!modOpen)}
        />
      )}
    </>
  );
}

/** Inline editor for a param's music/beat modulator. */
/** "Envelope", or its name when it has one */
const signalName = (n: GraphNode) => n.name || NODE_TYPES[n.type]?.label || n.type;

function ModEditor({ mod, open, range, onChange, onToggle, signals }: { mod: Modulator | undefined; open: boolean; range: number; onChange: (m: Modulator | null) => void; onToggle: () => void; signals: GraphNode[] }) {
  const t = useTime(20);
  const f = engine.lastFrame;
  const project = useEditor((s) => s.project);
  void t;
  const sigNode = mod?.source === 'signal' ? signals.find((n) => n.id === mod.node) : undefined;
  const level = Math.min(1, Math.max(0, mod ? modSignal(mod, { fft: f.fft, beat: f.beat, beatsPerBar: project.beatsPerBar, hitAge: f.hitAge, trackerAge: f.trackerAge, signal: (id, lane) => { const v = engine.lastSignals.get(id) ?? [0]; return v[Math.min(lane, v.length - 1)] ?? 0; } }) : 0));
  if (!open && mod) {
    return (
      <div className="mod-summary" onClick={onToggle} title="Edit modulator">
        ∿ {sigNode ? `${signalName(sigNode)}${signalChannels(sigNode.type) > 1 ? ` lane ${(mod.lane ?? 0) + 1}` : ''}` : mod.source === 'signal' ? 'Signal (missing node)' : MOD_SOURCES.find((s) => s.value === mod.source)?.label} × {Number(mod.amount.toFixed(3))}
        <span className="meter">
          <i style={{ width: `${(level * 100).toFixed(0)}%` }} />
        </span>
      </div>
    );
  }
  const m: Modulator = mod ?? { source: 'beat', amount: range * 0.25, sharpness: 4, rate: 4 };
  const set = (patch: Partial<Modulator>) => onChange({ ...m, ...patch });
  return (
    <div className="mod-editor">
      <select value={mod ? m.source : ''} onChange={(e) => (e.target.value ? set({ source: e.target.value as ModSource }) : onChange(null))}>
        <option value="">— no modulation —</option>
        {MOD_SOURCES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      {mod && (
        <>
          <label>
            amount
            <input type="range" min={-range} max={range} step={range / 500} value={m.amount} onChange={(e) => set({ amount: Number(e.target.value) })} onPointerDown={beginGesture} onPointerUp={endGesture} />
            <input type="number" step={range / 100} value={Number(m.amount.toFixed(3))} onChange={(e) => set({ amount: Number(e.target.value) })} />
          </label>
          {m.source === 'signal' && (
            <label title="Which signal node of this scene drives the value (add them in the Graph: Add node → Signals)">
              node
              <select value={m.node ?? ''} onChange={(e) => set({ node: e.target.value || undefined, lane: 0 })}>
                <option value="">{signals.length ? '— pick a signal node —' : '— no signal nodes in this scene —'}</option>
                {signals.map((n) => (
                  <option key={n.id} value={n.id}>
                    {signalName(n)}
                  </option>
                ))}
              </select>
              {sigNode && signalChannels(sigNode.type) > 1 && (
                <select value={m.lane ?? 0} onChange={(e) => set({ lane: Number(e.target.value) })}>
                  {Array.from({ length: signalChannels(sigNode.type) }, (_, i) => (
                    <option key={i} value={i}>
                      lane {i + 1}
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}
          {m.source === 'note' && <TrackerFilter channel={m.channel ?? 0} instrument={m.instrument ?? 0} onChange={set} />}
          {(m.source === 'beat' || m.source === 'bar' || m.source === 'hit' || m.source === 'note' || m.source === 'pattern') && (
            <label title="Decay exponent: higher = shorter, punchier pulse">
              sharpness
              <input type="range" min={0.5} max={16} step={0.1} value={m.sharpness ?? 4} onChange={(e) => set({ sharpness: Number(e.target.value) })} />
            </label>
          )}
          {(m.source === 'lfo' || m.source === 'saw') && (
            <label title="Period in beats">
              every
              <input type="number" min={0.125} step={0.25} value={m.rate ?? (m.source === 'lfo' ? 4 : 1)} onChange={(e) => set({ rate: Math.max(0.0625, Number(e.target.value)) })} /> beats
            </label>
          )}
          <span className="meter" title="Current source level">
            <i style={{ width: `${(level * 100).toFixed(0)}%` }} />
          </span>
        </>
      )}
      <button className="x" onClick={onToggle} title="Collapse">
        ▴
      </button>
    </div>
  );
}

const CHANNEL_KINDS: { value: string; label: string }[] = [
  { value: 'none', label: '— none —' },
  { value: 'prev', label: 'Previous frame (feedback)' },
  { value: 'audio', label: 'Music (FFT + waveform)' },
];

/** iChannel0..3 sources for a shader node: wired graph input, or a binding. */
function ChannelsEditor({ project, scope, node }: { project: Project; scope: string; node: GraphNode }) {
  const { setNodeData } = useEditor.getState();
  const scene = project.scenes.find((s) => s.id === scope);
  const bindings = channelBindings(node);
  const images = project.assets.filter((a) => a.kind === 'image');
  const set = (i: number, b: ChannelBinding) => {
    const next = [...bindings];
    next[i] = b;
    setNodeData(node.id, { channels: next });
  };
  const valueOf = (b: ChannelBinding) => (b.kind === 'image' ? `image:${b.assetId}` : b.kind === 'scene' ? `scene:${b.sceneId}` : b.kind);
  const parse = (v: string, prev: ChannelBinding): ChannelBinding => {
    if (v.startsWith('image:')) return { kind: 'image', assetId: v.slice(6), filter: prev.kind === 'image' ? prev.filter : 'mipmap', wrap: prev.kind === 'image' ? prev.wrap : 'repeat' };
    if (v.startsWith('scene:')) return { kind: 'scene', sceneId: v.slice(6) };
    return { kind: v as 'none' | 'prev' | 'audio' };
  };
  return (
    <section>
      <h3>Channels</h3>
      {bindings.map((b, i) => {
        const wired = scene && inputEdges(scene.graph, node.id, `iChannel${i}`)[0];
        const from = wired && nodeById(scene!.graph, wired.from);
        return (
          <div className="channel" key={i}>
            <code>iChannel{i}</code>
            {from ? (
              <span className="muted small">← {from.name ?? NODE_TYPES[from.type]?.label} (wired)</span>
            ) : (
              <div className="channel-ctl">
                <select value={valueOf(b)} onChange={(e) => set(i, parse(e.target.value, b))}>
                  {CHANNEL_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                  {project.scenes
                    .filter((s) => s.id !== scope)
                    .map((s) => (
                      <option key={s.id} value={`scene:${s.id}`}>
                        Scene: {s.name}
                      </option>
                    ))}
                  {images.map((a) => (
                    <option key={a.id} value={`image:${a.id}`}>
                      Image: {a.name}
                    </option>
                  ))}
                </select>
                {b.kind === 'image' && (
                  <span>
                    <select value={b.filter ?? 'mipmap'} onChange={(e) => set(i, { ...b, filter: e.target.value as TextureFilter })}>
                      <option value="mipmap">mipmap</option>
                      <option value="linear">linear</option>
                      <option value="nearest">nearest</option>
                    </select>
                    <select value={b.wrap ?? 'repeat'} onChange={(e) => set(i, { ...b, wrap: e.target.value as TextureWrap })}>
                      <option value="repeat">repeat</option>
                      <option value="clamp">clamp</option>
                      <option value="mirror">mirror</option>
                    </select>
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
      {images.length === 0 && <p className="muted small">Import images in Assets to use them as textures.</p>}
    </section>
  );
}

function NodeData({ project, scope, node }: { project: Project; scope: string; node: GraphNode }) {
  const { setNodeData, renameNode } = useEditor.getState();
  const fonts = project.assets.filter((a) => a.kind === 'font');
  const models = project.assets.filter((a) => a.kind === 'model');
  const images = project.assets.filter((a) => a.kind === 'image');
  return (
    <>
      {scope !== MASTER_SCOPE && node.type !== 'output' && (
        <div className="form">
          <label>Name</label>
          <input value={node.name ?? ''} placeholder={NODE_TYPES[node.type]?.label} onChange={(e) => renameNode(node.id, e.target.value)} />
          {(node.type === 'text' || node.type === 'scroller' || node.type === 'text2d' || node.type === 'textShape') && (
            <>
              <label>Text</label>
              <textarea rows={node.type === 'text2d' || node.type === 'textShape' ? 3 : 2} value={String(node.data.text ?? '')} onChange={(e) => setNodeData(node.id, { text: e.target.value })} />
              <label>Font</label>
              <select value={String(node.data.fontAssetId ?? '')} onChange={(e) => setNodeData(node.id, { fontAssetId: e.target.value || undefined })}>
                {BUILTIN_FONTS.map((b) => (
                  <option key={b.key} value={b.key === DEFAULT_FONT ? '' : b.key}>
                    {b.label}
                  </option>
                ))}
                {fonts.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {node.type === 'sceneRef' && (
            <>
              <label>Scene</label>
              <select value={String(node.data.sceneId ?? '')} onChange={(e) => setNodeData(node.id, { sceneId: e.target.value })}>
                {project.scenes
                  .filter((s) => s.id !== scope)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </>
          )}
          {node.type === 'image' && (
            <>
              <label>Image</label>
              <select value={String(node.data.assetId ?? '')} onChange={(e) => setNodeData(node.id, { assetId: e.target.value })}>
                <option value="">— none —</option>
                {images.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              {images.length === 0 && <span className="muted small">Import a PNG, JPG, WebP, HDR or EXR in Assets.</span>}
            </>
          )}
          {node.type === 'render3d' && (
            <>
              <label>Environment</label>
              <select
                value={String(node.data.envAssetId ?? '')}
                title="Lighting and reflections. A 360° panorama (equirectangular, ideally .hdr / .exr) gives realistic light; turn on 'sky' to see it too"
                onChange={(e) => setNodeData(node.id, { envAssetId: e.target.value || undefined })}
              >
                <option value="">Studio room (built-in)</option>
                {images.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {node.type === 'model' && (
            <>
              <label>File</label>
              <select value={String(node.data.assetId ?? '')} onChange={(e) => {
                const assetId = e.target.value;
                setNodeData(node.id, { assetId, clipNames: assetLoader.modelInfo.get(assetId)?.clipNames ?? [] });
              }}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      )}
      {node.type === 'shader' && <ChannelsEditor project={project} scope={scope} node={node} />}
      {isSignalType(node.type) && <SignalPanel project={project} scope={scope} node={node} />}
      {(node.type === 'spline' || node.type === 'path2d') && <SplinePoints node={node} />}
      {CONVERTIBLE.has(node.type) && (
        <div className="form">
          <label title="Replace this shape with a Path of the same outline, so you can edit its points one by one in the viewport. Its look, place and their keys carry over; its own shape settings (size, radius…) go">Edit points</label>
          <span>
            <button disabled={!canConvert(node.type, node.params)} title={canConvert(node.type, node.params) ? 'Convert to an editable Path' : 'A shape with a hole is two paths: it can’t become one Path'} onClick={() => useEditor.getState().convertToPath(node.id)}>
              Convert to path
            </button>
          </span>
        </div>
      )}
      {engine.nodeNote(node.id) && <p className="muted small">{engine.nodeNote(node.id)}</p>}
    </>
  );
}

/** Linked node: how many scenes share its settings, and Unlink. */
function LinkChip({ project, node }: { project: Project; node: GraphNode }) {
  const linkId = String(node.data.linkId);
  const members = project.scenes.filter((s) => s.graph.nodes.some((n) => n.data.linkId === linkId));
  return (
    <span className="link-chip" title={`Settings shared with: ${members.map((s) => s.name).join(', ')}`}>
      🔗 {members.length} scene{members.length === 1 ? '' : 's'}
      <button title="Make this node independent (keeps its current settings)" onClick={() => useEditor.getState().unlinkNode(node.id)}>
        Unlink
      </button>
    </span>
  );
}

/** A run of tone-curve points (`[expose, curve("name")]` vec2s): one draggable widget, points listed below it. */
function CurveRun({ scope, node, specs, resolved }: { scope: string; node: GraphNode; specs: ParamSpec[]; resolved: Record<string, number[]> }) {
  const liveEdit = useContext(LiveEditContext);
  const [active, setActive] = useState(0);
  const project = useEditor((s) => s.project);
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const t = useTime(10);
  const keyT = t - scopeTimeOffset(project, scope, t, selectedClipId);
  const groups = curveGroups(specs);
  const g = groups[Math.min(active, groups.length - 1)];
  const value = (sp: ParamSpec) => liveEdit?.get(node.id, sp.name) ?? resolved[sp.name] ?? sp.default;
  const states = g.specs.map((sp) => keyState(project, scope, node.id, sp, keyT));
  const keyed = states.includes('keyed') ? 'keyed' : states.includes('automated') ? 'automated' : 'none';
  const onSet = (sp: ParamSpec, v: number[]) => (liveEdit ? liveEdit.set(node.id, sp.name, v) : useEditor.getState().setParam(node.id, sp.name, v, keyTimeNow(scope)));
  const onKey = () => {
    // all points together: remove the keys at the playhead if there are any, otherwise key every point
    const { toggleKey } = useEditor.getState();
    beginGesture();
    g.specs.forEach((sp, i) => {
      if ((keyed === 'keyed') === (states[i] === 'keyed')) toggleKey(scope, node.id, sp.name, keyTimeNow(scope), value(sp));
    });
    endGesture();
  };
  return (
    <>
      <ToneCurveWidget groups={groups} active={active} onActive={setActive} value={value} onSet={onSet} keyed={keyed} onKey={liveEdit ? () => {} : onKey} />
      <details className="tone-points">
        <summary>{g.name} points</summary>
        {g.specs.map((sp) => (
          <ParamControl key={sp.name} scope={scope} node={node} spec={sp} value={resolved[sp.name] ?? sp.default} />
        ))}
      </details>
    </>
  );
}

/** Group a section's specs: tone-curve points that follow each other become one item. */
function withCurveRuns(specs: ParamSpec[]): (ParamSpec | ParamSpec[])[] {
  const out: (ParamSpec | ParamSpec[])[] = [];
  for (const sp of specs) {
    const last = out[out.length - 1];
    if (sp.curve && Array.isArray(last)) last.push(sp);
    else out.push(sp.curve ? [sp] : sp);
  }
  return out;
}

/** Split specs into sections at each header (params before the first header form an untitled section). */
function groupSpecs(specs: ParamSpec[]): { title: string; specs: ParamSpec[] }[] {
  const out: { title: string; specs: ParamSpec[] }[] = [];
  for (const sp of specs) {
    if (sp.header || !out.length) out.push({ title: sp.header ?? '', specs: [] });
    out[out.length - 1].specs.push(sp);
  }
  return out;
}

const COLLAPSE_KEY = 'demotool.inspector.collapsed';
function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
/** A collapsible section; open / closed is remembered per node type + title. */
function ParamGroup({ title, nodeType, forceOpen, children }: { title: string; nodeType: string; forceOpen?: boolean; children: React.ReactNode }) {
  const id = `${nodeType}:${title}`;
  const [stored, setClosed] = useState(() => loadCollapsed().has(id));
  const closed = stored && !forceOpen;
  if (!title) return <div className="pgroup">{children}</div>;
  const toggle = () => {
    const all = loadCollapsed();
    if (closed) all.delete(id);
    else all.add(id);
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...all]));
    } catch {
      // storage unavailable: the section just isn't remembered
    }
    setClosed(!closed);
  };
  return (
    <div className={`pgroup ${closed ? 'closed' : ''}`}>
      <h4 className="pgroup-head">
        <button className="pgroup-toggle" aria-expanded={!closed} onClick={toggle}>
          <span className="chev">{closed ? '▸' : '▾'}</span>
          {title}
        </button>
      </h4>
      {!closed && children}
    </div>
  );
}

export function NodeParams({ project, scope, node }: { project: Project; scope: string; node: GraphNode }) {
  const liveEdit = useContext(LiveEditContext);
  const t = useTime(10);
  const allSpecs = paramSpecs(node);
  // search box for nodes with many controls: matches names, sections and tooltips
  const [filter, setFilter] = useState('');
  useEffect(() => setFilter(''), [node.id]);
  const q = filter.trim().toLowerCase();
  let specs = allSpecs;
  if (q) {
    // keep each match under its own section heading (the heading sits on the section's first control)
    let section = '';
    let shown = '';
    specs = [];
    for (const sp of allSpecs) {
      if (sp.header) section = sp.header;
      if (![paramLabel(sp), sp.name, section, sp.tooltip ?? ''].some((x) => x.toLowerCase().includes(q))) continue;
      specs.push(section !== shown ? { ...sp, header: section } : { ...sp, header: undefined });
      shown = section;
    }
  }
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const resolved = resolveParams(project, scope, node, t - scopeTimeOffset(project, scope, t, selectedClipId));
  const heading = (
    <h3 className="node-title">
      <span>
        <span className="node-type">{NODE_TYPES[node.type]?.label ?? node.type}</span>
        {node.name && node.name !== NODE_TYPES[node.type]?.label ? ` · ${node.name}` : ''}
      </span>
      {typeof node.data.linkId === 'string' && <LinkChip project={project} node={node} />}
      {specs.length > 0 && (
        <button
          title={liveEdit ? 'Drop every live tweak on this node (back to the scene values)' : 'Reset every parameter of this node to its default (removes their keys and modulation). Undo with Ctrl+Z.'}
          onClick={() => (liveEdit ? liveEdit.reset(node.id) : useEditor.getState().resetParams(node.id))}
        >
          ↺ Reset all
        </button>
      )}
    </h3>
  );
  const contents = (
    <>
      {!liveEdit && <NodeData project={project} scope={scope} node={node} />}
      {DEFORMABLE.has(node.type) && <p className="muted small hint-line">Vertex deform code: Shader panel (its sliders are below, under Deform).</p>}
      {specs.length === 0 && node.type === 'shader' && (
        <p className="muted">
          Mark a uniform with <code>[expose]</code> on the line above to get a control, e.g.
          <br />
          <code>[expose, range(0, 4), default(1)]</code>
          <br />
          <code>uniform float speed;</code>
        </p>
      )}
      {allSpecs.length > 8 && (
        <input className="param-search" type="search" placeholder={`Search ${allSpecs.length} controls…`} aria-label="Search controls" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      {q && !specs.length && <p className="muted small">No control matches “{filter}”.</p>}
      {groupSpecs(specs).map((g, i) => (
        <ParamGroup key={g.title || `_${i}`} title={g.title} nodeType={node.type} forceOpen={!!q}>
          {withCurveRuns(g.specs).map((item) =>
            Array.isArray(item) ? (
              <CurveRun key={item[0].name} scope={scope} node={node} specs={item} resolved={resolved} />
            ) : (
              <ParamControl key={item.name} scope={scope} node={node} spec={item} value={resolved[item.name] ?? item.default} />
            ),
          )}
        </ParamGroup>
      ))}
      {specs.length > 0 && !liveEdit && <p className="muted small">◇ static · ◈ animated · ◆ key at playhead. Editing an animated value keys it at the playhead. Click an animated name to open its curve.</p>}
    </>
  );
  return !liveEdit && specs.length > 0 ? (
    <ParameterTransfer key={node.id} node={node} scope={scope} heading={heading}>
      {contents}
    </ParameterTransfer>
  ) : (
    <section>{heading}{contents}</section>
  );
}

function ClipProps({ clip, project }: { clip: Clip; project: Project }) {
  const { updateClip, deleteClip } = useEditor.getState();
  const beat = 60 / project.bpm;
  return (
    <section>
      <h3>
        Clip <button onClick={() => deleteClip(clip.id)}>Delete</button>
      </h3>
      <div className="form">
        <label>Scene</label>
        <select value={clip.sceneId} onChange={(e) => updateClip(clip.id, { sceneId: e.target.value })}>
          {project.scenes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label>Start</label>
        <span>
          <input type="number" step={beat} value={Number(clip.start.toFixed(3))} onChange={(e) => updateClip(clip.id, { start: Math.max(0, Number(e.target.value)) })} /> s
        </span>
        <label>Length</label>
        <span>
          <input type="number" step={beat} value={Number(clip.duration.toFixed(3))} onChange={(e) => updateClip(clip.id, { duration: Math.max(0.05, Number(e.target.value)) })} /> s ·{' '}
          {(clip.duration / beat).toFixed(1)} beats
        </span>
        <label title="Scene time at the start of the clip. Trimming the left edge changes it so the content stays put.">In-point</label>
        <span>
          <input type="number" step={beat} value={Number((clip.offset ?? 0).toFixed(3))} onChange={(e) => updateClip(clip.id, { offset: Number(e.target.value) || 0 })} /> s
        </span>
        <label>Track</label>
        <input type="number" min={0} step={1} value={clip.track} onChange={(e) => updateClip(clip.id, { track: Math.max(0, Math.round(Number(e.target.value))) })} />
        <label htmlFor="clip-blend-mode">Blend Mode</label>
        <select id="clip-blend-mode" value={clip.blendMode ?? 'normal'} onChange={(e) => updateClip(clip.id, { blendMode: e.target.value as ClipBlendMode })}>
          {CLIP_BLEND_MODES.map((mode) => <option key={mode} value={mode}>{CLIP_BLEND_LABELS[mode]}</option>)}
        </select>
        {(['transition', 'transitionOut'] as const).map((key) => {
          const cur = clip[key] ?? { type: 'cut' as TransitionType, duration: 0 };
          return (
            <Fragment key={key}>
              <label>{key === 'transition' ? 'Transition in' : 'Transition out'}</label>
              <select value={cur.type} onChange={(e) => updateClip(clip.id, { [key]: { type: e.target.value as TransitionType, duration: cur.duration || beat * 4 } })}>
                {TRANSITIONS.map((x) => (
                  <option key={x} value={x}>
                    {TRANSITION_LABELS[x]}
                  </option>
                ))}
              </select>
              {cur.type !== 'cut' && (
                <>
                  <label>{key === 'transition' ? 'In length' : 'Out length'}</label>
                  <span>
                    <input type="number" step={beat} min={0} value={Number(cur.duration.toFixed(3))} onChange={(e) => updateClip(clip.id, { [key]: { ...cur, duration: Math.max(0, Number(e.target.value)) } })} /> s ·{' '}
                    {(cur.duration / beat).toFixed(1)} beats
                  </span>
                </>
              )}
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}

const toDb = (g: number) => (g <= 0.0001 ? -60 : 20 * Math.log10(g));
const fromDb = (db: number) => (db <= -59.9 ? 0 : Math.pow(10, db / 20));

/** Layered audio clip: placement, gain, fades, and a one-click crossfade with the clip it overlaps. */
function AudioClipProps({ clip, project }: { clip: AudioClip; project: Project }) {
  const { updateAudioClip, deleteAudioClip } = useEditor.getState();
  const beat = 60 / project.bpm;
  const name = project.assets.find((a) => a.id === clip.assetId)?.name ?? '?';
  const set = (patch: Partial<AudioClip>) => updateAudioClip(clip.id, patch);
  // the clip this one overlaps at its start (on another track): crossfade from it
  const prev = project.audioClips
    .filter((c) => c.id !== clip.id && c.start < clip.start && c.start + c.duration > clip.start)
    .sort((a, b) => b.start + b.duration - (a.start + a.duration))[0];
  const overlap = prev ? Math.min(prev.start + prev.duration, clip.start + clip.duration) - clip.start : 0;
  const prevName = prev ? project.assets.find((a) => a.id === prev.assetId)?.name : '';
  const crossfade = () => {
    if (!prev) return;
    beginGesture();
    updateAudioClip(clip.id, { fadeIn: overlap });
    updateAudioClip(prev.id, { fadeOut: Math.max(0, prev.start + prev.duration - clip.start) });
    endGesture();
  };
  const num = (v: number) => Number(v.toFixed(3));
  return (
    <section>
      <h3>
        Audio clip <button onClick={() => deleteAudioClip(clip.id)}>Delete</button>
      </h3>
      <div className="form">
        <label>File</label>
        <span className="small">{name}</span>
        <label>Start</label>
        <span>
          <input type="number" step={beat} value={num(clip.start)} onChange={(e) => set({ start: Math.max(0, Number(e.target.value)) })} /> s
        </span>
        <label title="Seconds into the file where the clip begins">In-point</label>
        <span>
          <input type="number" step={beat} min={0} value={num(clip.offset)} onChange={(e) => set({ offset: Math.max(0, Number(e.target.value)) })} /> s
        </span>
        <label>Length</label>
        <span>
          <input type="number" step={beat} min={0.05} value={num(clip.duration)} onChange={(e) => set({ duration: Math.max(0.05, Number(e.target.value)) })} /> s
        </span>
        <label title="Muted: not heard or exported, only analysed. The analysis-only clips of one track form a stem that Frequency band, Envelope and Sample & hold nodes can listen to (their 'listen to' setting)">Analysis only</label>
        <label className="inline">
          <input type="checkbox" checked={!!clip.analysisOnly} onChange={(e) => set({ analysisOnly: e.target.checked || undefined })} /> stem on track {clip.track} (muted)
        </label>
        <label>Track</label>
        <input type="number" min={0} step={1} value={clip.track} onChange={(e) => set({ track: Math.max(0, Math.round(Number(e.target.value))) })} />
        <label>Gain</label>
        <span className="comp">
          <input type="range" min={-40} max={12} step={0.1} value={toDb(clip.gain)} onPointerDown={beginGesture} onPointerUp={endGesture} onChange={(e) => set({ gain: fromDb(Number(e.target.value)) })} />
          <input type="number" step={0.5} value={Number(toDb(clip.gain).toFixed(1))} onChange={(e) => set({ gain: fromDb(Number(e.target.value)) })} /> dB
        </span>
        <label>Fade in</label>
        <span>
          <input type="number" step={beat} min={0} value={num(clip.fadeIn)} onChange={(e) => set({ fadeIn: Math.max(0, Number(e.target.value)) })} /> s · {(clip.fadeIn / beat).toFixed(1)} beats
        </span>
        <label>Fade out</label>
        <span>
          <input type="number" step={beat} min={0} value={num(clip.fadeOut)} onChange={(e) => set({ fadeOut: Math.max(0, Number(e.target.value)) })} /> s · {(clip.fadeOut / beat).toFixed(1)} beats
        </span>
      </div>
      {prev ? (
        <button onClick={crossfade} title="Fade this clip in and the overlapped clip out over the overlap (equal-power)">
          ⤨ Crossfade from “{prevName}” ({overlap.toFixed(2)} s)
        </button>
      ) : (
        <p className="muted small">Tip: drag this clip so it overlaps another one on a different audio track, then use Crossfade.</p>
      )}
    </section>
  );
}

export function Inspector({ hideClips = false }: { hideClips?: boolean } = {}) {
  const project = useEditor((s) => s.project);
  const nodeId = useEditor((s) => s.selectedNodeId);
  const clipId = useEditor((s) => s.selectedClipId);
  const audioClipId = useEditor((s) => s.selectedAudioClipId);
  const found = nodeId ? findNode(project, nodeId) : undefined;
  const clip = project.timeline.clips.find((c) => c.id === clipId);
  const audioClip = project.audioClips.find((c) => c.id === audioClipId);
  return (
    <div className="inspector">
      {found && <NodeParams project={project} scope={found.sceneId} node={found.node} />}
      {clip && !hideClips && <ClipProps clip={clip} project={project} />}
      {audioClip && !hideClips && <AudioClipProps clip={audioClip} project={project} />}
      {!found && (hideClips || (!clip && !audioClip)) && <p className="muted">Select a node in the Graph, an object in the Viewport, or a clip on the Timeline. Scenes are managed in the Scenes tab.</p>}
    </div>
  );
}

/** Number of control points of a Spline (each is a keyframeable param). */
function SplinePoints({ node }: { node: GraphNode }) {
  const def = POINT_LISTS[node.type];
  const n = pointCount(node);
  const is2D = node.type === 'path2d';
  const add = () => {
    const st = useEditor.getState();
    // the new point continues the line from the last two
    const name = is2D ? (i: number) => `pt${i + 1}` : (i: number) => `p${i + 1}`;
    const last = node.params[name(n - 1)] ?? (is2D ? [0, 0] : [0, 0, 0]);
    const prev = node.params[name(n - 2)] ?? last.map((v) => v - (is2D ? 100 : 1));
    const next = last.map((v, i) => Math.round((v + (v - prev[i])) * 100) / 100);
    st.insertPoint(node.id, n, is2D ? [next, [0, 0], [0, 0]] : [next], is2D ? 0 : undefined);
  };
  return (
    <div className="form">
      <label title={is2D ? 'Anchor points of the path, each with an in and out handle. Draw and edit them in the viewport: select the Path, drag points and handles, P for the pen' : 'Control points of the spline. Edit them in the viewport (select the Spline and drag them, P for the pen) or under Points below'}>Points</label>
      <span>
        <button aria-label="Remove the last point" title="Remove the last point" onClick={() => useEditor.getState().removePoint(node.id, n - 1)} disabled={n <= def.min}>−</button> {n}{' '}
        <button aria-label="Add a point" title="Add a point after the last" onClick={add} disabled={n >= def.max}>+</button>{' '}
        <button title="Reverse the direction of the path (its start becomes its end)" onClick={() => useEditor.getState().reversePoints(node.id)} disabled={n < 2}>⇄</button>
      </span>
    </div>
  );
}

