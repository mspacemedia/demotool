import { DockviewReact, themeAbyss, type DockviewReadyEvent, type IDockviewPanelProps } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { useEffect } from 'react';
import { Assets } from './panels/Assets';
import { CurveEditor } from './panels/CurveEditor';
import { Inspector } from './panels/Inspector';
import { NodeGraph } from './panels/NodeGraph';
import { Outliner } from './panels/Outliner';
import { Scenes } from './panels/Scenes';
import { ShaderEditor } from './panels/ShaderEditor';
import { StoryEditor } from './panels/StoryEditor';
import { Timeline } from './panels/Timeline';
import { Viewport } from './panels/Viewport';
import { startup, transport } from './runtime';
import { keyframeDirection } from './keyframeNavigation';
import { seekKeyframe } from './keyTime';
import { useEditor } from './store/store';
import { Toolbar } from './Toolbar';
import { VJWorkspace } from './vj/VJWorkspace';
import { useVJ } from './vj/vjStore';
import { ShadertoyImportHost } from './panels/ShadertoyImport';
import { LibraryHost } from './library/Library';
import { setDockApi } from './layout';
import { startLiveSignals } from './live/liveSignals';
import { openProjectDialog, saveProject, saveProjectAs } from './io/fileio';
import { ProjectsHost } from './io/ProjectsDialog';
import { DialogHost } from './ui/confirm';
import { Toasts } from './ui/toast';
import { StartScreenHost } from './start/StartScreen';
import { openStartScreen, showAtStartup } from './start/startState';
import { TourHost } from './tour/Tour';
import { openShortcuts, ShortcutsHost } from './ShortcutsOverlay';

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  viewport: () => <Viewport />,
  shader: () => <ShaderEditor />,
  inspector: () => <Inspector />,
  timeline: () => <Timeline />,
  curves: () => <CurveEditor />,
  assets: () => <Assets />,
  outliner: () => <Outliner />,
  scenes: () => <Scenes />,
  graph: () => <NodeGraph />,
  story: () => <StoryEditor />,
};

function onReady(e: DockviewReadyEvent) {
  setDockApi(e.api);
}

const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'password', 'url', '']);
/** Elements where keys are text entry (or have their own meaning for Space). */
const isTextEntry = (el: HTMLElement) =>
  el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TEXT_INPUTS.has((el as HTMLInputElement).type)) || el.isContentEditable;
const ownsSpace = (el: HTMLElement) => isTextEntry(el) || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'checkbox') || !!el.closest('.graph-preview button, .graph-preview-toggle, .keyframe-buttons button, .curve-editor button, .param-transfer button, .param-context button');

export function App() {
  const mode = useVJ((s) => s.mode);
  useEffect(() => startLiveSignals(), []);
  // the start screen: on a first visit, and at every startup unless switched off (not when the URL picked a project)
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.has('nodemo') || q.has('demo')) return;
    if (startup.firstVisit || showAtStartup()) openStartScreen();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const st = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      // Undo/redo work everywhere (sliders, fields, graph, timeline) except the code editor, which has its
      // own text undo. Field edits are in the project history too, so nothing is lost.
      if (mod && (e.code === 'KeyZ' || e.code === 'KeyY') && !el.closest('.cm-editor')) {
        e.preventDefault();
        if (e.code === 'KeyY' || e.shiftKey) st.redo();
        else st.undo();
        return;
      }
      // file shortcuts work everywhere; in the code editor plain Ctrl+S stays "recompile now"
      if (mod && !e.altKey && (e.code === 'KeyS' || e.code === 'KeyO') && !(e.code === 'KeyS' && !e.shiftKey && el.closest('.cm-editor'))) {
        e.preventDefault();
        if (e.code === 'KeyO') void openProjectDialog();
        else if (e.shiftKey) void saveProjectAs();
        else void saveProject();
        return;
      }
      if (el.closest('.cm-editor')) return;
      if ((e.key === 'F1' || (e.key === '?' && !mod)) && !isTextEntry(el) && !el.closest('[role="dialog"]')) {
        e.preventDefault();
        openShortcuts();
        return;
      }
      const step = keyframeDirection(e);
      if (step && useVJ.getState().mode === 'create' && !e.defaultPrevented
        && !el.closest('input, textarea, select, [contenteditable], [role="dialog"]')
        && seekKeyframe(step)) {
        e.preventDefault();
        return;
      }
      if (e.code === 'Space') {
        if (ownsSpace(el)) return;
        // also stops a focused button (e.g. Play) from being "clicked" by Space as well
        e.preventDefault();
        transport.toggle();
      } else if (e.code === 'Home' && !isTextEntry(el)) transport.seek(0);
      // note: Delete for clips is handled by the focused timeline only (see Timeline.tsx), never globally,
      // so deleting a node/key elsewhere can't take the selected clip with it
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <Toolbar />
      {/* the Create layout stays mounted (hidden) in VJ mode so it comes back exactly as it was */}
      <div className="dock" style={mode === 'vj' ? { display: 'none' } : undefined}>
        <DockviewReact components={components} onReady={onReady} theme={themeAbyss} />
      </div>
      {mode === 'vj' && (
        <div className="dock">
          <VJWorkspace />
        </div>
      )}
      <ShadertoyImportHost />
      <LibraryHost />
      <ProjectsHost />
      <DialogHost />
      <StartScreenHost />
      <TourHost />
      <ShortcutsHost />
      <Toasts />
    </div>
  );
}
