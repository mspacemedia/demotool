// Toolbar "File" menu: new, open, the project library, save / save as / download.
import { useEffect, useRef, useState } from 'react';
import { canSaveInPlace, openProjectDialog, saveProject, saveProjectAs } from './io/fileio';
import { newProject, saveProjectZip } from './io/persist';
import { openProjects } from './io/ProjectsDialog';
import { openStartScreen } from './start/startState';
import { toast, toastError } from './ui/toast';

export function FileMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);

  const item = (label: string, run: () => unknown, shortcut?: string, title?: string) => (
    <button
      role="menuitem"
      className="menu-item"
      title={title}
      onClick={() => {
        setOpen(false);
        void run();
      }}
    >
      <span className="check" />
      <span className="menu-label">{label}</span>
      {shortcut && <kbd className="menu-kbd">{shortcut}</kbd>}
    </button>
  );

  return (
    <div className="menu" ref={ref}>
      <button className={open ? 'on' : ''} aria-haspopup="menu" aria-expanded={open} title="New, open and save projects" onClick={() => setOpen(!open)}>
        File ▾
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {item('Home…', openStartScreen, undefined, 'The start screen: recent projects, starters, the demo and the tour')}
          {item('New project', () => newProject().then(() => toast('New project. The previous one is kept in Projects.')), undefined, 'Start a blank project (the current one stays in Projects)')}
          {item('Open file…', openProjectDialog, 'Ctrl+O', 'Open a .demo.zip or project .json')}
          {item('Projects…', openProjects, undefined, 'Every project kept in this browser')}
          <div className="menu-sep" />
          {item('Save', saveProject, 'Ctrl+S', canSaveInPlace ? 'Save to the project file (asks where the first time)' : 'Download the project as a .demo.zip')}
          {item('Save as…', saveProjectAs, 'Ctrl+Shift+S', 'Save to a new file')}
          {item('Download .demo.zip', () => saveProjectZip().catch((err) => toastError('Download failed', err)), undefined, 'Download a copy of the project with all its assets')}
        </div>
      )}
    </div>
  );
}
