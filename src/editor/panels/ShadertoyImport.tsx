// Import a multipass Shadertoy shader (Common, Buffer A-D, Image) as a new scene, from its JSON.
import { useEffect, useMemo, useState } from 'react';
import { buildShadertoyScene, parseShadertoy, shaderIdFrom, textureSources, type ImportChannel, type ImportPlan } from '../../engine/shadertoyImport';
import { putAsset } from '../io/assets';
import { useEditor } from '../store/store';

// opened from anywhere (Scenes panel, a JSON paste in the Shader panel)
const listeners = new Set<(text: string) => void>();
export function openShadertoyImport(text = ''): void {
  for (const l of listeners) l(text);
}

/** Mount once (in App); shows the dialog when openShadertoyImport is called. */
export function ShadertoyImportHost() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const l = (t: string) => setText(t);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return text === null ? null : <ShadertoyImportDialog initial={text} onClose={() => setText(null)} />;
}

const KEY_STORE = 'demotool.shadertoyKey';
const readKey = () => {
  try {
    return localStorage.getItem(KEY_STORE) ?? '';
  } catch {
    return '';
  }
};

// typed in the shader's page console: copies the shader (all passes) as JSON
const CONSOLE_SNIPPET = 'copy(JSON.stringify(gShaderToy.exportToJSON()))';

function describe(c: ImportChannel): string {
  switch (c.kind) {
    case 'none':
      return '';
    case 'prev':
      return 'itself (previous frame)';
    case 'audio':
      return 'music';
    case 'pass':
      return c.pass === 'image' ? 'Image' : `Buffer ${c.pass}`;
    case 'texture':
      return `texture ${c.src.split('/').pop()}`;
  }
}

function ShadertoyImportDialog({ initial, onClose }: { initial: string; onClose: () => void }) {
  const [json, setJson] = useState(initial);
  const [idText, setIdText] = useState('');
  const [apiKey, setApiKey] = useState(readKey);
  const [busy, setBusy] = useState('');
  const [fetchErr, setFetchErr] = useState('');
  const [done, setDone] = useState<string[] | null>(null);

  const parsed = useMemo((): { plan?: ImportPlan; error?: string } => {
    if (!json.trim()) return {};
    try {
      return { plan: parseShadertoy(json) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [json]);

  const fetchFromApi = async () => {
    const id = shaderIdFrom(idText);
    if (!id) return setFetchErr('Enter a shadertoy.com/view/… link or the 6-character shader id.');
    if (!apiKey.trim()) return setFetchErr('An API key is needed (shadertoy.com → your profile → Apps).');
    try {
      localStorage.setItem(KEY_STORE, apiKey.trim());
    } catch {
      /* private window: just don't remember it */
    }
    setFetchErr('');
    setBusy('Fetching…');
    try {
      const res = await fetch(`https://www.shadertoy.com/api/v1/shaders/${id}?key=${encodeURIComponent(apiKey.trim())}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setJson(await res.text());
    } catch (e) {
      setFetchErr(`Couldn't fetch it (${(e as Error).message}). Shaders only come through the API when their author published them as "Public + API"; otherwise use the console method above.`);
    } finally {
      setBusy('');
    }
  };

  const loadFile = async (f: File | undefined) => {
    if (f) setJson(await f.text());
  };

  const doImport = async () => {
    const plan = parsed.plan;
    if (!plan) return;
    // textures: best effort, Shadertoy may not allow downloading them from another site
    const assets: Record<string, string> = {};
    const srcs = textureSources(plan);
    for (const [i, src] of srcs.entries()) {
      setBusy(`Downloading texture ${i + 1}/${srcs.length}…`);
      try {
        const res = await fetch(new URL(src, 'https://www.shadertoy.com').href);
        if (!res.ok) continue;
        const blob = await res.blob();
        if (!blob.type.startsWith('image/')) continue;
        const ref = await putAsset(blob, src.split('/').pop() ?? 'texture.png');
        useEditor.getState().addAsset(ref);
        assets[src] = ref.id;
      } catch {
        /* listed in the notes by buildShadertoyScene */
      }
    }
    setBusy('');
    const { scene, notes } = buildShadertoyScene(plan, assets);
    useEditor.getState().importScene(scene);
    setDone([...plan.notes, ...notes]);
  };

  const plan = parsed.plan;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal st-import" onClick={(e) => e.stopPropagation()}>
        <h3>Import from Shadertoy</h3>
        {done ? (
          <>
            <p className="ok">Imported as a new scene, with a clip at the end of the timeline.</p>
            {done.length > 0 && (
              <ul className="st-notes">
                {done.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
            <div className="modal-foot">
              <button onClick={onClose}>Close</button>
            </div>
          </>
        ) : (
          <>
            <p className="muted small">
              Brings in every pass (Common, Buffer A–D, Image) wired together. For a single-pass shader you can also just paste its code into a Shader node.
            </p>
            <div className="st-how">
              <b>Get the JSON</b>: open the shader on shadertoy.com, press F12 → Console, run
              <code className="st-snippet" title="Click to copy" onClick={() => navigator.clipboard?.writeText(CONSOLE_SNIPPET)}>
                {CONSOLE_SNIPPET}
              </code>
              then paste here (Ctrl+V). Or load a saved .json file:{' '}
              <input type="file" accept=".json,application/json" onChange={(e) => void loadFile(e.target.files?.[0])} />
            </div>
            <textarea className="st-json" rows={7} spellCheck={false} placeholder='{"Shader": {"info": …, "renderpass": [ … ]}}' value={json} onChange={(e) => setJson(e.target.value)} />
            <details className="st-api">
              <summary>…or fetch it with a Shadertoy API key</summary>
              <div className="st-row">
                <input placeholder="shadertoy.com/view/XXXXXX or id" value={idText} onChange={(e) => setIdText(e.target.value)} />
                <input placeholder="API key" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                <button disabled={!!busy} onClick={() => void fetchFromApi()}>
                  Fetch
                </button>
              </div>
              <p className="muted small">The key is kept in this browser only. Works for shaders published as "Public + API".</p>
              {fetchErr && <p className="err small">{fetchErr}</p>}
            </details>
            {parsed.error && <p className="err">{parsed.error}</p>}
            {plan && (
              <div className="st-plan">
                <b>{plan.name}</b>
                {plan.author && <span className="muted"> by {plan.author}</span>}
                <table>
                  <tbody>
                    {plan.passes.map((p) => (
                      <tr key={p.key}>
                        <td>{p.label}</td>
                        <td className="muted">
                          {p.channels
                            .map((c, i) => (describe(c) ? `iChannel${i}: ${describe(c)}` : ''))
                            .filter(Boolean)
                            .join(' · ') || 'no inputs'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {plan.notes.length > 0 && (
                  <ul className="st-notes">
                    {plan.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
                <p className="muted small">Check the shader's licence before using it in a production: many are CC BY-NC-SA (no commercial use).</p>
              </div>
            )}
            <div className="modal-foot">
              {busy && <span className="muted">{busy}</span>}
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={!plan || !!busy} onClick={() => void doImport()}>
                Import as new scene
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
