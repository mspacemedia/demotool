// Keyboard shortcuts at a glance (? or F1), and the toolbar Help menu.
import { useEffect, useReducer, useRef, useState } from 'react';
import { SHORTCUTS } from './shortcuts';
import { MANUAL_URL } from './start/StartScreen';
import { openStartScreen } from './start/startState';
import { startTour } from './tour/tourState';
import { Modal } from './ui/Modal';

const host = { open: false, listeners: new Set<() => void>() };
export function openShortcuts(): void {
  host.open = true;
  host.listeners.forEach((fn) => fn());
}
function closeShortcuts(): void {
  host.open = false;
  host.listeners.forEach((fn) => fn());
}

function ShortcutsOverlay() {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const groups = SHORTCUTS.map((g) => ({
    ...g,
    items: g.items.filter(([k, a]) => !query || k.toLowerCase().includes(query) || a.toLowerCase().includes(query) || g.title.toLowerCase().includes(query)),
  })).filter((g) => g.items.length);
  return (
    <Modal
      title="Keyboard shortcuts"
      className="shortcuts-modal"
      onClose={closeShortcuts}
      headerExtra={<input className="search" type="search" placeholder="Search…" aria-label="Search shortcuts" value={q} onChange={(e) => setQ(e.target.value)} />}
    >
      <div className="shortcuts-grid">
        {groups.map((g) => (
          <section key={g.title}>
            <h4>{g.title}</h4>
            <table>
              <tbody>
                {g.items.map(([k, a]) => (
                  <tr key={k + a}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{a}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        {!groups.length && <p className="muted">Nothing matches.</p>}
      </div>
      <p className="muted small">On a Mac, use ⌘ instead of Ctrl.</p>
    </Modal>
  );
}

export function ShortcutsHost() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    host.listeners.add(force);
    return () => void host.listeners.delete(force);
  }, []);
  return host.open ? <ShortcutsOverlay /> : null;
}

export function HelpMenu() {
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
  const item = (label: string, run: () => void, kbd?: string) => (
    <button
      role="menuitem"
      className="menu-item"
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      <span className="check" />
      <span className="menu-label">{label}</span>
      {kbd && <kbd className="menu-kbd">{kbd}</kbd>}
    </button>
  );
  return (
    <div className="menu" ref={ref}>
      <button className={open ? 'on' : ''} aria-haspopup="menu" aria-expanded={open} title="Tour, shortcuts and the manual" onClick={() => setOpen(!open)}>
        Help ▾
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {item('Take the tour', startTour)}
          {item('Keyboard shortcuts', openShortcuts, '? / F1')}
          {item('User manual', () => window.open(MANUAL_URL, '_blank', 'noopener'))}
          <div className="menu-sep" />
          {item('Start screen', openStartScreen)}
        </div>
      )}
    </div>
  );
}

/** Small "? shortcuts" button for panel bars: the full list instead of a long hint line. */
export function ShortcutsButton({ title, label = '? shortcuts', className = 'shortcuts-btn' }: { title?: string; label?: string; className?: string }) {
  return (
    <button className={className} title={title ?? 'Keyboard and mouse shortcuts (? or F1)'} aria-label="Keyboard shortcuts" onClick={openShortcuts}>
      {label}
    </button>
  );
}
