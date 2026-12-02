import { cpp } from '@codemirror/lang-cpp';
import { setDiagnostics, lintGutter, type Diagnostic } from '@codemirror/lint';
import { Annotation, EditorState, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../../engine/project';
import { nodeCode } from '../../engine/graph/graph';
import { findNode, useEditor } from '../store/store';
import { openLibrary } from '../library/Library';
import { badParamName, convertShader, detectDialect, exposeLiteral, literalAt, looksLikeFragment, suggestParamName, type Literal } from '../../engine/shaders/convert';
import { usesShadertoyMouse, usesShadertoyTime } from '../../engine/shaders/shadertoy';
import type { ChannelBinding } from '../../engine/channels';
import { isShadertoyJSON } from '../../engine/shadertoyImport';
import { openShadertoyImport } from './ShadertoyImport';

const externalLoad = Annotation.define<boolean>();

/** Shown under the bar after a paste was converted (or a hint about what a pasted shader can do). */
interface Notice {
  title: string;
  notes: string[];
  /** the original pasted text and where its converted version landed, for "paste the original instead" */
  undo?: { raw: string; from: number; inserted: string };
}
interface ExposeMenu {
  lit: Literal;
  name: string;
  x: number;
  y: number;
}

/** One change covering only the part of the document that differs (keeps the cursor and scroll put). */
function diffChange(a: string, b: string) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

/** Set iChannel0 to the node's previous frame (the pasted code read a backbuffer). */
function setPrevFrameOnChannel0(nodeId: string) {
  const f = findNode(useEditor.getState().project, nodeId);
  const raw = Array.isArray(f?.node.data.channels) ? (f.node.data.channels as ChannelBinding[]) : [];
  const channels: ChannelBinding[] = [0, 1, 2, 3].map((i) => raw[i] ?? { kind: 'none' });
  channels[0] = { kind: 'prev' };
  useEditor.getState().setNodeData(nodeId, { channels });
}

/** Tips for Shadertoy code that uses the mouse or time. */
function shadertoyTips(code: string): string[] {
  const tips: string[] = [];
  if (usesShadertoyTime(code)) tips.push('iTime: "time speed" and "time offset" are in the Inspector and can be keyframed.');
  if (usesShadertoyMouse(code)) tips.push('iMouse: drag in the viewport to steer. Exports have no mouse: set "iMouse" to Animated in the Inspector to keyframe it.');
  return tips;
}

/** The node's editable GLSL (fragment for shaders, vertex deform for 3D objects), else null. */
function shaderCode(project: Project, nodeId: string | null): string | null {
  const f = nodeId ? findNode(project, nodeId) : undefined;
  return f ? (nodeCode(f.node)?.code ?? null) : null;
}

function codeKind(project: Project, nodeId: string | null): string {
  const f = nodeId ? findNode(project, nodeId) : undefined;
  const nc = f && nodeCode(f.node);
  if (!f || !nc) return '';
  return nc.field === 'vertexCode' ? `Vertex deform · ${f.node.name ?? f.node.type}` : `Fragment · ${f.node.name ?? 'shader'}`;
}

export function ShaderEditor() {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const nodeRef = useRef<string | null>(null);
  const timer = useRef<number>(0);
  const nodeId = useEditor((s) => s.selectedNodeId);
  const errors = useEditor((s) => (s.selectedNodeId ? s.compileErrors[s.selectedNodeId] : undefined));
  const code = useEditor((s) => shaderCode(s.project, s.selectedNodeId));
  const kind = useEditor((s) => codeKind(s.project, s.selectedNodeId));
  /** the last text this editor pushed to the store (to tell our own edits from undo/redo) */
  const lastCommitted = useRef<string | null>(null);
  const kindRef = useRef('');
  kindRef.current = kind;
  const [notice, setNotice] = useState<Notice | null>(null);
  /** a fragment shader pasted into a vertex deform, waiting for the user's choice */
  const [guard, setGuard] = useState<string | null>(null);
  const [expose, setExpose] = useState<ExposeMenu | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const canConvert = useMemo(() => kind.startsWith('Fragment') && code !== null && convertShader(code).changed, [kind, code]);

  useEffect(() => {
    const commit = () => {
      window.clearTimeout(timer.current);
      const v = view.current;
      if (!v || !nodeRef.current || shaderCode(useEditor.getState().project, nodeRef.current) === null) return;
      lastCommitted.current = v.state.doc.toString();
      useEditor.getState().setNodeCode(nodeRef.current, lastCommitted.current);
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: '',
        extensions: [
          basicSetup,
          cpp(),
          oneDark,
          lintGutter(),
          Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (commit(), true) }, { key: 'Mod-s', run: () => (commit(), true) }])),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged || u.transactions.some((tr) => tr.annotation(externalLoad))) return;
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(commit, 300); // live recompile while typing
          }),
          EditorView.domEventHandlers({
            paste: (e, view) => {
              const text = e.clipboardData?.getData('text/plain');
              const id = nodeRef.current;
              if (!text || !id) return false;
              if (isShadertoyJSON(text)) {
                // a whole Shadertoy shader (all passes) as JSON: import it as a scene
                e.preventDefault();
                openShadertoyImport(text);
                return true;
              }
              if (kindRef.current.startsWith('Vertex')) {
                if (!looksLikeFragment(text)) return false;
                e.preventDefault();
                setGuard(text);
                return true;
              }
              if (!kindRef.current.startsWith('Fragment')) return false;
              const sel = view.state.selection.main;
              const whole = (sel.from === 0 && sel.to === view.state.doc.length) || !view.state.doc.toString().trim() || /\b(mainImage|void\s+main)\s*\(/.test(text) || detectDialect(text) === 'twigl-geek';
              if (!whole) return false; // a snippet: paste as typed
              const conv = convertShader(text);
              const tips = shadertoyTips(conv.code);
              if (!conv.changed) {
                setNotice(conv.notes.length || tips.length ? { title: conv.notes.length ? 'Pasted, with warnings' : 'Shadertoy code pasted', notes: [...conv.notes, ...tips] } : null);
                return false;
              }
              e.preventDefault();
              view.dispatch(view.state.replaceSelection(conv.code));
              if (conv.wantsPrevFrame) setPrevFrameOnChannel0(id);
              const what = conv.dialect === 'main' ? 'GLSL with void main()' : conv.dialect === 'twigl-geek' ? 'twigl code' : 'the pasted shader';
              setNotice({ title: `Converted ${what} for this node`, notes: [...conv.notes, ...tips], undo: { raw: text, from: sel.from, inserted: conv.code } });
              return true;
            },
            contextmenu: (e, view) => {
              if (!nodeRef.current || shaderCode(useEditor.getState().project, nodeRef.current) === null) return false;
              const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
              const doc = view.state.doc.toString();
              const lit = pos === null ? null : literalAt(doc, pos);
              if (!lit || !rootRef.current) return false; // not on a number: the browser's own menu
              e.preventDefault();
              const box = rootRef.current.getBoundingClientRect();
              setExpose({ lit, name: suggestParamName(doc, lit), x: e.clientX - box.left, y: e.clientY - box.top });
              return true;
            },
          }),
          EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { fontFamily: 'ui-monospace, Consolas, monospace' } }),
        ],
      }),
    });
    view.current = v;
    return () => {
      window.clearTimeout(timer.current);
      v.destroy();
      view.current = null;
    };
  }, []);

  // load the selected node's code
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    nodeRef.current = nodeId;
    setNotice(null);
    setGuard(null);
    setExpose(null);
    const text = shaderCode(useEditor.getState().project, nodeId);
    lastCommitted.current = text;
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: text ?? '// This node has no GLSL. Shaders, meshes, 3D text and models do.' },
      annotations: externalLoad.of(true),
    });
  }, [nodeId]);

  // code changed outside the editor (undo/redo, project load): show it
  useEffect(() => {
    const v = view.current;
    if (!v || code === null || code === lastCommitted.current || code === v.state.doc.toString()) return;
    lastCommitted.current = code;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: code }, annotations: externalLoad.of(true) });
  }, [code]);

  // compile errors -> diagnostics
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const diags: Diagnostic[] = (errors ?? []).map((e) => {
      const line = doc.line(Math.min(Math.max(e.line, 1), doc.lines));
      return { from: line.from, to: line.to, severity: 'error', message: e.message };
    });
    v.dispatch(setDiagnostics(v.state, diags));
  }, [errors]);

  // close the expose popup on a click anywhere else
  useEffect(() => {
    if (!expose) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.('.expose-pop')) setExpose(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [expose]);

  const replaceDoc = (next: string) => {
    const v = view.current;
    if (v) v.dispatch({ changes: diffChange(v.state.doc.toString(), next) });
  };

  const convertNow = () => {
    const v = view.current;
    if (!v || !nodeId) return;
    const conv = convertShader(v.state.doc.toString());
    replaceDoc(conv.code);
    if (conv.wantsPrevFrame) setPrevFrameOnChannel0(nodeId);
    setNotice({ title: 'Converted for this node (Ctrl+Z to undo)', notes: [...conv.notes, ...shadertoyTips(conv.code)] });
  };

  const pasteOriginal = () => {
    const v = view.current;
    const u = notice?.undo;
    if (!v || !u) return;
    if (v.state.doc.sliceString(u.from, u.from + u.inserted.length) === u.inserted) v.dispatch({ changes: { from: u.from, to: u.from + u.inserted.length, insert: u.raw } });
    setNotice(null);
  };

  const guardNewScene = () => {
    if (guard === null) return;
    const conv = convertShader(guard);
    setGuard(null);
    useEditor.getState().addScene('shader', undefined, { code: conv.code, channels: conv.wantsPrevFrame ? [{ kind: 'prev' }] : undefined });
  };

  const guardPasteAnyway = () => {
    const v = view.current;
    if (v && guard !== null) v.dispatch(v.state.replaceSelection(guard));
    setGuard(null);
  };

  const exposeError = expose && view.current ? badParamName(view.current.state.doc.toString(), expose.lit, expose.name) : null;
  const applyExpose = () => {
    const v = view.current;
    if (!v || !expose || exposeError) return;
    const doc = v.state.doc.toString();
    // the code may have changed since the menu opened: find the number again
    const lit = literalAt(doc, expose.lit.from) ?? expose.lit;
    replaceDoc(exposeLiteral(doc, lit, expose.name).code);
    setExpose(null);
    v.focus();
  };

  return (
    <div className="shader-editor" ref={rootRef}>
      <div className="panel-bar">
        {kind && <span className="kind">{kind}</span>}
        {code === null ? <span className="muted">No GLSL on this node.</span> : errors?.length ? <span className="err">✖ {errors.length} error{errors.length > 1 ? 's' : ''} — showing last good build</span> : <span className="ok">✔ compiled</span>}
        {kind.startsWith("Fragment") && (
          <button
            className="preset-pick"
            title="Replace this shader with a preset (Ctrl+Z to undo)"
            onClick={() => {
              const id = nodeId;
              if (id) openLibrary({ title: 'Replace the shader with a preset', tabs: ['scenes'], onPick: (pick) => pick !== 'preset:' && useEditor.getState().applyPreset(id, pick.slice('preset:'.length)) });
            }}
          >
            Presets…
          </button>
        )}
        {kind.startsWith('Vertex') && (
          <button
            className="preset-pick"
            title="Replace this vertex deform with a preset (Ctrl+Z to undo)"
            onClick={() => {
              const id = nodeId;
              if (id) openLibrary({ title: 'Replace the vertex deform with a preset', tabs: ['deform'], onPick: (pick) => useEditor.getState().applyPreset(id, pick.slice('deform:'.length)) });
            }}
          >
            Deform presets…
          </button>
        )}
        {canConvert && (
          <button className="convert-btn" title="Rewrite GLSL Sandbox / twigl / The Book of Shaders / WebGL1 code into the Shadertoy form this node runs (Ctrl+Z to undo)" onClick={convertNow}>
            Convert to Shadertoy format
          </button>
        )}
        <span className="hint" title="Live recompile while typing; Ctrl+Enter recompiles now. Right-click a number to turn it into a keyframeable control. Code pasted from GLSL Sandbox, twigl, The Book of Shaders or WebGL1 is converted automatically. Includes: #include &quot;common&quot; | &quot;noise&quot; | &quot;sdf&quot;">Ctrl+Enter · right-click a number = control · #include "common" | "noise" | "sdf"</span>
      </div>
      {guard !== null && (
        <div className="paste-note warn">
          <b>That's a fragment (pixel) shader.</b> This editor holds a vertex deform, which moves the vertices of a 3D object, so it won't compile here.
          <span className="actions">
            <button onClick={guardNewScene}>Put it in a new scene</button>
            <button onClick={guardPasteAnyway}>Paste anyway</button>
            <button onClick={() => setGuard(null)}>Cancel</button>
          </span>
        </div>
      )}
      {notice && (
        <div className="paste-note">
          <b>{notice.title}</b>
          {notice.notes.length > 0 && (
            <ul>
              {notice.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <span className="actions">
            {notice.undo && <button onClick={pasteOriginal}>Paste the original instead</button>}
            <button onClick={() => setNotice(null)}>OK</button>
          </span>
        </div>
      )}
      <div className="cm-host" ref={host} />
      {expose && (
        <div
          className="expose-pop"
          style={{
            // keep it inside the panel
            left: Math.max(4, Math.min(expose.x, (rootRef.current?.clientWidth ?? 9999) - 250)),
            top: Math.max(4, Math.min(expose.y, (rootRef.current?.clientHeight ?? 9999) - 150)),
          }}
        >
          <div className="title">
            {expose.lit.decl ? `Make ${expose.lit.decl.kind === 'const' ? 'const' : '#define'} ${expose.lit.decl.name} a control` : `Make ${view.current?.state.doc.sliceString(expose.lit.from, expose.lit.to) ?? 'this number'} a control`}
          </div>
          <label>
            name
            <input
              autoFocus
              value={expose.name}
              spellCheck={false}
              onChange={(e) => setExpose({ ...expose, name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyExpose();
                if (e.key === 'Escape') setExpose(null);
              }}
            />
          </label>
          <div className="muted">
            {expose.lit.type} · default {expose.lit.value}
            {expose.lit.decl ? '' : ' · replaces this number only'}
          </div>
          {exposeError && <div className="err">{exposeError}</div>}
          <span className="actions">
            <button disabled={!!exposeError} onClick={applyExpose}>
              Expose
            </button>
            <button onClick={() => setExpose(null)}>Cancel</button>
          </span>
        </div>
      )}
    </div>
  );
}
