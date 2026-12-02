// Offline video render: step the engine frame by frame at a fixed size/fps and encode with WebCodecs (mediabunny).
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_VERY_HIGH,
  WebMOutputFormat,
  type Quality,
} from 'mediabunny';
import { renderAudioMix } from '../../engine/audioRender';
import { productionEnd } from '../../engine/project';
import { analysis, canvas, engine, setExporting, transport } from '../runtime';
import { useEditor } from '../store/store';

export interface VideoOptions {
  width: number;
  height: number;
  fps: number;
  start: number;
  end: number;
  quality: 'high' | 'very high';
}

export interface VideoResult {
  blob: Blob;
  extension: 'mp4' | 'webm';
  codec: string;
}

/** Throws if WebCodecs can't encode at this size; picks MP4/H.264+AAC, else WebM/VP9+Opus. */
async function pickFormat(width: number, height: number, quality: Quality) {
  const avc = await getFirstEncodableVideoCodec(['avc'], { width, height, quality });
  if (avc) {
    const audio = await getFirstEncodableAudioCodec(['aac']);
    if (audio) return { format: new Mp4OutputFormat({ fastStart: 'in-memory' }), video: avc, audio, extension: 'mp4' as const };
  }
  const vp = await getFirstEncodableVideoCodec(['vp9', 'av1', 'vp8'], { width, height, quality });
  const audio = await getFirstEncodableAudioCodec(['opus', 'vorbis']);
  if (vp && audio) return { format: new WebMOutputFormat(), video: vp, audio, extension: 'webm' as const };
  throw new Error(`This browser can't encode video at ${width}×${height} (try a smaller size, or Chrome/Edge).`);
}

export async function renderVideo(opts: VideoOptions, onProgress: (done: number, total: number, phase: string) => void, signal: AbortSignal): Promise<VideoResult> {
  const project = useEditor.getState().project;
  const quality = opts.quality === 'very high' ? QUALITY_VERY_HIGH : QUALITY_HIGH;
  const fmt = await pickFormat(opts.width, opts.height, quality);
  await engine.prepare(); // physics engine loaded, so every frame is simulated
  const wasPlaying = transport.isPlaying;
  const resumeAt = transport.time();
  transport.pause();
  const [prevW, prevH] = [canvas.clientWidth, canvas.clientHeight];
  setExporting(true);
  // the export always renders through the scene cameras, never the editor's free view or gizmo previews
  const editorView = engine.editorView;
  engine.editorView = null;
  engine.paramOverrides.clear();
  // MIDI / OSC nodes play their recorded keys, as in the player
  const liveSignal = engine.liveSignal;
  engine.liveSignal = undefined;
  try {
    engine.setSize(opts.width, opts.height, 1);
    const output = new Output({ format: fmt.format, target: new BufferTarget() });
    const video = new CanvasSource(canvas, { codec: fmt.video, quality, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: opts.fps });
    const buffer = transport.audioBuffer;
    const audio = buffer ? new AudioBufferSource({ codec: fmt.audio, quality }) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();

    if (audio && buffer) {
      onProgress(0, 1, 'Mixing audio…');
      await audio.add(await renderAudioMix(buffer, project, analysis, opts.start, opts.end, opts.end >= productionEnd(project) - 1e-3));
      audio.close();
    }

    // pre-roll so feedback effects (trails, uPrev) have history when the range doesn't start at 0
    const preroll = Math.min(opts.start, 1);
    for (let t = opts.start - preroll; t < opts.start - 1e-6; t += 1 / opts.fps) engine.renderAt(t);

    const total = Math.max(1, Math.round((opts.end - opts.start) * opts.fps));
    for (let i = 0; i < total; i++) {
      if (signal.aborted) {
        await output.cancel();
        throw new DOMException('Render cancelled', 'AbortError');
      }
      engine.renderAt(opts.start + i / opts.fps);
      // capture immediately after drawing (same task), then wait for encoder backpressure
      await video.add(i / opts.fps, 1 / opts.fps);
      if (i % 10 === 0) onProgress(i, total, 'Rendering frames…');
    }
    video.close();
    onProgress(total, total, 'Finalising…');
    await output.finalize();
    const data = (output.target as BufferTarget).buffer!;
    return { blob: new Blob([data], { type: fmt.extension === 'mp4' ? 'video/mp4' : 'video/webm' }), extension: fmt.extension, codec: `${fmt.video} + ${fmt.audio}` };
  } finally {
    setExporting(false);
    engine.editorView = editorView;
    engine.liveSignal = liveSignal;
    engine.setSize(prevW || 640, prevH || 360, Math.min(window.devicePixelRatio, 2));
    transport.seek(resumeAt);
    if (wasPlaying) transport.play();
  }
}
