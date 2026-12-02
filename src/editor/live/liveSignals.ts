// Live values for MIDI / OSC signal nodes in the editor, and recording them into keys.
// The engine asks liveValue() for a node's current value; with nothing live it uses the node's "value" param,
// whose keys are what the player and video export see (they never read live input).
import type { GraphNode } from '../../engine/project';
import { isSignalType } from '../../engine/signals';
import { scopeTimeOffset } from '../keyTime';
import { engine, transport } from '../runtime';
import { useEditor } from '../store/store';
import { midi } from './midi';
import { osc } from './osc';

const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

/** Raw live value of a MIDI (0..1) or OSC (incoming number) node, or undefined. */
export function liveValue(node: GraphNode): number | undefined {
  if (node.data.live === false) return undefined;
  if (node.type === 'sigMidi') return midi.value(num(node.data.midiKind, 0), num(node.data.midiChannel, 0), num(node.data.midiNumber, 1));
  if (node.type === 'sigOsc') {
    const address = typeof node.data.oscAddress === 'string' ? node.data.oscAddress : '';
    if (!address) return undefined;
    if (osc.status === 'off') osc.connect();
    return osc.value(address, num(node.data.oscArg, 0));
  }
  return undefined;
}

/** The value a live node outputs (OSC mapped through input min / max), as recorded into its keys. */
function outputValue(node: GraphNode): number | undefined {
  const raw = liveValue(node);
  if (raw === undefined || node.type !== 'sigOsc') return raw;
  const lo = node.params.inMin?.[0] ?? 0;
  const hi = node.params.inMax?.[0] ?? 1;
  return Math.min(1, Math.max(0, (raw - lo) / (hi - lo || 1)));
}

interface Take {
  sceneId: string;
  from: number;
  keys: [number, number][];
  lastT: number;
  lastV: number;
}

const takes = new Map<string, Take>();
let lastFlush = 0;
let lastSong = -1;

function flush(): void {
  const { recordKeys } = useEditor.getState();
  for (const [nodeId, take] of takes) {
    if (!take.keys.length) continue;
    const keys = take.keys[take.keys.length - 1][0] < take.lastT ? [...take.keys, [take.lastT, take.lastV] as [number, number]] : take.keys;
    recordKeys(take.sceneId, nodeId, 'value', 0, take.from, take.lastT, keys);
  }
}

/** Once a frame: sample every armed live node while the transport plays. */
function tick(): void {
  requestAnimationFrame(tick);
  const playing = transport.isPlaying;
  const song = transport.time();
  // stopped, or jumped back: close the takes
  if (!playing || song < lastSong - 0.05) {
    if (takes.size) flush(), takes.clear();
    lastSong = song;
    if (!playing) return;
  }
  lastSong = song;
  const st = useEditor.getState();
  for (const scene of st.project.scenes) {
    for (const node of scene.graph.nodes) {
      if (!isSignalType(node.type) || node.data.record !== true) continue;
      const v = outputValue(node);
      if (v === undefined) continue;
      const t = song - scopeTimeOffset(st.project, scene.id, song, st.selectedClipId);
      let take = takes.get(node.id);
      if (!take) {
        take = { sceneId: scene.id, from: t, keys: [[t, v]], lastT: t, lastV: v };
        takes.set(node.id, take);
        continue;
      }
      if (Math.abs(v - take.lastV) > 0.002) {
        // hold the old value up to just before the change, then the new one
        const lastKey = take.keys[take.keys.length - 1];
        if (lastKey[0] < take.lastT - 1e-3) take.keys.push([take.lastT, take.lastV]);
        take.keys.push([t, v]);
      }
      take.lastT = t;
      take.lastV = v;
    }
  }
  if (takes.size && performance.now() - lastFlush > 500) {
    lastFlush = performance.now();
    flush();
  }
}

let started = false;
/** Hook live input into the engine and start the recorder (once). */
export function startLiveSignals(): void {
  if (started) return;
  started = true;
  engine.liveSignal = liveValue;
  requestAnimationFrame(tick);
}

/** Video export must not read live input: call around an export. */
export function suspendLive(on: boolean): void {
  engine.liveSignal = on ? undefined : liveValue;
}
