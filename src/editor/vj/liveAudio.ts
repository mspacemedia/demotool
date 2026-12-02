// Live audio for VJ mode: an input device (line-in, audio interface, loopback, mic), an audio file, or the
// project's music, analysed in real time into the same values the engine uses everywhere: 4 FFT bands
// (same dB scale as the offline analysis), the Shadertoy audio texture, a level meter, and onsets for the
// beat tracker.
import { AUDIO_TEX_WIDTH, BANDS } from '../../engine/audio';
import { fluxToRaw, HitNormaliser, LISTEN_HZ, type Listen } from '../../engine/hits';
import { decodeMusic, isTrackerFile } from '../../engine/tracker';
import { BeatTracker } from './beatTracker';
import type { LiveAudioFrame } from './live';

export type SourceKind = 'none' | 'input' | 'file' | 'project';
export type { Listen } from '../../engine/hits';

/** Recent hit strengths for the beat scope (normalised 0..1, frame times). */
export interface HitHistory {
  t: Float64Array;
  v: Float32Array;
  head: number;
}

// AnalyserNode scales by 1/N and uses a Blackman window: a full-scale sine reads about -13.5 dB,
// where the offline analysis reads 0 dB. Shift so both map to the same 0..1 band values.
const ANALYSER_DB_OFFSET = 13.5;

export class LiveAudio {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  kind: SourceKind = 'none';
  label = '';
  readonly tracker = new BeatTracker();
  level = 0;
  /** what counts as a hit, and how strong it must be (0..1 of the recent loudest hit) to count */
  listen: Listen = 'kick';
  threshold = 0.35;
  readonly history: HitHistory = { t: new Float64Array(480), v: new Float32Array(480), head: 0 };
  private norm = new HitNormaliser();
  private lastAt = 0;
  private armed = true;
  /** clock time of the last hit above the threshold */
  lastHitAt = -Infinity;
  private node: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private media: HTMLAudioElement | null = null;
  private freq = new Float32Array(1024);
  private prevMag = new Float32Array(1024);
  private bytesF = new Uint8Array(1024);
  private bytesT = new Uint8Array(2048);
  private tex = new Uint8Array(AUDIO_TEX_WIDTH * 2);

  private ensure(): { ctx: AudioContext; analyser: AnalyserNode } {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.2;
      this.analyser.minDecibels = -100;
      this.analyser.maxDecibels = -30;
    }
    void this.ctx.resume();
    return { ctx: this.ctx, analyser: this.analyser! };
  }

  /** Audio input devices (labels appear after permission has been granted once). */
  static async devices(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  }

  /** Line-in / interface / loopback: raw signal (no echo cancelling, noise suppression or auto gain). */
  async startInput(deviceId?: string): Promise<void> {
    this.stop();
    const { ctx, analyser } = this.ensure();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
    });
    const src = ctx.createMediaStreamSource(this.stream);
    src.connect(analyser); // analysed only: never routed to the speakers (no feedback)
    this.node = src;
    this.kind = 'input';
    this.label = this.stream.getAudioTracks()[0]?.label || 'Audio input';
    this.tracker.reset();
  }

  /** A music file, played out loud and looped (for rehearsing without a DJ). */
  async startFile(file: Blob, name: string): Promise<void> {
    this.stop();
    const { ctx, analyser } = this.ensure();
    // a tracker module has no <audio> codec: render it, then loop it like the project's music
    if (isTrackerFile(name)) {
      this.startBuffer(await decodeMusic(ctx, name, await file.arrayBuffer()), name);
      this.kind = 'file';
      return;
    }
    const el = new Audio(URL.createObjectURL(file));
    el.loop = true;
    const src = ctx.createMediaElementSource(el);
    src.connect(analyser);
    src.connect(ctx.destination);
    await el.play();
    this.media = el;
    this.node = src;
    this.kind = 'file';
    this.label = name;
    this.tracker.reset();
  }

  /** The project's soundtrack, looped. */
  startBuffer(buffer: AudioBuffer, name: string): void {
    this.stop();
    const { ctx, analyser } = this.ensure();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(analyser);
    src.connect(ctx.destination);
    src.start();
    this.node = src;
    this.kind = 'project';
    this.label = name;
    this.tracker.reset();
  }

  stop(): void {
    if (this.node instanceof AudioBufferSourceNode) {
      try {
        this.node.stop();
      } catch {
        // already stopped
      }
    }
    this.node?.disconnect();
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.media) {
      this.media.pause();
      URL.revokeObjectURL(this.media.src);
      this.media = null;
    }
    this.kind = 'none';
    this.label = '';
    this.level = 0;
  }

  /** Analyse the current audio; also feeds the beat tracker (call once per frame). */
  frame(now: number): LiveAudioFrame {
    const a = this.analyser;
    if (!a || this.kind === 'none') return { fft: [0, 0, 0, 0], tex: null, lastHit: -Infinity };
    a.getFloatFrequencyData(this.freq);
    a.getByteFrequencyData(this.bytesF);
    a.getByteTimeDomainData(this.bytesT);
    const sr = this.ctx!.sampleRate;
    const binHz = sr / a.fftSize;

    // 4 bands: mean linear magnitude per band -> dB -> 0..1 (same mapping as the offline fftBands)
    const fft = BANDS.map(([lo, hi]) => {
      const b0 = Math.max(1, Math.floor(lo / binHz));
      const b1 = Math.min(this.freq.length - 1, Math.ceil(hi / binHz));
      let sum = 0;
      for (let b = b0; b <= b1; b++) sum += Math.pow(10, this.freq[b] / 20);
      const db = 20 * Math.log10(sum / Math.max(1, b1 - b0 + 1) + 1e-12) + ANALYSER_DB_OFFSET;
      return Math.min(1, Math.max(0, (db + 60) / 60));
    }) as [number, number, number, number];

    // hit strength: positive spectral change in the chosen range, normalised to the recent loudest hit
    // (so the threshold doesn't depend on the input level); only hits above the threshold feed the tracker
    const [lo, hi] = LISTEN_HZ[this.listen];
    let flux = 0;
    const b0 = Math.max(1, Math.floor(lo / binHz));
    const b1 = Math.min(this.freq.length - 1, Math.ceil(hi / binHz));
    for (let b = 1; b < this.freq.length; b++) {
      const m = Math.pow(10, this.freq[b] / 20);
      if (b >= b0 && b <= b1) {
        const d = m - this.prevMag[b];
        if (d > 0) flux += d;
      }
      this.prevMag[b] = m;
    }
    const dt = this.lastAt ? Math.min(0.2, now - this.lastAt) : 1 / 60;
    this.lastAt = now;
    const norm = this.norm.next(fluxToRaw(flux * 1000), dt);
    this.tracker.feed(now, norm >= this.threshold ? norm : 0);
    // a live hit = crossing the threshold upwards (re-armed once it falls back below half of it)
    if (this.armed && norm >= this.threshold && now - this.lastHitAt > 0.09) {
      this.lastHitAt = now;
      this.armed = false;
    } else if (norm < this.threshold * 0.5) this.armed = true;
    const h = this.history;
    h.head = (h.head + 1) % h.t.length;
    h.t[h.head] = now;
    h.v[h.head] = norm;

    // Shadertoy audio texture: spectrum row + waveform row (the middle 512 samples)
    const W = AUDIO_TEX_WIDTH;
    this.tex.set(this.bytesF.subarray(0, W), 0);
    const off = (this.bytesT.length - W) >> 1;
    this.tex.set(this.bytesT.subarray(off, off + W), W);

    let rms = 0;
    for (let i = 0; i < this.bytesT.length; i++) {
      const v = (this.bytesT[i] - 128) / 128;
      rms += v * v;
    }
    this.level = Math.sqrt(rms / this.bytesT.length);
    return { fft, tex: this.tex, lastHit: this.lastHitAt };
  }
}
