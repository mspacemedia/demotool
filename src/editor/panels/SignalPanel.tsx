// Inspector extras for signal nodes: a live meter, the step sequencer grid, and MIDI / OSC input settings.
import { useEffect, useReducer } from 'react';
import type { GraphNode, Project } from '../../engine/project';
import { stemTracks } from '../../engine/audioMix';
import { MIDI_KINDS, SEQ_LANES, SEQ_STEPS, seqPattern, signalChannels, USES_AUDIO } from '../../engine/signals';
import { useTransport } from '../hooks';
import { scopeTimeOffset } from '../keyTime';
import { midi } from '../live/midi';
import { desktop, osc, OSC_BRIDGE_URL } from '../live/osc';
import { liveValue } from '../live/liveSignals';
import { engine } from '../runtime';
import { useEditor } from '../store/store';

/** Re-render when a live input's state changes (devices, learn, new OSC addresses). */
function useLive(src: { subscribe(fn: () => void): () => void }) {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => src.subscribe(bump), [src]);
}

const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

export function SignalPanel({ project, scope, node }: { project: Project; scope: string; node: GraphNode }) {
  const { t } = useTransport(30);
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const keyT = t - scopeTimeOffset(project, scope, t, selectedClipId);
  const values = engine.peekSignal(scope, node.id, keyT);
  const lanes = signalChannels(node.type);
  return (
    <div className="signal-panel">
      <div className="signal-meters" title="The signal's value now (0..1 shown; Combine can go beyond)">
        {values.slice(0, lanes).map((v, i) => (
          <div className="signal-meter" key={i}>
            {lanes > 1 && <span className="muted small">{i + 1}</span>}
            <span className="meter">
              <i style={{ width: `${(Math.min(1, Math.max(0, v)) * 100).toFixed(0)}%` }} />
            </span>
            <span className="small">{v.toFixed(2)}</span>
          </div>
        ))}
      </div>
      {USES_AUDIO.has(node.type) && <AudioSource project={project} node={node} />}
      {node.type === 'sigSequencer' && <SequencerGrid node={node} beat={engine.lastFrame.beat} />}
      {node.type === 'sigMidi' && <MidiSettings node={node} />}
      {node.type === 'sigOsc' && <OscSettings node={node} />}
      <p className="muted small">Drive a param with it: click the param's ∿, choose "Signal node (this scene)", then pick this node.</p>
    </div>
  );
}

function AudioSource({ project, node }: { project: Project; node: GraphNode }) {
  const stems = stemTracks(project.audioClips);
  const cur = typeof node.data.audioSource === 'number' ? node.data.audioSource : -1;
  const name = (track: number) => {
    const c = project.audioClips.find((x) => x.analysisOnly && x.track === track);
    return project.assets.find((a) => a.id === c?.assetId)?.name ?? '';
  };
  return (
    <div className="form signal-form">
      <label title="The soundtrack, or a stem: audio clips marked 'analysis only' (muted) on a timeline track">Listen to</label>
      <select value={cur} onChange={(e) => useEditor.getState().setNodeData(node.id, { audioSource: Number(e.target.value) < 0 ? undefined : Number(e.target.value) })}>
        <option value={-1}>Soundtrack</option>
        {stems.map((t) => (
          <option key={t} value={t}>
            Stem: track {t}{name(t) ? ` (${name(t)})` : ''}
          </option>
        ))}
        {cur >= 0 && !stems.includes(cur) && <option value={cur}>Stem: track {cur} (no analysis-only clips)</option>}
      </select>
    </div>
  );
}

function SequencerGrid({ node, beat }: { node: GraphNode; beat: number }) {
  const pat = seqPattern(node.data);
  const len = Math.max(1, Math.round(node.params.length?.[0] ?? 16));
  const sp = Math.max(0.0625, node.params.stepsPerBeat?.[0] ?? 4);
  const off = node.params.offset?.[0] ?? 0;
  const cur = (((Math.floor((beat - off) * sp) % len) + len) % len) | 0;
  const set = (lane: number, step: number, v: number) => {
    const next = pat.map((l) => l.slice());
    next[lane][step] = v;
    useEditor.getState().setNodeData(node.id, { pattern: next });
  };
  return (
    <div className="seq-grid" title="Click: on / off · Shift+click: half level · scroll: level · right-click: off">
      {Array.from({ length: SEQ_LANES }, (_, lane) => (
        <div className="seq-lane" key={lane}>
          <span className="seq-name">{lane + 1}</span>
          {Array.from({ length: SEQ_STEPS }, (_, s) => {
            const v = pat[lane][s];
            return (
              <button
                key={s}
                className={`seq-step ${s >= len ? 'off-range' : ''} ${s === cur ? 'now' : ''} ${s % 4 === 0 ? 'beat' : ''}`}
                onClick={(e) => set(lane, s, e.shiftKey ? (v === 0.5 ? 0 : 0.5) : v > 0 ? 0 : 1)}
                onContextMenu={(e) => (e.preventDefault(), set(lane, s, 0))}
                onWheel={(e) => set(lane, s, Math.min(1, Math.max(0, Math.round((v - Math.sign(e.deltaY) * 0.125) * 8) / 8)))}
              >
                <i style={{ height: `${v * 100}%` }} />
              </button>
            );
          })}
        </div>
      ))}
      <button className="small" onClick={() => useEditor.getState().setNodeData(node.id, { pattern: [] })}>
        Clear
      </button>
    </div>
  );
}

function LiveToggles({ node }: { node: GraphNode }) {
  const set = useEditor.getState().setNodeData;
  return (
    <div className="signal-row">
      <label title="Use the live input in the editor and VJ mode (off: only the keys of 'value')">
        <input type="checkbox" checked={node.data.live !== false} onChange={(e) => set(node.id, { live: e.target.checked })} /> live
      </label>
      <label title="While the transport plays, write the live input into the keys of 'value' (replacing keys in the time you record over). The player and video export play these keys.">
        <input type="checkbox" checked={node.data.record === true} onChange={(e) => set(node.id, { record: e.target.checked })} /> <span className={node.data.record === true ? 'rec-on' : ''}>● record</span>
      </label>
    </div>
  );
}

function MidiSettings({ node }: { node: GraphNode }) {
  useLive(midi);
  const set = useEditor.getState().setNodeData;
  const kind = num(node.data.midiKind, 0);
  const live = liveValue(node);
  return (
    <div className="form signal-form">
      <label>Device</label>
      <span className="small">
        {midi.status === 'on' ? (midi.devices.length ? midi.devices.join(', ') : 'no MIDI devices found') : midi.status === 'unsupported' ? 'this browser has no Web MIDI (use Chrome or Edge)' : midi.status === 'denied' ? 'MIDI access was refused' : <button onClick={() => void midi.enable()}>Connect MIDI</button>}
      </span>
      <label>Control</label>
      <select value={kind} onChange={(e) => set(node.id, { midiKind: Number(e.target.value) })}>
        {MIDI_KINDS.map((k, i) => (
          <option key={i} value={i}>
            {k}
          </option>
        ))}
      </select>
      <label>Channel</label>
      <select value={num(node.data.midiChannel, 0)} onChange={(e) => set(node.id, { midiChannel: Number(e.target.value) })}>
        <option value={0}>any</option>
        {Array.from({ length: 16 }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
      {kind !== 3 && (
        <>
          <label>{kind === 0 ? 'CC number' : 'Note'}</label>
          <input type="number" min={0} max={127} value={num(node.data.midiNumber, 1)} onChange={(e) => set(node.id, { midiNumber: Math.max(0, Math.min(127, Math.round(Number(e.target.value)))) })} />
        </>
      )}
      <label />
      <span>
        <button
          className={midi.learning ? 'on' : ''}
          title="Move a knob, fader or key on the controller to pick it"
          onClick={() => midi.learn(midi.learning ? null : (touch) => set(node.id, { midiKind: touch.kind, midiChannel: touch.channel, midiNumber: touch.number }))}
        >
          {midi.learning ? 'Move a control…' : 'Learn'}
        </button>{' '}
        <span className="small muted">{live === undefined ? 'no input yet' : `live ${live.toFixed(2)}`}</span>
      </span>
      <LiveToggles node={node} />
    </div>
  );
}

function OscSettings({ node }: { node: GraphNode }) {
  useLive(osc);
  const set = useEditor.getState().setNodeData;
  const live = liveValue(node);
  return (
    <div className="form signal-form">
      <label>Bridge</label>
      <span className="small">
        {osc.status === 'on' ? `connected (${OSC_BRIDGE_URL})` : (
          <>
            {desktop ? 'starting the built-in bridge (OSC in on UDP port 9000; allow it through the firewall if asked)' : <>not running: start it with <code>npm run osc-bridge</code> (OSC in on UDP port 9000)</>}{' '}
            <button onClick={() => osc.connect()}>Retry</button>
          </>
        )}
      </span>
      <label>Address</label>
      <input list={`osc-${node.id}`} value={String(node.data.oscAddress ?? '')} placeholder="/1/fader1" onChange={(e) => set(node.id, { oscAddress: e.target.value })} />
      <datalist id={`osc-${node.id}`}>
        {osc.recent.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      <label>Argument</label>
      <input type="number" min={0} max={15} value={num(node.data.oscArg, 0)} title="Which number of the message (0 = the first)" onChange={(e) => set(node.id, { oscArg: Math.max(0, Math.round(Number(e.target.value))) })} />
      <label />
      <span>
        <button className={osc.learning ? 'on' : ''} title="Pick the next address that arrives" onClick={() => osc.learn(osc.learning ? null : (a) => set(node.id, { oscAddress: a }))}>
          {osc.learning ? 'Send something…' : 'Learn'}
        </button>{' '}
        <span className="small muted">{live === undefined ? 'no input yet' : `raw ${Number(live.toFixed(3))}`}</span>
      </span>
      <LiveToggles node={node} />
    </div>
  );
}
