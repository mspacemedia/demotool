// Standalone demo player: engine + embedded project/assets, no editor.
import { analysisFrom } from '../engine/audio';
import { audioEnd, playbackClips, renderAudioTimeline, renderStems } from '../engine/audioMix';
import { Engine } from '../engine/engine';
import { DEFAULT_HITS, hitStrength, hitTimes } from '../engine/hits';
import { decodeImage, parseModel } from '../engine/loaders';
import { setRapierLoader } from '../engine/physics/rapier';
import { setRapier2DLoader } from '../engine/physics/rapier2d';
import { decodeMusic, moduleInfo, setOpenmptLoader, TrackerSync } from '../engine/tracker';
import { resolveParams } from '../engine/params';
import { MASTER_SCOPE, migrateProject, productionEnd, type AssetRef } from '../engine/project';
import { Transport } from '../engine/transport';

interface EmbeddedAsset {
  ref: AssetRef;
  b64: string;
}
interface DemoData {
  project: unknown;
  assets: EmbeddedAsset[];
}

// physics engine: the exporter embeds Rapier's module source only when the demo uses physics
setRapierLoader(async () => {
  const src = document.getElementById('demo-rapier')?.textContent;
  if (!src) throw new Error('This demo uses physics, but the physics engine is not embedded in the file');
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  try {
    return await import(/* @vite-ignore */ url);
  } finally {
    URL.revokeObjectURL(url);
  }
});

// 2D physics engine, likewise embedded only when the demo has a Physics 2D node
setRapier2DLoader(async () => {
  const src = document.getElementById('demo-rapier2d')?.textContent;
  if (!src) throw new Error('This demo uses 2D physics, but the 2D physics engine is not embedded in the file');
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  try {
    return await import(/* @vite-ignore */ url);
  } finally {
    URL.revokeObjectURL(url);
  }
});

// tracker player (libopenmpt): embedded, base64, only when the music includes a .mod / .xm / .s3m / .it
setOpenmptLoader(async () => {
  const b64 = document.getElementById('demo-openmpt')?.textContent;
  if (!b64) throw new Error('This demo plays a tracker module, but the tracker player is not embedded in the file');
  const url = URL.createObjectURL(await (await fetch(`data:text/javascript;base64,${b64.trim()}`)).blob());
  try {
    return (await import(/* @vite-ignore */ url)).default();
  } finally {
    URL.revokeObjectURL(url);
  }
});

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const overlay = $('overlay');
const startBtn = $<HTMLButtonElement>('start');
const bar = $('bar').firstElementChild as HTMLElement;

async function main() {
  const raw = $('demo-data').textContent ?? '';
  if (raw.includes('__DEMO_DATA__')) {
    startBtn.textContent = 'No demo embedded (this is the player template)';
    return;
  }
  const data = JSON.parse(raw) as DemoData;
  const project = migrateProject(data.project);
  document.title = project.meta.title || 'demo';
  $('title').textContent = project.meta.title || 'demo';
  $('by').textContent = project.meta.author ? `by ${project.meta.author}` : '';

  const canvas = $<HTMLCanvasElement>('c');
  const engine = new Engine(canvas);
  const transport = new Transport();
  transport.loop = false;
  const resize = () => engine.setSize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2));
  addEventListener('resize', resize);
  resize();
  engine.setProject(project);

  // decode embedded assets
  const audioBuffers = new Map<string, AudioBuffer>();
  let done = 0;
  const total = data.assets.length || 1;
  await Promise.all(
    data.assets.map(async ({ ref, b64 }) => {
      const blob = await (await fetch(`data:${ref.mime || 'application/octet-stream'};base64,${b64}`)).blob();
      if (ref.kind === 'image') engine.setImage(ref.id, await decodeImage(ref.name, blob));
      else if (ref.kind === 'model') engine.setModel(ref.id, await parseModel(ref.name, await blob.arrayBuffer()));
      else if (ref.kind === 'font') engine.setFont(ref.id, await blob.arrayBuffer());
      else if (ref.kind === 'audio') audioBuffers.set(ref.id, await decodeMusic(transport.ctx, ref.name, await blob.arrayBuffer()));
      bar.style.width = `${(++done / total) * 100}%`;
    }),
  );
  // the same layered-audio mix as the editor
  if (project.audioClips.length) {
    const length = Math.max(project.duration, audioEnd(project.audioClips));
    const mix = await renderAudioTimeline(playbackClips(project.audioClips), audioBuffers, length, transport.ctx.sampleRate);
    engine.setStems(await renderStems(project.audioClips, audioBuffers, length, transport.ctx.sampleRate));
    const src = analysisFrom(mix);
    const samples = src.samples;
    engine.setAudio(src);
    const h = { ...DEFAULT_HITS, ...project.hits };
    const sync = new TrackerSync(project.audioClips, (id) => moduleInfo.get(audioBuffers.get(id)!)?.tracker);
    engine.setTracker(sync);
    engine.setHits(
      h.source === 'tracker' && !sync.empty
        ? sync.times({ kind: 'note', channel: h.channel, instrument: h.instrument })
        : hitTimes(hitStrength(samples, mix.sampleRate, h.listen), h.threshold),
    );
    transport.setBuffer(mix);
  }
  // the demo ends with its last clip, even if the music is longer
  const end = productionEnd(project);
  transport.duration = end;

  const audioNode = project.master.find((n) => n.type === 'audio');
  let ended = false;
  const frame = () => {
    const t = transport.time();
    const f = engine.renderAt(t);
    const fx = audioNode ? resolveParams(project, MASTER_SCOPE, audioNode, t, { fft: f.fft, beat: f.beat, beatsPerBar: project.beatsPerBar, hitAge: f.hitAge, trackerAge: f.trackerAge }) : {};
    // short fade so the music doesn't click off at the end
    const tail = Math.min(1, Math.max(0, (end - t) / 0.4));
    transport.setFx({ ...fx, volume: [(fx.volume?.[0] ?? 1) * tail] });
    if (!transport.isPlaying && t >= end - 1e-3 && !ended) {
      ended = true;
      startBtn.textContent = '▶ Watch again';
      overlay.classList.remove('hidden');
      if (document.fullscreenElement) void document.exitFullscreen();
    }
    requestAnimationFrame(frame);
  };
  await engine.prepare();
  // draw every scene once before playback (shaders, images, geometry, physics...), so no transition stalls on its first frame
  startBtn.textContent = 'Preparing…';
  while (engine.warmUp()) await new Promise(requestAnimationFrame);
  engine.renderAt(0);
  requestAnimationFrame(frame);

  startBtn.disabled = false;
  startBtn.textContent = '▶ Start';
  const start = () => {
    if ($<HTMLInputElement>('fs').checked && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
    overlay.classList.add('hidden');
    ended = false;
    transport.seek(0);
    transport.play();
  };
  startBtn.onclick = start;
  addEventListener('keydown', (e) => {
    if (e.code === 'Space' && overlay.classList.contains('hidden')) {
      e.preventDefault();
      transport.toggle();
    } else if (e.code === 'KeyF') {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.();
    }
  });
}

main().catch((err) => {
  console.error(err);
  startBtn.textContent = `Error: ${(err as Error).message}`;
});
