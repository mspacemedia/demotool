// Small notifications in the corner: results ("Saved"), errors, and undo offers ("Deleted scene · Undo").
import { useEffect, useReducer } from 'react';

export type ToastKind = 'info' | 'ok' | 'error';
export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: { label: string; run: () => void };
  /** ms before it goes away (errors stay longer) */
  timeout: number;
}

const state = { toasts: [] as Toast[], listeners: new Set<() => void>() };
let nextId = 1;
const emit = () => state.listeners.forEach((fn) => fn());

export function dismissToast(id: number): void {
  state.toasts = state.toasts.filter((t) => t.id !== id);
  emit();
}

export function toast(message: string, opts: { kind?: ToastKind; action?: Toast['action']; timeout?: number } = {}): number {
  const kind = opts.kind ?? 'info';
  const t: Toast = { id: nextId++, kind, message, action: opts.action, timeout: opts.timeout ?? (kind === 'error' ? 8000 : opts.action ? 6000 : 3000) };
  state.toasts = [...state.toasts.slice(-4), t];
  emit();
  if (t.timeout > 0) setTimeout(() => dismissToast(t.id), t.timeout);
  return t.id;
}

/** Report a failed action as an error toast (and in the console). */
export function toastError(what: string, err: unknown): void {
  console.error(what, err);
  const msg = err instanceof Error ? err.message : String(err);
  toast(`${what}: ${msg}`, { kind: 'error' });
}

export function Toasts() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    state.listeners.add(force);
    return () => void state.listeners.delete(force);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {state.toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span className="toast-msg">{t.message}</span>
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="toast-x" aria-label="Dismiss" title="Dismiss" onClick={() => dismissToast(t.id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

/** "Deleted X · Undo": after an action the project history can take back. */
export function toastUndo(message: string): void {
  toast(message, { action: { label: 'Undo', run: () => void import('../store/store').then((m) => m.useEditor.getState().undo()) } });
}
