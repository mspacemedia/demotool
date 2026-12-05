// Start screen: start blank, from a starter or the showcase demo, open a file or a recent project, or take the tour.
import { useEffect, useReducer, useState } from 'react';
import { STARTERS } from '../../engine/starters';
import { openProjectDialog } from '../io/fileio';
import { openProjects, ProjectCard, useLibrary } from '../io/ProjectsDialog';
import { newProject, openDemo, openLibraryProject, saveState } from '../io/persist';
import { startTour } from '../tour/tourState';
import { Modal } from '../ui/Modal';
import { toast, toastError } from '../ui/toast';
import { closeStartScreen, setShowAtStartup, showAtStartup, startState } from './startState';

export const MANUAL_URL = 'https://github.com/mspacemedia/demotool/tree/main/docs#readme';

function StartScreen() {
  const list = useLibrary();
  const [show, setShow] = useState(showAtStartup());
  const [busy, setBusy] = useState('');
  const recent = (list ?? []).slice(0, 6);

  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await fn();
      closeStartScreen();
    } catch (err) {
      toastError(`Could not open ${what}`, err);
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal className="start-modal" onClose={closeStartScreen} closeOnBackdrop={false}>
      <div className="start-head">
        <div>
          <h2 className="start-logo">▚ demotool</h2>
          <p className="muted">Make demos: shaders, 3D and effects on a timeline, in sync with music.</p>
        </div>
        <span className="spacer" />
        <button className="icon-btn" aria-label="Close" title="Close (Esc): keep working on the open project" onClick={closeStartScreen}>
          ✕
        </button>
      </div>
      <div className="start-cols">
        <section className="start-actions" aria-label="Start">
          <h4>Start</h4>
          <button className="start-action primary" disabled={!!busy} onClick={() => run('a new project', () => newProject())}>
            <span className="glyph">＋</span>
            <span>
              <b>New blank project</b>
              <small>A tunnel and a plasma to start from</small>
            </span>
          </button>
          <button className="start-action" disabled={!!busy} onClick={() => run('the demo', async () => (await openDemo()) || toast('The showcase demo is not part of this build', { kind: 'error' }))}>
            <span className="glyph">★</span>
            <span>
              <b>{busy === 'the demo' ? 'Loading the demo…' : 'Open the showcase demo'}</b>
              <small>Slide’n’Drive: see what the tool can do</small>
            </span>
          </button>
          <button className="start-action" disabled={!!busy} onClick={() => run('the file', openProjectDialog)}>
            <span className="glyph">⇧</span>
            <span>
              <b>Open file…</b>
              <small>A .demo.zip from your disk</small>
            </span>
          </button>
          <button
            className="start-action"
            disabled={!!busy}
            onClick={() => {
              closeStartScreen();
              startTour();
            }}
          >
            <span className="glyph">➜</span>
            <span>
              <b>Take the tour</b>
              <small>Two minutes round the panels</small>
            </span>
          </button>
          <a className="start-action" href={MANUAL_URL} target="_blank" rel="noreferrer">
            <span className="glyph">?</span>
            <span>
              <b>User manual</b>
              <small>Every feature, step by step</small>
            </span>
          </a>
        </section>
        <section className="start-starters" aria-label="Starters">
          <h4>Starters</h4>
          {STARTERS.map((s) => (
            <button key={s.key} className="start-starter" disabled={!!busy} onClick={() => run(s.label, () => newProject(s.build()))}>
              <span className="glyph">{s.glyph}</span>
              <span>
                <b>{s.label}</b>
                <small>{s.description}</small>
              </span>
            </button>
          ))}
        </section>
        <section className="start-recent" aria-label="Recent projects">
          <h4>
            Recent
            {!!list?.length && (
              <button className="link-btn" onClick={() => (closeStartScreen(), openProjects())}>
                All projects ({list.length}) →
              </button>
            )}
          </h4>
          {list && !recent.length && <p className="muted small">Nothing yet. Projects are kept here automatically as you work.</p>}
          <div className="start-recent-grid">
            {recent.map((e) => (
              <ProjectCard key={e.id} e={e} current={e.id === saveState.id} actions={false} onOpen={() => void run(`"${e.title}"`, () => openLibraryProject(e.id))} />
            ))}
          </div>
        </section>
      </div>
      <label className="start-foot muted small">
        <input
          type="checkbox"
          checked={show}
          onChange={(e) => {
            setShow(e.target.checked);
            setShowAtStartup(e.target.checked);
          }}
        />
        Show this screen at startup (otherwise the last project opens)
      </label>
    </Modal>
  );
}

export function StartScreenHost() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    startState.listeners.add(force);
    return () => void startState.listeners.delete(force);
  }, []);
  return startState.open ? <StartScreen /> : null;
}
