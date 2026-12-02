// Playback clock. When audio is loaded, the AudioContext is the master clock so visuals stay in sync.

export class Transport {
  readonly ctx: AudioContext;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode;
  private lowpass: BiquadFilterNode;
  private highpass: BiquadFilterNode;
  /** first node of the FX chain; sources connect here */
  private input: AudioNode;
  private playing = false;
  /** song time at the moment playback (re)started */
  private offset = 0;
  /** clock reading at the moment playback (re)started */
  private startedAt = 0;
  duration = 60;
  loop = true;

  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? new AudioContext();
    // source -> highpass -> lowpass -> gain -> out (all automatable via setFx)
    this.highpass = this.ctx.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.highpass.frequency.value = 20;
    this.lowpass = this.ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.frequency.value = 20000;
    this.gain = this.ctx.createGain();
    this.highpass.connect(this.lowpass).connect(this.gain).connect(this.ctx.destination);
    this.input = this.highpass;
  }

  /** Apply resolved Audio-node params; smoothed so per-frame updates don't click. */
  setFx(p: { volume?: number[]; lowpass?: number[]; highpass?: number[]; resonance?: number[] }): void {
    const now = this.ctx.currentTime;
    const tc = 0.015;
    if (p.volume) this.gain.gain.setTargetAtTime(Math.max(0, p.volume[0]), now, tc);
    if (p.lowpass) this.lowpass.frequency.setTargetAtTime(Math.min(20000, Math.max(10, p.lowpass[0])), now, tc);
    if (p.highpass) this.highpass.frequency.setTargetAtTime(Math.min(20000, Math.max(10, p.highpass[0])), now, tc);
    if (p.resonance) {
      this.lowpass.Q.setTargetAtTime(p.resonance[0], now, tc);
      this.highpass.Q.setTargetAtTime(p.resonance[0], now, tc);
    }
  }

  setBuffer(buffer: AudioBuffer | null): void {
    const t = this.time();
    const wasPlaying = this.playing;
    this.pause();
    this.buffer = buffer;
    if (buffer) this.duration = buffer.duration;
    this.seek(Math.min(t, this.duration));
    if (wasPlaying) this.play();
  }

  get audioBuffer(): AudioBuffer | null {
    return this.buffer;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  set volume(v: number) {
    this.gain.gain.value = v;
  }

  private clock(): number {
    return this.buffer ? this.ctx.currentTime : performance.now() / 1000;
  }

  /** Position from the clock, with no side effects (safe to call from pause/seek). */
  private rawTime(): number {
    return this.playing ? this.offset + (this.clock() - this.startedAt) : this.offset;
  }

  /** Stop the audio source without touching the position. */
  private stopSource(): void {
    if (!this.source) return;
    const s = this.source;
    this.source = null;
    s.onended = null;
    s.stop();
    s.disconnect();
  }

  time(): number {
    const t = this.rawTime();
    if (!this.playing || t < this.duration) return t;
    // reached the end: loop back to 0, or stop at the end
    this.playing = false;
    this.stopSource();
    if (this.loop) {
      this.offset = 0;
      this.play();
      return 0;
    }
    this.offset = this.duration;
    return this.duration;
  }

  play(): void {
    if (this.playing) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.offset >= this.duration) this.offset = 0;
    if (this.buffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffer;
      src.connect(this.input);
      src.onended = () => {
        if (this.source === src && this.playing) {
          this.playing = false;
          this.source = null;
          this.offset = this.loop ? 0 : this.duration;
          if (this.loop) this.play();
        }
      };
      src.start(0, this.offset);
      this.source = src;
    }
    this.startedAt = this.clock();
    this.playing = true;
  }

  pause(): void {
    if (!this.playing) return;
    // rawTime, not time(): time() may itself stop/loop at the end, which recursed back into pause()
    this.offset = Math.max(0, Math.min(this.rawTime(), this.duration));
    this.playing = false;
    this.stopSource();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.offset = Math.max(0, Math.min(t, this.duration));
    if (wasPlaying) this.play();
  }
}

/** Song position in beats; beat 0 is the downbeat at `offset` seconds. */
export const beatAt = (t: number, bpm: number, offset = 0) => ((t - offset) * bpm) / 60;
export const timeOfBeat = (beat: number, bpm: number, offset = 0) => (beat * 60) / bpm + offset;
/** Snap a time to the nearest 1/`division` beat of the grid. */
export const snapToBeat = (t: number, bpm: number, offset = 0, division = 1) =>
  timeOfBeat(Math.round(beatAt(t, bpm, offset) * division) / division, bpm, offset);
