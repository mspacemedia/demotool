// Styled replacements for window.confirm / window.prompt: `await confirmDialog({...})`, `await promptDialog({...})`.
import { useEffect, useReducer, useState } from 'react';
import { Modal } from './Modal';

interface ConfirmRequest {
  kind: 'confirm';
  title: string;
  message?: string;
  confirmLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}
interface PromptRequest {
  kind: 'prompt';
  title: string;
  message?: string;
  value: string;
  confirmLabel: string;
  resolve: (v: string | null) => void;
}
type Request = ConfirmRequest | PromptRequest;

const state = { queue: [] as Request[], listeners: new Set<() => void>() };
const emit = () => state.listeners.forEach((fn) => fn());

export function confirmDialog(o: { title: string; message?: string; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    state.queue.push({ kind: 'confirm', title: o.title, message: o.message, confirmLabel: o.confirmLabel ?? 'OK', danger: !!o.danger, resolve });
    emit();
  });
}

export function promptDialog(o: { title: string; message?: string; value?: string; confirmLabel?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    state.queue.push({ kind: 'prompt', title: o.title, message: o.message, value: o.value ?? '', confirmLabel: o.confirmLabel ?? 'OK', resolve });
    emit();
  });
}

function PromptField({ req, done }: { req: PromptRequest; done: (v: string | null) => void }) {
  const [v, setV] = useState(req.value);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        done(v);
      }}
    >
      {req.message && <p className="muted">{req.message}</p>}
      <input className="wide" autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} />
      <div className="modal-foot">
        <button type="button" onClick={() => done(null)}>
          Cancel
        </button>
        <button type="submit" className="primary">
          {req.confirmLabel}
        </button>
      </div>
    </form>
  );
}

export function DialogHost() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    state.listeners.add(force);
    return () => void state.listeners.delete(force);
  }, []);
  const req = state.queue[0];
  if (!req) return null;
  const finish = (v: boolean | string | null) => {
    state.queue.shift();
    (req.resolve as (x: unknown) => void)(v);
    emit();
  };
  if (req.kind === 'prompt') {
    return (
      <Modal title={req.title} className="dialog-small" onClose={() => finish(null)}>
        <PromptField req={req} done={finish} />
      </Modal>
    );
  }
  return (
    <Modal
      title={req.title}
      className="dialog-small"
      onClose={() => finish(false)}
      footer={
        <>
          <button onClick={() => finish(false)}>Cancel</button>
          <button autoFocus className={req.danger ? 'danger-btn' : 'primary'} onClick={() => finish(true)}>
            {req.confirmLabel}
          </button>
        </>
      }
    >
      {req.message && <p className="dialog-message">{req.message}</p>}
    </Modal>
  );
}
