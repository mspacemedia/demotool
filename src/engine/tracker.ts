// Tracker music (.mod, .xm, .s3m, .it and the other formats libopenmpt plays).
// A module is rendered once, offline, into ordinary PCM. From then on it is just another audio clip:
// waveform, hits, FFT, scrubbing, the video export and the player all work on the rendered samples, and
// every one of them hears exactly the same thing. The module's own tempo sets the beat grid.
//
// libopenmpt (BSD licence, compiled to WebAssembly by the chiptune3 package, ~1.5 MB) is loaded on first
// use. The host decides where it comes from: the editor imports the npm package, the standalone player
// reads a copy that the exporter embeds only in demos that use a module.

/** File extensions libopenmpt plays. */
export const TRACKER_EXTS = [
  'mod', 'xm', 's3m', 'it', 'mptm', 'mo3', '669', 'amf', 'ams', 'c67', 'dbm', 'digi', 'dmf', 'dsm', 'dsym', 'dtm', 'far', 'fmt', 'gdm',
  'ice', 'imf', 'j2b', 'm15', 'mdl', 'med', 'mms', 'mt2', 'mtm', 'mus', 'nst', 'okt', 'plm', 'psm', 'pt36', 'ptm', 'sfx', 'sfx2',
  'st26', 'stk', 'stm', 'stx', 'stp', 'symmod', 'ult', 'umx', 'wow', 'xmf',
];
const EXT_SET = new Set(TRACKER_EXTS);

/** For file pickers: everything the browser decodes, plus the module formats. */
export const MUSIC_ACCEPT = ['audio/*', ...TRACKER_EXTS.map((e) => '.' + e)].join(',');

/** "song.xm", and the Amiga habit of putting the format first: "mod.song". */
export function isTrackerFile(name: string): boolean {
  const parts = name.toLowerCase().split(/[\\/]/).pop()!.split('.');
  if (parts.length < 2) return false;
  return EXT_SET.has(parts[parts.length - 1]) || EXT_SET.has(parts[0]);
}

/** The bits of the emscripten module this file uses. */
export interface OpenMPT {
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  UTF8ToString(ptr: number): string;
  _malloc(n: number): number;
  _free(ptr: number): void;
  _openmpt_free_string(ptr: number): void;
  _openmpt_module_create_from_memory(data: number, size: number, log: number, user: number, ctls: number): number;
  _openmpt_module_destroy(mod: number): void;
  _openmpt_module_set_repeat_count(mod: number, n: number): number;
  _openmpt_module_set_render_param(mod: number, param: number, value: number): number;
  _openmpt_module_get_duration_seconds(mod: number): number;
  _openmpt_module_read_float_stereo(mod: number, rate: number, count: number, left: number, right: number): number;
  _openmpt_module_get_current_estimated_bpm(mod: number): number;
  _openmpt_module_get_metadata(mod: number, key: number): number;
  _openmpt_module_get_current_order(mod: number): number;
  _openmpt_module_get_current_pattern(mod: number): number;
  _openmpt_module_get_current_row(mod: number): number;
  _openmpt_module_get_num_channels(mod: number): number;
  _openmpt_module_get_num_instruments(mod: number): number;
  _openmpt_module_get_num_samples(mod: number): number;
  _openmpt_module_get_instrument_name(mod: number, i: number): number;
  _openmpt_module_get_sample_name(mod: number, i: number): number;
  _openmpt_module_get_pattern_row_channel_command(mod: number, pattern: number, row: number, channel: number, command: number): number;
}

let loader: (() => Promise<OpenMPT>) | null = null;
let loading: Promise<OpenMPT> | null = null;

export function setOpenmptLoader(fn: () => Promise<OpenMPT>): void {
  loader = fn;
}

export function loadOpenmpt(): Promise<OpenMPT> {
  if (!loading) {
    if (!loader) return Promise.reject(new Error('No tracker player configured'));
    loading = loader();
    loading.catch(() => (loading = null));
  }
  return loading;
}

export interface RenderedModule {
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
  sampleRate: number;
  /** The tempo the module plays at for the longest time (as libopenmpt counts beats: rows per beat). */
  bpm: number;
  title: string;
  /** e.g. "FastTracker II" */
  format: string;
  tracker: TrackerData;
}

/** What the module played, and when (seconds from the start of the module). */
export interface TrackerData {
  /** every note that was struck: channel and instrument are 1-based */
  notes: { t: number; ch: number; inst: number; note: number }[];
  /** start of each pattern (order) played */
  patterns: number[];
  channels: number;
  /** instrument names (sample names for formats without instruments); instrument i is names[i - 1] */
  instruments: string[];
}

/** Longest render, so a module that never ends can't eat all memory. */
const MAX_SECONDS = 30 * 60;
/** Small reads so row changes (and so note times) are caught to within ~3 ms. */
const CHUNK = 128;
const CMD_NOTE = 0;
const CMD_INSTRUMENT = 1;
const RENDER_STEREOSEPARATION_PERCENT = 2;

/** Render a whole module (played once, no repeats) to stereo PCM. */
export function renderModule(mpt: OpenMPT, bytes: Uint8Array, sampleRate: number): RenderedModule {
  const file = mpt._malloc(bytes.length);
  mpt.HEAPU8.set(bytes, file);
  const mod = mpt._openmpt_module_create_from_memory(file, bytes.length, 0, 0, 0);
  mpt._free(file);
  if (!mod) throw new Error('Not a module libopenmpt can play');
  const L = mpt._malloc(CHUNK * 4);
  const R = mpt._malloc(CHUNK * 4);
  try {
    mpt._openmpt_module_set_repeat_count(mod, 0);
    // full Amiga-style hard panning is tiring on headphones; 70% keeps the width without the ear-ache
    mpt._openmpt_module_set_render_param(mod, RENDER_STEREOSEPARATION_PERCENT, 70);
    const seconds = Math.min(MAX_SECONDS, mpt._openmpt_module_get_duration_seconds(mod) || MAX_SECONDS);
    const songEnd = seconds - 1e-3;
    let cap = Math.ceil(seconds * sampleRate) + CHUNK;
    let left = new Float32Array(cap);
    let right = new Float32Array(cap);
    let n = 0;
    const bpmTime = new Map<number, number>();
    const limit = MAX_SECONDS * sampleRate;
    const channels = mpt._openmpt_module_get_num_channels(mod);
    const lastInst = new Array<number>(channels).fill(0);
    const notes: TrackerData['notes'] = [];
    const patterns: number[] = [];
    let lastOrder = -1;
    let lastRow = -1;
    while (n < limit) {
      const t0 = n / sampleRate;
      const got = mpt._openmpt_module_read_float_stereo(mod, sampleRate, CHUNK, L, R);
      if (got <= 0) break;
      if (n + got > cap) {
        // the duration estimate was short: grow
        cap = Math.max(cap * 2, n + got);
        const l2 = new Float32Array(cap), r2 = new Float32Array(cap);
        l2.set(left.subarray(0, n));
        r2.set(right.subarray(0, n));
        left = l2;
        right = r2;
      }
      // HEAPF32 is re-read every chunk: the wasm memory may have grown (which detaches old views)
      left.set(mpt.HEAPF32.subarray(L >> 2, (L >> 2) + got), n);
      right.set(mpt.HEAPF32.subarray(R >> 2, (R >> 2) + got), n);
      n += got;
      const bpm = Math.round(mpt._openmpt_module_get_current_estimated_bpm(mod) * 100) / 100;
      if (bpm > 0) bpmTime.set(bpm, (bpmTime.get(bpm) ?? 0) + got);
      // a new row started during this read: note what it struck
      const order = mpt._openmpt_module_get_current_order(mod);
      const row = mpt._openmpt_module_get_current_row(mod);
      // (after the last row libopenmpt plays a short release tail and reports row 0 again: not a new row)
      if ((order !== lastOrder || row !== lastRow) && t0 < songEnd) {
        if (order !== lastOrder) patterns.push(t0);
        lastOrder = order;
        lastRow = row;
        const pattern = mpt._openmpt_module_get_current_pattern(mod);
        for (let ch = 0; ch < channels; ch++) {
          const inst = mpt._openmpt_module_get_pattern_row_channel_command(mod, pattern, row, ch, CMD_INSTRUMENT);
          if (inst > 0) lastInst[ch] = inst; // a note without an instrument number replays the channel's last one
          const note = mpt._openmpt_module_get_pattern_row_channel_command(mod, pattern, row, ch, CMD_NOTE);
          if (note >= 1 && note <= 120) notes.push({ t: t0, ch: ch + 1, inst: lastInst[ch], note });
        }
      }
    }
    if (n === 0) throw new Error('The module is silent or empty');
    let bpm = 120;
    let most = 0;
    for (const [b, frames] of bpmTime) if (frames > most) (most = frames), (bpm = b);
    return {
      left: left.slice(0, n),
      right: right.slice(0, n),
      sampleRate,
      bpm,
      title: metadata(mpt, mod, 'title'),
      format: metadata(mpt, mod, 'type_long'),
      tracker: { notes, patterns, channels, instruments: instrumentNames(mpt, mod) },
    };
  } finally {
    mpt._free(L);
    mpt._free(R);
    mpt._openmpt_module_destroy(mod);
  }
}

function instrumentNames(mpt: OpenMPT, mod: number): string[] {
  const ni = mpt._openmpt_module_get_num_instruments(mod);
  const count = ni > 0 ? ni : mpt._openmpt_module_get_num_samples(mod);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const p = ni > 0 ? mpt._openmpt_module_get_instrument_name(mod, i) : mpt._openmpt_module_get_sample_name(mod, i);
    out.push(p ? mpt.UTF8ToString(p).trim() : '');
    if (p) mpt._openmpt_free_string(p);
  }
  return out;
}

function metadata(mpt: OpenMPT, mod: number, key: string): string {
  const k = mpt._malloc(key.length + 1);
  for (let i = 0; i < key.length; i++) mpt.HEAPU8[k + i] = key.charCodeAt(i);
  mpt.HEAPU8[k + key.length] = 0;
  const p = mpt._openmpt_module_get_metadata(mod, k);
  mpt._free(k);
  if (!p) return '';
  const s = mpt.UTF8ToString(p);
  mpt._openmpt_free_string(p);
  return s.trim();
}

/** Tempo and tracker data of each rendered module, by the AudioBuffer it became. */
export const moduleInfo = new WeakMap<AudioBuffer, RenderedModule>();

/** Decode any music asset: tracker modules through libopenmpt, everything else through the browser. */
export async function decodeMusic(ctx: BaseAudioContext, name: string, data: ArrayBuffer): Promise<AudioBuffer> {
  if (!isTrackerFile(name)) return ctx.decodeAudioData(data);
  const m = renderModule(await loadOpenmpt(), new Uint8Array(data), ctx.sampleRate);
  const buf = ctx.createBuffer(2, m.left.length, m.sampleRate);
  buf.copyToChannel(m.left, 0);
  buf.copyToChannel(m.right, 1);
  moduleInfo.set(buf, { ...m, left: new Float32Array(0), right: new Float32Array(0) });
  return buf;
}

// ---------- sync: tracker events on the song timeline ----------

export type SyncKind = 'note' | 'pattern';
export interface SyncFilter {
  kind: SyncKind;
  /** 1-based; 0 = any */
  channel?: number;
  /** 1-based; 0 = any */
  instrument?: number;
}

interface Clip {
  assetId: string;
  start: number;
  offset: number;
  duration: number;
}

/**
 * The tracker events of every module clip, in song time (a clip's in-point and length cut its events like its
 * audio). Built by the host whenever the clips change; the engine asks it "how long since the last matching
 * event" for the tracker modulators and the tracker hits.
 */
export class TrackerSync {
  private readonly notes: { t: number; ch: number; inst: number }[] = [];
  private readonly patterns: number[] = [];
  private readonly cache = new Map<string, number[]>();
  /** the first module's channel count and instrument names, for menus */
  readonly channels: number = 0;
  readonly instruments: string[] = [];

  constructor(clips: readonly Clip[], dataOf: (assetId: string) => TrackerData | undefined) {
    for (const c of [...clips].sort((a, b) => a.start - b.start)) {
      const d = dataOf(c.assetId);
      if (!d) continue;
      if (!this.channels) Object.assign(this, { channels: d.channels, instruments: d.instruments });
      const inClip = (t: number) => t >= c.offset - 1e-6 && t < c.offset + c.duration;
      for (const e of d.notes) if (inClip(e.t)) this.notes.push({ t: c.start + e.t - c.offset, ch: e.ch, inst: e.inst });
      for (const t of d.patterns) if (inClip(t)) this.patterns.push(c.start + t - c.offset);
    }
    this.notes.sort((a, b) => a.t - b.t);
    this.patterns.sort((a, b) => a - b);
    const ch = new Map<number, number>();
    const inst = new Map<number, number>();
    for (const e of this.notes) ch.set(e.ch, (ch.get(e.ch) ?? 0) + 1), inst.set(e.inst, (inst.get(e.inst) ?? 0) + 1);
    this.channelsUsed = [...ch].sort((a, b) => a[0] - b[0]);
    this.instrumentsUsed = [...inst].filter(([i]) => i > 0).sort((a, b) => a[0] - b[0]);
  }
  /** [channel, note count] of the channels that play notes */
  readonly channelsUsed: [number, number][];
  /** [instrument, note count] of the instruments that play */
  readonly instrumentsUsed: [number, number][];

  get empty(): boolean {
    return !this.notes.length && !this.patterns.length;
  }

  /** Sorted song times of the events that match (chords on one row count once). */
  times(f: SyncFilter): number[] {
    const key = `${f.kind}:${f.channel ?? 0}:${f.instrument ?? 0}`;
    let out = this.cache.get(key);
    if (!out) {
      if (f.kind === 'pattern') out = this.patterns;
      else {
        out = [];
        for (const e of this.notes) {
          if (f.channel && e.ch !== f.channel) continue;
          if (f.instrument && e.inst !== f.instrument) continue;
          if (!out.length || e.t - out[out.length - 1] > 1e-4) out.push(e.t);
        }
      }
      this.cache.set(key, out);
    }
    return out;
  }

  /** Seconds since the last matching event at song time t (Infinity = none yet). */
  age(f: SyncFilter, t: number): number {
    const times = this.times(f);
    let lo = 0;
    let hi = times.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t + 1e-9) (found = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    return found < 0 ? Infinity : t - times[found];
  }
}
