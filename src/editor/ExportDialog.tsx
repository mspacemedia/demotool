import { useRef, useState } from 'react';
import { productionEnd } from '../engine/project';
import { formatBytes } from './io/assets';
import { exportExe } from './export/exe';
import { exportHtml, usedAssets } from './export/html';
import { renderVideo } from './export/video';
import { formatTime } from './hooks';
import { useEditor } from './store/store';
import { Modal } from './ui/Modal';

const SIZES: { label: string; w: number; h: number }[] = [
  { label: '1280 × 720 (720p)', w: 1280, h: 720 },
  { label: '1920 × 1080 (1080p)', w: 1920, h: 1080 },
  { label: '2560 × 1440 (1440p)', w: 2560, h: 1440 },
  { label: '3840 × 2160 (4K)', w: 3840, h: 2160 },
  { label: '1080 × 1080 (square)', w: 1080, h: 1080 },
  { label: '1080 × 1920 (vertical)', w: 1080, h: 1920 },
];

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'demo';
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const [tab, setTab] = useState<'video' | 'html' | 'exe'>('video');
  const [size, setSize] = useState(1);
  const [fps, setFps] = useState(60);
  const [quality, setQuality] = useState<'high' | 'very high'>('high');
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(productionEnd(project));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; phase: string; startedAt: number } | null>(null);
  const [result, setResult] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [errorStack, setErrorStack] = useState<string>('');
  const fail = (err: unknown, where: string) => {
    const e = err as Error;
    console.error(`Export (${where}) failed:`, e);
    setError(`${where}: ${e.message}`);
    setErrorStack(String(e.stack ?? ''));
  };
  const abort = useRef<AbortController | null>(null);
  const phase = useRef('');
  const name = slug(project.meta.title);

  const runVideo = async () => {
    setBusy(true);
    setError('');
    setErrorStack('');
    phase.current = '';
    setResult('');
    abort.current = new AbortController();
    const startedAt = performance.now();
    try {
      const s = SIZES[size];
      const r = await renderVideo(
        { width: s.w, height: s.h, fps, start: Math.max(0, start), end: Math.min(project.duration, Math.max(start + 0.1, end)), quality },
        (done, total, ph) => {
          phase.current = `${ph} (frame ${done}/${total})`;
          setProgress({ done, total, phase: ph, startedAt });
        },
        abort.current.signal,
      );
      download(r.blob, `${name}.${r.extension}`);
      setResult(`Saved ${name}.${r.extension}: ${formatBytes(r.blob.size)}, ${r.codec}, rendered in ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') fail(err, phase.current || 'video setup');
      else setResult('Cancelled.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const runExe = async () => {
    setBusy(true);
    setError('');
    setErrorStack('');
    phase.current = '';
    setResult('');
    try {
      const r = await exportExe((msg) => setProgress({ done: 0, total: 1, phase: msg, startedAt: performance.now() }));
      download(r.blob, `${name}.exe`);
      setResult(`Saved ${name}.exe (${formatBytes(r.bytes)}). Double-click to run fullscreen; Esc quits, F11 toggles fullscreen.${r.missing.length ? ` Missing asset bytes: ${r.missing.join(', ')}` : ''}`);
    } catch (err) {
      fail(err, 'EXE');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const runHtml = async () => {
    setBusy(true);
    setError('');
    setErrorStack('');
    phase.current = '';
    setResult('');
    try {
      const r = await exportHtml((msg) => setProgress({ done: 0, total: 1, phase: msg, startedAt: performance.now() }));
      download(r.blob, `${name}.html`);
      setResult(`Saved ${name}.html (${formatBytes(r.bytes)}). Open it in any browser, works offline.${r.missing.length ? ` Missing asset bytes: ${r.missing.join(', ')}` : ''}`);
    } catch (err) {
      fail(err, 'HTML');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const pct = progress && progress.total ? progress.done / progress.total : 0;
  const elapsed = progress ? (performance.now() - progress.startedAt) / 1000 : 0;
  const eta = pct > 0.02 ? elapsed / pct - elapsed : 0;
  const frames = Math.round((Math.max(0, end - start)) * fps);
  const embed = usedAssets(project);

  return (
    <Modal onClose={() => !busy && onClose()} closeOnBackdrop={!busy} closeOnEscape={!busy}>
        <div className="modal-head">
          <button className={tab === 'video' ? 'on' : ''} disabled={busy} onClick={() => setTab('video')}>
            🎞 Render video
          </button>
          <button className={tab === 'html' ? 'on' : ''} disabled={busy} onClick={() => setTab('html')}>
            ⧉ HTML player
          </button>
          <button className={tab === 'exe' ? 'on' : ''} disabled={busy} onClick={() => setTab('exe')}>
            🖥 Windows .exe
          </button>
          <span className="spacer" />
          <button className="x" aria-label="Close" title="Close (Esc)" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>

        {tab === 'video' ? (
          <div className="form">
            <label>Size</label>
            <select value={size} disabled={busy} onChange={(e) => setSize(Number(e.target.value))}>
              {SIZES.map((s, i) => (
                <option key={i} value={i}>
                  {s.label}
                </option>
              ))}
            </select>
            <label>Frame rate</label>
            <select value={fps} disabled={busy} onChange={(e) => setFps(Number(e.target.value))}>
              {[24, 25, 30, 50, 60].map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </select>
            <label>Quality</label>
            <select value={quality} disabled={busy} onChange={(e) => setQuality(e.target.value as 'high' | 'very high')}>
              <option value="high">High</option>
              <option value="very high">Very high (bigger file)</option>
            </select>
            <label>Range</label>
            <span>
              <input type="number" min={0} step={0.5} value={start} disabled={busy} onChange={(e) => setStart(Number(e.target.value))} /> →{' '}
              <input type="number" min={0} step={0.5} value={Number(end.toFixed(2))} disabled={busy} onChange={(e) => setEnd(Number(e.target.value))} /> s{' '}
              <button className="small-btn" disabled={busy} onClick={() => (setStart(0), setEnd(productionEnd(project)))}>
                all
              </button>
            </span>
            <label />
            <span className="muted small">
              {formatTime(Math.max(0, end - start))} · {frames.toLocaleString()} frames. Frames are rendered one by one, so the video is smooth whatever your GPU speed. MP4 (H.264 + AAC), or WebM if unavailable.
            </span>
          </div>
        ) : (
          <div className="form">
            <label>Contains</label>
            <span className="small">
              Engine + project + {embed.length} asset{embed.length === 1 ? '' : 's'} ({formatBytes(embed.reduce((n, a) => n + a.size, 0))}){embed.length ? `: ${embed.map((a) => a.name).join(', ')}` : ''}
            </span>
            <label />
            <span className="muted small">
              {tab === 'exe'
                ? 'One Windows .exe (about 0.5 MB plus the HTML player and your assets). It opens fullscreen using the Edge WebView2 built into Windows 10/11: no install and no browser window. Esc quits, F11 toggles fullscreen, Space pauses. It is unsigned, so Windows SmartScreen may ask "Run anyway" the first time.'
                : 'One .html file that runs offline in any modern browser: start screen, fullscreen, music in sync. Space pauses, F toggles fullscreen.'}
            </span>
          </div>
        )}

        {progress && (
          <div className="progress">
            <div className="bar">
              <i style={{ width: `${(pct * 100).toFixed(1)}%` }} />
            </div>
            <span className="small">
              {progress.phase} {progress.total > 1 ? `${progress.done}/${progress.total}` : ''} {eta > 1 ? `· ~${Math.ceil(eta)} s left` : ''}
            </span>
          </div>
        )}
        {error && <p className="err small">✖ {error}</p>}
        {errorStack && (
          <details className="small">
            <summary>Details (copy this into the chat)</summary>
            <pre className="stack">{errorStack.split('\n').slice(0, 14).join('\n')}</pre>
          </details>
        )}
        {result && <p className="ok small">{result}</p>}

        <div className="modal-foot">
          {busy && tab === 'video' && <button onClick={() => abort.current?.abort()}>Cancel</button>}
          <button className="primary" disabled={busy} onClick={tab === 'video' ? runVideo : tab === 'exe' ? runExe : runHtml}>
            {tab === 'video' ? 'Render video' : tab === 'exe' ? 'Export .exe' : 'Export HTML'}
          </button>
        </div>
    </Modal>
  );
}
