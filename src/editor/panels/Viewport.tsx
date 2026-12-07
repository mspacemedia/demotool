import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LIGHT_TYPES, MESH_SHAPES } from '../../engine/graph/graph';
import { putAsset } from '../io/assets';
import { keyTimeNow } from '../keyTime';
import { addAudioToTimeline, canvas, engine, onTime, stats } from '../runtime';
import { beginGesture, endGesture, useEditor } from '../store/store';
import { ViewController, type ViewUi } from '../viewport/ViewController';
import { useVJ } from '../vj/vjStore';
import { ShortcutsButton } from '../ShortcutsOverlay';

const HELP = `3D view (Blender-style; hover the view for keys)
Middle drag: orbit · Shift+middle: pan · Ctrl+middle / wheel: zoom
Alt+left drag: orbit (no middle button) · Alt+Shift+left: pan
Numpad 0: camera view ⇄ free view · Ctrl+Alt+Numpad 0: camera to view
Numpad 1 / 3 / 7: front / right / top (Ctrl = opposite) · 2 4 6 8: orbit
Numpad . or F: frame selected · Numpad + / −: zoom
Click: select · G move · R rotate · S scale, then X/Y/Z (Shift = plane),
  type a value, Ctrl snap, Shift precise, click/Enter confirm, right-click/Esc cancel
Alt+G / Alt+R / Alt+S: clear move / rotation / scale
Shift+D: duplicate · X / Delete: delete · H: hide · Alt+H: unhide all · Shift+A: add
Drop a .glb / .gltf / .usdz model onto the view to place it on the floor

Paths (2D Path and 3D Spline; selecting a Camera or Follow path edits its spline)
Drag points (and 2D handles) · Shift+click: add to selection · Ctrl+A: all points
Double-click the line: add a point · Delete / X: remove points · Ctrl: snap
Alt+drag a 2D point: pull out smooth handles · Alt+click: sharp corner · Alt+drag a handle: break it
P: pen (click = corner, drag = smooth, click the first point to close, Enter / Esc / right-click to finish)
Shift+P: pencil (2D, draw freehand)`;

type AddItem = { label: string; run: (pos: number[]) => void };

/** The scene the viewport shows (playhead), falling back to the selected one. */
const viewedScene = () => engine.lastFrame.sceneId ?? useEditor.getState().selectedSceneId;

function addAt(type: 'mesh' | 'text' | 'model' | 'light', pos: number[], data: Record<string, unknown> = {}, params: Record<string, number[]> = {}, name?: string) {
  const sceneId = viewedScene();
  if (!sceneId) return;
  const st = useEditor.getState();
  beginGesture();
  st.addObject(sceneId, type, data, name);
  const id = useEditor.getState().selectedNodeId;
  if (id) useEditor.getState().setParams(id, type === 'light' ? params : { position: pos, ...params }, keyTimeNow(sceneId));
  endGesture();
}

export function Viewport() {
  const host = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLDivElement>(null);
  const scenes = useEditor((s) => s.project.scenes);
  const assets = useEditor((s) => s.project.assets);
  const [ctl, setCtl] = useState<ViewController | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [drop, setDrop] = useState(false);

  useEffect(() => {
    const el = host.current!;
    el.prepend(canvas); // the canvas outlives panel re-mounts (docking moves)
    const fit = () => {
      const r = el.getBoundingClientRect();
      // hidden (VJ mode) panels measure 0: leave the engine size to whoever shows the canvas
      if (r.width > 2 && r.height > 2) engine.setSize(r.width, r.height, Math.min(window.devicePixelRatio, 2));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // coming back from VJ mode: take the shared canvas back
    const offMode = useVJ.subscribe((s, prev) => {
      if (s.mode === 'create' && prev.mode !== 'create') {
        el.prepend(canvas);
        requestAnimationFrame(fit);
      }
    });

    // iMouse (Shadertoy): xy = position while pressed, zw = click position, negated when released
    const mouse: [number, number, number, number] = [0, 0, 0, 0];
    const toPx = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const [w, h] = engine.size;
      return [((e.clientX - r.left) / r.width) * w, (1 - (e.clientY - r.top) / r.height) * h];
    };
    let down = false;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.altKey) return;
      down = true;
      const [x, y] = toPx(e);
      mouse.splice(0, 4, x, y, x, y);
      engine.setMouse([...mouse]);
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      const [x, y] = toPx(e);
      mouse[0] = x;
      mouse[1] = y;
      engine.setMouse([...mouse]);
    };
    const onUp = () => {
      if (!down) return;
      down = false;
      mouse[2] = -Math.abs(mouse[2]);
      mouse[3] = -Math.abs(mouse[3]);
      engine.setMouse([...mouse]);
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);

    const c = new ViewController(el);
    c.onAddMenu = (x, y) => setMenu({ x, y });
    setCtl(c);
    const off = onTime(() => c.frame());
    return () => {
      off();
      offMode();
      c.dispose();
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
    };
  }, []);

  useEffect(() => {
    let last = 0;
    return onTime(() => {
      const now = performance.now();
      if (now - last < 100 || !hud.current) return;
      last = now;
      const f = engine.lastFrame;
      // scene names come from project files (possibly someone else's): escape before using innerHTML
      const name = (scenes.find((s) => s.id === f.sceneId)?.name ?? '—').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const bars = f.fft.map((v) => `<i style="height:${(v * 100).toFixed(0)}%"></i>`).join('');
      const [w, h] = engine.size;
      hud.current.innerHTML = `<span>${stats.fps.toFixed(0)} fps · ${w}×${h} · ${f.isolatedScene ? 'Editing ' : ''}${name}</span><span class="fft">${bars}</span>`;
    });
  }, [scenes]);

  const ui = useSyncExternalStore(
    (fn) => (ctl ? ctl.subscribe(fn) : () => {}),
    () => ctl?.ui ?? null,
  );

  const addItems = (): { group: string; items: AddItem[] }[] => [
    { group: 'Mesh', items: MESH_SHAPES.map((label, i) => ({ label, run: (pos) => addAt('mesh', i === 5 ? pos : [pos[0], pos[1] + 0.6, pos[2]], {}, { shape: [i] }, label) })) },
    { group: 'Text', items: [{ label: '3D text', run: (pos) => addAt('text', [pos[0], pos[1] + 0.5, pos[2]], {}, {}, 'Text') }] },
    { group: 'Light', items: LIGHT_TYPES.map((label, i) => ({ label, run: (pos) => addAt('light', pos, {}, { lightType: [i], position: [pos[0], pos[1] + 3, pos[2]] }, `${label} light`) })) },
    {
      group: 'Model',
      items: assets.filter((a) => a.kind === 'model').map((a) => ({ label: a.name, run: (pos) => addAt('model', pos, { assetId: a.id }, {}, a.name.replace(/\.[^.]+$/, '')) })),
    },
  ];

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDrop(false);
    const r = host.current!.getBoundingClientRect();
    const pos = ctl?.floorPoint(e.clientX - r.left, e.clientY - r.top) ?? [0, 0, 0];
    for (const f of Array.from(e.dataTransfer.files)) {
      const ref = await putAsset(f, f.name);
      useEditor.getState().addAsset(ref);
      if (ref.kind === 'model') addAt('model', pos, { assetId: ref.id }, {}, f.name.replace(/\.[^.]+$/, ''));
      else if (ref.kind === 'audio') await addAudioToTimeline(ref);
    }
  };

  const vu = ui as ViewUi | null;
  return (
    <div
      className={`viewport ${drop ? 'drop' : ''}`}
      ref={host}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDrop(true);
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={onDrop}
    >
      {vu && ctl && (
        <div className="vp-bar" onPointerDown={(e) => e.stopPropagation()}>
          <div className="seg">
            <button className={vu.mode === 'camera' ? 'on' : ''} title="Look through the scene camera (Numpad 0)" onClick={() => ctl.setMode('camera')}>
              Camera
            </button>
            <button className={vu.mode === 'free' ? 'on' : ''} title="Edit the selected scene during overlaps. Middle-drag to orbit, Shift to pan, or wheel to zoom (Numpad 0 toggles the view)." onClick={() => ctl.setMode('free')}>
              Free view
            </button>
          </div>
          <div className="seg">
            {(['translate', 'rotate', 'scale'] as const).map((t) => (
              <button key={t} className={vu.tool === t ? 'on' : ''} title={`${t === 'translate' ? 'Move (G)' : t === 'rotate' ? 'Rotate (R)' : 'Scale (S)'} gizmo`} onClick={() => ctl.setTool(t)}>
                {t === 'translate' ? '✥' : t === 'rotate' ? '⟳' : '⤡'}
              </button>
            ))}
            <button title="Gizmo orientation" onClick={() => ctl.setSpace(vu.space === 'world' ? 'local' : 'world')}>
              {vu.space === 'world' ? 'World' : 'Local'}
            </button>
          </div>
          {(vu.has2D || vu.has3D) && (
            <div className="seg">
              <button className={vu.pathTool === 'edit' ? 'on' : ''} title="Select and edit: drag the points of the selected Path or Spline" onClick={() => ctl.paths.setTool('edit')}>
                ⬚
              </button>
              <button className={vu.pathTool === 'pen' ? 'on' : ''} title="Pen (P): click to add corner points, drag for smooth ones; draws a Path in 2D, a Spline in 3D (the path of a selected Camera / Follow path)" onClick={() => ctl.paths.setTool(vu.pathTool === 'pen' ? 'edit' : 'pen')}>
                ✒
              </button>
              {vu.has2D && (
                <button className={vu.pathTool === 'pencil' ? 'on' : ''} title="Pencil (Shift+P): draw a 2D path freehand" onClick={() => ctl.paths.setTool(vu.pathTool === 'pencil' ? 'edit' : 'pencil')}>
                  ✎
                </button>
              )}
            </div>
          )}
          <button title="Frame selected (Numpad . / F)" onClick={() => ctl.frameSelected()}>
            Frame
          </button>
          <button className={vu.grid ? 'on' : ''} title="Floor grid (free view only)" onClick={() => ctl.toggleGrid()}>
            Grid
          </button>
          <button
            title={vu.hasCamera ? 'Move the scene camera to this view (Ctrl+Alt+Numpad 0)' : 'The displayed scene needs a Camera node wired to Render 3D'}
            disabled={vu.mode !== 'free' || !vu.hasCamera}
            onClick={() => ctl.cameraToView()}
          >
            Camera → view
          </button>
          <button title="Add an object (Shift+A)" onClick={(e) => {
            const r = host.current!.getBoundingClientRect();
            setMenu({ x: e.clientX - r.left, y: e.clientY - r.top + 12 });
          }}>
            + Add
          </button>
          <ShortcutsButton className="vp-help" label="?" title={`${HELP}

Click for every shortcut (? or F1).`} />
          {!vu.has3D && !vu.has2D && <span className="muted small">no 3D in this scene: + Add puts a Render 3D in</span>}
        </div>
      )}
      {vu?.status && <div className="vp-status">{vu.status}</div>}
      {menu && (
        <>
          <div className="vp-menu-catch" onPointerDown={() => setMenu(null)} />
          <div className="vp-menu" style={{ left: Math.max(4, menu.x - 10), top: Math.max(4, menu.y - 10) }} onPointerDown={(e) => e.stopPropagation()}>
            <div className="title">Add</div>
            {addItems().map((g) =>
              g.items.length ? (
                <div key={g.group} className="grp">
                  <div className="gl">{g.group}</div>
                  {g.items.map((it) => (
                    <button
                      key={it.label}
                      onClick={() => {
                        const pos = ctl?.floorPoint(menu.x, menu.y) ?? [0, 0, 0];
                        setMenu(null);
                        it.run(pos);
                      }}
                    >
                      {it.label}
                    </button>
                  ))}
                </div>
              ) : null,
            )}
          </div>
        </>
      )}
      <div className="hud" ref={hud} />
    </div>
  );
}
