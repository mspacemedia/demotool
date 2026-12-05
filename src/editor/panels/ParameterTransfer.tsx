import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NODE_TYPES } from '../../engine/graph/graph';
import type { ParamSpec } from '../../engine/paramSpec';
import type { GraphNode } from '../../engine/project';
import { formatTime } from '../hooks';
import { keyTimeNow, scopeTimeOffset } from '../keyTime';
import { transport } from '../runtime';
import { matchingCopiedParams, useEditor, type CopiedParam } from '../store/store';

/** Explicit labels win over the readable form of an internal parameter name. */
export const paramLabel = (spec: ParamSpec) => spec.label ?? spec.name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();

const TEXT_ENTRY = 'textarea, select, input:not([type="range"], [type="checkbox"], [type="radio"]), [contenteditable]:not([contenteditable="false"])';

interface PasteRequest {
  songTime: number;
  keyTime: number;
  choices: CopiedParam[];
  param?: string;
}

function PasteParameters({ node, request, onPaste, onClose }: {
  node: GraphNode;
  request: PasteRequest;
  onPaste: (names: string[]) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { choices, param, songTime } = request;
  const names = choices.map(({ spec }) => spec.name);
  const [picked, setPicked] = useState(() => new Set(param ? names.filter((name) => name === param) : names));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLButtonElement>('button[type="submit"]:enabled')?.focus();
    return () => el.close();
  }, []);
  const toggle = (name: string, checked: boolean) => {
    setPicked((current) => {
      const next = new Set(current);
      if (checked) next.add(name);
      else next.delete(name);
      return next;
    });
  };
  return (
    <dialog
      ref={dialog}
      className="modal paste-modal parameter-paste"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form onSubmit={(e) => {
        e.preventDefault();
        if (picked.size) onPaste(names.filter((name) => picked.has(name)));
      }}>
        <h3 id={titleId}>Paste parameter keys</h3>
        <p className="muted">{node.name || NODE_TYPES[node.type]?.label || node.type} · {formatTime(songTime)}</p>
        {choices.length > 0 ? (
          <>
            <div className="paste-scenes-head">
              <span>{picked.size} of {choices.length} selected</span>
              <span>
                <button type="button" onClick={() => setPicked(new Set(names))}>All</button>{' '}
                <button type="button" onClick={() => setPicked(new Set())}>None</button>
              </span>
            </div>
            <ul className="paste-scenes" aria-label="Parameters to key">
              {choices.map(({ spec, value }) => {
                const label = paramLabel(spec);
                const display = spec.options?.[Math.round(value[0])]
                  ?? (spec.toggle ? (value[0] >= 0.5 ? 'On' : 'Off') : value.map((v) => Number(v.toFixed(3))).join(', '));
                return (
                  <li key={spec.name}>
                    <label title={spec.name}>
                      <input type="checkbox" checked={picked.has(spec.name)} onChange={(e) => toggle(spec.name, e.target.checked)} />
                      <span>{label}</span>
                      <span className="muted param-paste-value" aria-hidden="true">{display}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p>No matching parameters on this node.</p>}
        <div className="modal-foot">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!picked.size}>Paste keys</button>
        </div>
      </form>
    </dialog>
  );
}

export function ParameterTransfer({ node, scope, heading, children }: {
  node: GraphNode;
  scope: string;
  heading: ReactNode;
  children: ReactNode;
}) {
  const hasCopied = useEditor((s) => s.copiedParams.length > 0);
  const [status, setStatus] = useState('');
  const [request, setRequest] = useState<PasteRequest | null>(null);
  const [context, setContext] = useState<{ x: number; y: number; param?: string } | null>(null);
  const section = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!context) return;
    menu.current?.querySelector('button')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setContext(null);
    };
    const dismissOnBlur = () => setContext(null);
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('blur', dismissOnBlur);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('blur', dismissOnBlur);
    };
  }, [context]);

  const copy = (param?: string) => {
    const count = useEditor.getState().copyParams(node.id, keyTimeNow(scope), param ? [param] : undefined);
    setStatus(`Copied ${count} ${count === 1 ? 'value' : 'values'}`);
  };
  const openPaste = (param?: string) => {
    const { copiedParams, project, selectedClipId } = useEditor.getState();
    if (!copiedParams.length) return;
    const songTime = transport.time();
    setRequest({
      songTime,
      keyTime: songTime - scopeTimeOffset(project, scope, songTime, selectedClipId),
      choices: matchingCopiedParams(node, copiedParams),
      param,
    });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)
      || (e.target as Element).closest(TEXT_ENTRY)) return;
    if (e.code === 'KeyC' && !window.getSelection()?.toString()) copy();
    else if (e.code === 'KeyV' && hasCopied) openPaste();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onContextMenu = (e: MouseEvent) => {
    const target = e.target as Element;
    if (target.closest(TEXT_ENTRY)) return;
    const bounds = target.getBoundingClientRect();
    const pointer = e.clientX !== 0 || e.clientY !== 0;
    e.preventDefault();
    setContext({
      x: Math.max(4, Math.min(pointer ? e.clientX : bounds.left, window.innerWidth - 184)),
      y: Math.max(4, Math.min(pointer ? e.clientY : bounds.bottom, window.innerHeight - 76)),
      param: target.closest<HTMLElement>('[data-param]')?.dataset.param,
    });
  };
  const closeContext = () => {
    setContext(null);
    section.current?.focus({ preventScroll: true });
  };
  return (
    <section ref={section} className="node-params" tabIndex={0} aria-label="Node parameters" onKeyDown={onKeyDown} onContextMenu={onContextMenu}>
      {heading}
      <div className="param-transfer">
        <button type="button" aria-keyshortcuts="Control+C Meta+C" title="Copy parameter values at the playhead (Ctrl/Cmd+C)" onClick={() => copy()}>Copy values</button>
        <button type="button" aria-keyshortcuts="Control+V Meta+V" title="Choose which copied values to key at the playhead (Ctrl/Cmd+V)" disabled={!hasCopied} onClick={() => openPaste()}>Paste keys…</button>
        <span role="status" className="muted">{status}</span>
      </div>
      {children}
      {context && createPortal(
        <div
          ref={menu}
          className="menu-pop param-context"
          style={{ left: context.x, top: context.y }}
          role="group"
          aria-label="Parameter actions"
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onKeyDown={(e) => { if (e.key === 'Escape') closeContext(); e.stopPropagation(); }}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setContext(null); }}
        >
          <button type="button" className="menu-item" onClick={() => { closeContext(); copy(context.param); }}>
            {context.param ? 'Copy this value' : 'Copy values'}
          </button>
          <button type="button" className="menu-item" disabled={!hasCopied} onClick={() => { closeContext(); openPaste(context.param); }}>Paste keys…</button>
        </div>,
        document.body,
      )}
      {request && (
        <PasteParameters
          node={node}
          request={request}
          onClose={() => setRequest(null)}
          onPaste={(names) => {
            const count = useEditor.getState().pasteParams(node.id, request.keyTime, names);
            setStatus(count ? `Keyed ${count} ${count === 1 ? 'parameter' : 'parameters'}` : 'No matching parameters');
            setRequest(null);
          }}
        />
      )}
    </section>
  );
}
