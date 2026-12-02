import { useEffect, useReducer, useRef, useState } from 'react';
import { hidePanel, isOpen, onLayoutChange, PANELS, resetLayout, showPanel } from './layout';

/** Toolbar "View" menu: reopen / close panels, reset the layout. */
export function ViewMenu({ disabled }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [, force] = useReducer((x: number) => x + 1, 0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => onLayoutChange(force), []);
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

  return (
    <div className="menu" ref={ref}>
      <button className={open ? 'on' : ''} disabled={disabled} title="Show, hide and reset panels" onClick={() => setOpen(!open)}>
        View ▾
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {PANELS.map((p) => {
            const shown = isOpen(p.id);
            return (
              <div key={p.id} className="menu-row">
                <button role="menuitem" className="menu-item" title={shown ? `Go to ${p.title}` : `Reopen ${p.title}`} onClick={() => (showPanel(p.id), setOpen(false))}>
                  <span className="check">{shown ? '✓' : ''}</span>
                  {p.title}
                </button>
                {shown && (
                  <button className="menu-x" title={`Close ${p.title}`} onClick={() => hidePanel(p.id)}>
                    ✕
                  </button>
                )}
              </div>
            );
          })}
          <div className="menu-sep" />
          <button role="menuitem" className="menu-item" onClick={() => (resetLayout(), setOpen(false))}>
            <span className="check" />
            Reset layout
          </button>
        </div>
      )}
    </div>
  );
}
