// Offline audio mixdown for video export: the soundtrack through the master Audio node's
// (automated / modulated) filters and volume, exactly as the live Transport plays it.
import { fftBands, type AnalysisSource } from './audio';
import { resolveParams } from './params';
import { MASTER_SCOPE, type Project } from './project';
import { beatAt } from './transport';

const CONTROL_RATE = 200; // automation steps per second

/** fadeTail: fade the last 0.4 s out (used when the export ends at the production end, so the music doesn't click off). */
export async function renderAudioMix(buffer: AudioBuffer, project: Project, analysis: AnalysisSource | null, start: number, end: number, fadeTail = false): Promise<AudioBuffer> {
  const sr = buffer.sampleRate;
  const length = Math.max(1, Math.ceil((end - start) * sr));
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, length, sr);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  const gain = ctx.createGain();
  src.connect(hp).connect(lp).connect(gain).connect(ctx.destination);

  const node = project.master.find((n) => n.type === 'audio');
  const steps = Math.ceil((end - start) * CONTROL_RATE);
  for (let i = 0; i <= steps; i++) {
    const lt = i / CONTROL_RATE;
    const t = start + lt;
    const p = node
      ? resolveParams(project, MASTER_SCOPE, node, t, { fft: fftBands(analysis, t), beat: beatAt(t, project.bpm, project.beatOffset), beatsPerBar: project.beatsPerBar })
      : {};
    const set = (param: AudioParam, v: number) => (i === 0 ? param.setValueAtTime(v, 0) : param.linearRampToValueAtTime(v, lt));
    const tail = fadeTail ? Math.min(1, Math.max(0, (end - t) / 0.4)) : 1;
    set(gain.gain, Math.max(0, p.volume?.[0] ?? 1) * tail);
    set(lp.frequency, Math.min(20000, Math.max(10, p.lowpass?.[0] ?? 20000)));
    set(hp.frequency, Math.min(20000, Math.max(10, p.highpass?.[0] ?? 20)));
    const q = p.resonance?.[0] ?? 0.7;
    set(lp.Q, q);
    set(hp.Q, q);
  }
  src.start(0, Math.max(0, start));
  return ctx.startRendering();
}
