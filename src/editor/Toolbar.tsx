import { useEffect, useReducer, useRef, useState } from 'react';
import { ExportDialog } from './ExportDialog';
import { ViewMenu } from './ViewMenu';
import { KeyframeButtons } from './KeyframeButtons';
import { tapTempo } from '../engine/beat';
import { MUSIC_ACCEPT } from '../engine/tracker';
import { beatAt } from '../engine/transport';
import { formatTime, useTransport } from './hooks';
import { FileMenu } from './FileMenu';
import { HelpMenu } from './ShortcutsOverlay';
import { saveState } from './io/persist';
import { openStartScreen } from './start/startState';
import { audioStatus, detectTempo, lastDetection, loadAudioFile, transport } from './runtime';
import { useEditor } from './store/store';
import { useView } from './store/view';
import { useVJ } from './vj/vjStore';

function useExternal(listeners: Set<() => void>) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    listeners.add(force);
    return () => void listeners.delete(force);
  }, [listeners]);
}

const SAVE_TEXT: Record<string, string> = { saved: 'Saved', pending: 'Saving…', error: 'Autosave failed' };

/** Project name (editable) with its save state: kept in the browser, and whether its file is up to date. */
function ProjectTitle() {
  const title = useEditor((s) => s.project.meta.title);
  const { status, fileName, fileDirty } = saveState;
  const where = fileName ? `${fileName}${fileDirty ? ' (changed since you last saved it: Ctrl+S)' : ''}` : 'not saved to a file yet (Ctrl+S)';
  return (
    <div className="project-name" title={`Kept in this browser automatically. File: ${where}`}>
      <input aria-label="Project title" value={title} onChange={(e) => useEditor.getState().setMeta({ title: e.target.value })} spellCheck={false} />
      {fileDirty && (
        <span className="dirty-dot" aria-label="Changed since the file was saved">
          •
        </span>
      )}
      <span className={`save-state ${status}`}>{SAVE_TEXT[status]}</span>
    </div>
  );
}

export function Toolbar() {
  const { t, playing } = useTransport(20);
  const [exportOpen, setExportOpen] = useState(false);
  const project = useEditor((s) => s.project);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const { setBeat, undo, redo } = useEditor.getState();
  const metronome = useView((s) => s.metronome);
  const mode = useVJ((s) => s.mode);
  const follow = useView((s) => s.follow);
  useExternal(saveState.listeners);
  useExternal(audioStatus.listeners);
  const audioInput = useRef<HTMLInputElement>(null);
  const taps = useRef<number[]>([]);

  const { bpm, beatOffset, beatsPerBar } = project;
  const beat = beatAt(t, bpm, beatOffset);
  const bar = Math.floor(beat / beatsPerBar) + 1;
  const beatInBar = Math.floor(((beat % beatsPerBar) + beatsPerBar) % beatsPerBar) + 1;

  const tap = () => {
    const now = performance.now() / 1000;
    if (taps.current.length && now - taps.current[taps.current.length - 1] > 2) taps.current = [];
    taps.current = [...taps.current.slice(-11), now];
    const b = tapTempo(taps.current);
    if (b) setBeat({ bpm: b });
  };
  const detect = async () => {
    const res = await detectTempo();
    if (res) {
      lastDetection.result = res;
      setBeat({ bpm: res.bpm, beatOffset: res.offset });
    }
  };
  const det = lastDetection.result;

  return (
    <header className={`toolbar ${mode}`}>
      <button className="logo" title="Home: recent projects, starters, the demo and the tour" onClick={openStartScreen}>
        ▚ demotool
      </button>
      <div className="mode-switch" title="Create: build scenes on a timeline · VJ: play scenes live to a DJ, on a second screen">
        <button className={mode === 'create' ? 'on' : ''} onClick={() => useVJ.getState().setMode('create')}>
          Create
        </button>
        <button className={mode === 'vj' ? 'on' : ''} onClick={() => useVJ.getState().setMode('vj')}>
          VJ
        </button>
      </div>
      <div className="group" data-tour="file">
        <FileMenu />
        <ViewMenu disabled={mode === 'vj'} />
        <HelpMenu />
      </div>
      <ProjectTitle />
      <div className="group">
        <button disabled={!canUndo} title="Undo (Ctrl+Z)" onClick={undo}>
          ↶
        </button>
        <button disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" onClick={redo}>
          ↷
        </button>
      </div>
      <div className="group transport">
        <button title="Go to start (Home)" onClick={() => transport.seek(0)}>
          ⏮
        </button>
        <button className="play" title="Play / pause (Space)" onClick={() => transport.toggle()}>
          {playing ? '⏸' : '▶'}
        </button>
        {mode === 'create' && <KeyframeButtons />}
        <span className="clock">{formatTime(t)}</span>
        <span className="clock beat" title="bar.beat">
          {bar}.{beatInBar}
        </span>
        <button className={follow ? 'on' : ''} title="Follow playhead" onClick={() => useView.getState().set({ follow: !follow })}>
          ⇥
        </button>
      </div>
      <div className="group beatgrid">
        <label title="Tempo">
          BPM
          <input type="number" min={20} max={400} step={0.01} value={bpm} onChange={(e) => setBeat({ bpm: Number(e.target.value) || 120 })} />
        </label>
        <label title="Time of a downbeat (bar 1). The grid, uBeat and snapping are anchored here.">
          Offset
          <input type="number" step={0.001} value={Number(beatOffset.toFixed(3))} onChange={(e) => setBeat({ beatOffset: Number(e.target.value) || 0 })} />
        </label>
        <button title="Half the tempo (elements fire every other beat)" onClick={() => setBeat({ bpm: Math.round((bpm / 2) * 100) / 100 })}>
          ÷2
        </button>
        <button title="Double the tempo" onClick={() => setBeat({ bpm: Math.round(bpm * 200) / 100 })}>
          ×2
        </button>
        <button title="Nudge grid earlier 10 ms" onClick={() => setBeat({ beatOffset: beatOffset - 0.01 })}>
          ‹
        </button>
        <button title="Nudge grid later 10 ms" onClick={() => setBeat({ beatOffset: beatOffset + 0.01 })}>
          ›
        </button>
        <button title="Put a downbeat at the playhead" onClick={() => setBeat({ beatOffset: transport.time() })}>
          ⤓ here
        </button>
        <label title="Beats per bar">
          /
          <input className="narrow" type="number" min={1} max={16} value={beatsPerBar} onChange={(e) => setBeat({ beatsPerBar: Number(e.target.value) || 4 })} />
        </label>
        <button title="Tap along to set the tempo" onClick={tap}>
          Tap
        </button>
        <button disabled={!project.audioClips.length || audioStatus.busy} title="Detect tempo and downbeat from the music" onClick={detect}>
          Detect
        </button>
        <button className={metronome ? 'on' : ''} title="Metronome click (check the grid against the music)" onClick={() => useView.getState().set({ metronome: !metronome })}>
          ♩
        </button>
        {det && (
          <span className="muted small" title={`raw ${det.rawBpm.toFixed(2)} BPM`}>
            detected {det.bpm} · {(det.confidence * 100).toFixed(0)}%
          </span>
        )}
      </div>
      <div className="spacer" />
      {audioStatus.message && <span className="muted small">{audioStatus.message}</span>}
      <input ref={audioInput} type="file" accept={MUSIC_ACCEPT} hidden onChange={(e) => e.target.files?.[0] && loadAudioFile(e.target.files[0])} />
      <button data-tour="music" onClick={() => audioInput.current?.click()} title={project.audioClips.length ? 'Add another audio file at the playhead (on a free audio track)' : 'Load a soundtrack. The tempo is detected automatically.'}>
        ♫ {project.audioClips.length ? `+ Audio (${project.audioClips.length} clip${project.audioClips.length === 1 ? '' : 's'})` : 'Load music'}
      </button>
      <button className="primary" data-tour="export" onClick={() => setExportOpen(true)} title="Render a video or export a standalone HTML player">
        ⇪ Export
      </button>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </header>
  );
}
