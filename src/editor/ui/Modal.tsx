// Shared modal dialog: backdrop, Escape to close, focus kept inside while open and given back on close.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalProps {
  title?: ReactNode;
  onClose: () => void;
  /** extra class on the dialog box (e.g. a width) */
  className?: string;
  /** clicking the dark backdrop closes it (default true) */
  closeOnBackdrop?: boolean;
  /** Escape closes it (default true) */
  closeOnEscape?: boolean;
  /** extra items in the header row, before the close button */
  headerExtra?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function Modal({ title, onClose, className = '', closeOnBackdrop = true, closeOnEscape = true, headerExtra, children, footer }: ModalProps) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  // what had focus before the dialog opened (read while rendering, before any autoFocus inside moves it)
  const [before] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    // focus the first field (or the box itself) so keys go to the dialog
    // (unless a child already took focus with autoFocus)
    if (!box.current?.contains(document.activeElement)) {
      const first = box.current?.querySelector<HTMLElement>('input, select, textarea') ?? box.current;
      first?.focus();
    }
    return () => before?.focus?.();
  }, [before]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && closeOnEscape) {
      e.stopPropagation();
      close.current();
      return;
    }
    if (e.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => closeOnBackdrop && e.target === e.currentTarget && close.current()}>
      <div ref={box} className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} tabIndex={-1} onKeyDown={onKeyDown}>
        {(title || headerExtra) && (
          <div className="modal-head">
            {title && (
              <h3 id={titleId} className="modal-title">
                {title}
              </h3>
            )}
            <span className="spacer" />
            {headerExtra}
            <button className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={() => close.current()}>
              ✕
            </button>
          </div>
        )}
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
