// The fullscreen VJ output window (opened from VJ mode as ?vjout=1). It runs its own engine at full
// resolution and renders the program from the live state + audio the editor window broadcasts; it never
// touches the editor's store or autosave. Assets are read from the same IndexedDB as the editor.
import { Engine } from '../../engine/engine';
import type { Project } from '../../engine/project';
import { AssetLoader } from '../io/assetLoader';
import { applyOverrides, nowSec, programFrame, SILENT, VJ_CHANNEL, type LiveAudioFrame, type LiveState, type VJMessage } from './live';

export function startOutput(): void {
  document.title = 'demotool · output';
  document.body.innerHTML = '';
  Object.assign(document.body.style, { margin: '0', background: '#000', overflow: 'hidden', cursor: 'none' });
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', display: 'block' });
  document.body.appendChild(canvas);
  const hint = document.createElement('div');
  hint.textContent = 'VJ output · drag this window to the projector, then double-click (or press F) for fullscreen';
  Object.assign(hint.style, {
    position: 'fixed', left: '50%', top: '16px', transform: 'translateX(-50%)', padding: '8px 14px', borderRadius: '6px',
    background: 'rgba(0,0,0,0.7)', color: '#fff', font: '13px system-ui, sans-serif', transition: 'opacity 0.4s', pointerEvents: 'none',
  });
  document.body.appendChild(hint);

  const engine = new Engine(canvas);
  const assets = new AssetLoader(engine);
  const resize = () => engine.setSize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, 2));
  resize();
  window.addEventListener('resize', resize);

  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  window.addEventListener('dblclick', fullscreen);
  window.addEventListener('keydown', (e) => e.code === 'KeyF' && fullscreen());
  // the hint and cursor show while the mouse moves, then hide
  let idle: ReturnType<typeof setTimeout> | null = null;
  const wake = () => {
    hint.style.opacity = document.fullscreenElement ? '0' : '1';
    document.body.style.cursor = 'default';
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      hint.style.opacity = '0';
      document.body.style.cursor = 'none';
    }, 2500);
  };
  window.addEventListener('mousemove', wake);
  document.addEventListener('fullscreenchange', wake);
  wake();

  let project: Project | null = null;
  let state: LiveState | null = null;
  let audio: LiveAudioFrame = SILENT;
  let fade = 0;
  const ch = new BroadcastChannel(VJ_CHANNEL);
  ch.onmessage = (e: MessageEvent<VJMessage>) => {
    const m = e.data;
    if (m.type === 'project') {
      project = m.project;
      engine.setProject(m.project);
      assets.sync(m.project.assets);
    } else if (m.type === 'state') {
      state = m.state;
      applyOverrides(engine, m.state.overrides ?? {});
    }
    else if (m.type === 'audio') (audio = m.audio), (fade = m.fade);
  };
  ch.postMessage({ type: 'hello' } satisfies VJMessage);
  window.addEventListener('beforeunload', () => ch.postMessage({ type: 'bye' } satisfies VJMessage));

  const loop = () => {
    if (project && state) {
      engine.warmUp(); // scenes not launched yet: ready before their first cue
      engine.renderLive(programFrame(project, state, nowSec(), audio, fade));
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  // expose for debugging / tests
  (window as unknown as { __vjOutput: unknown }).__vjOutput = { engine, get state() { return state; }, get project() { return project; } };
}
