// Example: builds the ORIGINAL "Slide'n'Drive" from code, with the editor's own store actions, then writes
//   demo-in-code/slidendrive.demo.zip  and  demo-in-code/index.html
// It shows how a production is put together in code. The published demo has since been edited by hand in
// the editor: its source is public/demo/slidendrive.demo.zip (rebuild that with npm run build:demo).
// Usage: npm run dev (in another terminal), then  node scripts/build-demo-in-code.mjs
// Needs puppeteer-core and a local Chrome (set CHROME=path to override).
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const MP3 = path.join(ROOT, 'audio', 'slidendrive.mp3');
const OUT = process.env.OUT ?? path.join(ROOT, 'demo-in-code');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL_ = process.env.DEV_URL ?? 'http://localhost:5173/';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--use-angle=d3d11'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
await page.goto(URL_ + '?nodemo', { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 1000));

const result = await page.evaluate(async (mp3b64) => {
  const urls = performance.getEntriesByType('resource').map((e) => e.name);
  const find = (p) => urls.find((u) => new URL(u).pathname === p) ?? p;
  const rt = await import(find('/src/editor/runtime.ts'));
  const { useEditor } = await import(find('/src/editor/store/store.ts'));
  const { presetByKey } = await import(find('/src/engine/shaderLibrary.ts'));
  const { paramPath, newId } = await import(find('/src/engine/project.ts'));
  const { exportHtml } = await import(find('/src/editor/export/html.ts'));
  const { getAsset } = await import(find('/src/editor/io/assets.ts'));
  const JSZip = (await import(find('/node_modules/.vite/deps/jszip.js'))).default;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const S = () => useEditor.getState();

  // ---- start clean, load the music (detects tempo + downbeat) ----
  await rt.ready;
  S().setProject({ ...S().project, scenes: [], timeline: { clips: [] }, audioClips: [], assets: [], automation: {}, modulators: {} });
  const bytes = Uint8Array.from(atob(mp3b64), (c) => c.charCodeAt(0));
  await rt.loadAudioFile(new File([bytes], 'slidendrive.mp3', { type: 'audio/mpeg' }));
  for (let i = 0; i < 150 && S().project.bpm === 120; i++) await sleep(200);
  await sleep(500);
  const { bpm, beatOffset } = S().project;
  const BAR = (4 * 60) / bpm;
  const B = (n) => beatOffset + (n - 1) * BAR; // song time of bar n (1-based)
  const L = (bars) => bars * BAR; // a length of `bars` bars, in seconds

  // ---- tune hits to the kicks: about one per beat in the main part ----
  S().setHits({ listen: 'kick' });
  let threshold = 0.35;
  for (const th of [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8]) {
    S().setHits({ threshold: th });
    await sleep(400);
    const n = rt.hitData.times.filter((t) => t >= B(10) && t < B(60)).length;
    const perBeat = n / (50 * 4);
    if (perBeat <= 1.05) { threshold = th; break; }
    threshold = th;
  }
  S().setHits({ threshold });

  // ---- helpers ----
  const scene = (kind, preset, name) => {
    S().addScene(kind, preset);
    const sc = S().project.scenes.at(-1);
    S().renameScene(sc.id, name);
    return sc.id;
  };
  const sc = (id) => S().project.scenes.find((s) => s.id === id);
  const nodeOf = (sid, pred) => sc(sid).graph.nodes.find(pred);
  const shaderOf = (sid) => nodeOf(sid, (n) => n.type === 'shader' && !n.data.fx);
  const arr = (v) => (Array.isArray(v) ? v : [v]);
  const set = (nid, vals) => S().setParams(nid, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, arr(v)])), 0);
  const key = (sid, nid, param, keys) => {
    const n = arr(keys[0][1]).length;
    for (let c = 0; c < n; c++) S().setCurve(paramPath(sid, nid, param, c), { keys: keys.map(([t, v, interp]) => ({ t, v: arr(v)[c], interp: interp ?? 'smooth' })) });
  };
  const mod = (sid, nid, param, m, comps = [0]) => S().setModulator(comps.map((c) => paramPath(sid, nid, param, c)), m);
  const fx = (sid, k, vals = {}) => {
    S().addEffect(sid, k);
    const id = S().selectedNodeId;
    set(id, vals);
    return id;
  };
  const obj = (sid, type, data, vals = {}, name) => {
    S().addObject(sid, type, data, name);
    const id = S().selectedNodeId;
    set(id, vals);
    return id;
  };
  const textOf = (sid) => nodeOf(sid, (n) => n.type === 'text');
  const cam = (sid) => nodeOf(sid, (n) => n.type === 'camera');
  const r3d = (sid) => nodeOf(sid, (n) => n.type === 'render3d');
  const wire = (sid, from, fp, to, tp) => S().connectPorts(sid, from, fp, to, tp);
  const deform = (nid, preset) => S().applyPreset(nid, preset);
  const arrayOf = (sid, nid, vals = {}) => {
    S().makeArray(sid, nid);
    const id = S().selectedNodeId;
    set(id, vals);
    return id;
  };
  const BODY = { dynamic: 1, static: 2, kinematic: 3 };
  const ARRAY = { line: 0, grid: 1, circle: 2, spiral: 3, scatter: 4, sphere: 5 };
  const SHAPE = { box: 0, sphere: 1, torus: 2, knot: 3, ico: 4, plane: 5, cylinder: 6 };
  const STYLE = { shaded: 0, wire: 1, outlines: 2, hidden: 3, shadedLines: 4 };
  const MAP = { uv: 0, screen: 1, refract: 2, reflect: 3 };
  const chrome = (sid, nid, bgId, extra = {}) => {
    wire(sid, bgId, 'image', nid, 'image');
    set(nid, { metalness: 1, roughness: 0.18, mapMode: MAP.reflect, mapAmount: 0.85, mapGlow: 0.25, mapRefract: 0.2, ...extra });
  };

  // ===== 1. Presents (bars 1-5): starfield, typewriter credits =====
  const s1 = scene('3d', 'starfield', 'Presents');
  set(shaderOf(s1).id, { speed: 0.35 });
  const t1 = textOf(s1).id;
  S().setNodeData(t1, { text: 'MSPACEMEDIA' });
  set(t1, { position: [0, 0.75, 0], size: 0.62, color: [0.85, 0.9, 1], emissive: [0.4, 0.5, 1], emissiveIntensity: 0.6, metalness: 0.6, roughness: 0.3 });
  key(s1, t1, 'reveal', [[0, 0, 'linear'], [L(2), 1]]);
  const t1b = obj(s1, 'text', { text: 'PRESENTS' }, { position: [0, 0.05, 0], size: 0.26, color: [1, 0.55, 0.9], emissive: [1, 0.3, 0.8], emissiveIntensity: 1.2 });
  key(s1, t1b, 'reveal', [[L(2), 0, 'linear'], [L(3), 1]]);
  key(s1, cam(s1).id, 'position', [[0, [0, 0.6, 8]], [L(4), [0, 0.5, 4.6]]]);
  fx(s1, 'outerglow', { color: [0.5, 0.4, 1], intensity: 1.2, radius: 0.5 });
  fx(s1, 'bloom');

  // ===== 2. Title (bars 5-10): chrome logo assembles over synthwave mountains =====
  const s2 = scene('3d', 'synthwave', 'Title');
  const bg2 = shaderOf(s2).id;
  set(bg2, { speed: 0.8 });
  const t2 = textOf(s2).id;
  S().setNodeData(t2, { text: "SLIDE'N'DRIVE" });
  set(t2, { position: [0, 0.75, 0], size: 0.62, depth: 0.35, bevel: 0.03, color: [1, 0.85, 1] });
  chrome(s2, t2, bg2);
  key(s2, t2, 'scatter', [[0, 3], [L(3), 0], [L(4.5), 0, 'ramp'], [L(5), 1.2]]);
  key(s2, t2, 'letterSpin', [[0, 540], [L(3), 0]]);
  key(s2, cam(s2).id, 'position', [[0, [-3, 1.6, 6]], [L(5), [2.5, 0.9, 4.2]]]);
  // a ring of chrome balls orbiting the logo, hopping on the beat one after another (Array: circle)
  const orb2 = obj(s2, 'mesh', {}, { shape: SHAPE.sphere, detail: 2, size: 0.32 });
  chrome(s2, orb2, bg2, { color: [1, 0.75, 0.95] });
  const ring2 = arrayOf(s2, orb2, { mode: ARRAY.circle, count: 14, radius: 2.8, position: [0, 0.75, 0], rotation: [12, 0, 0], beatBounce: 0.8, reveal: 0 });
  key(s2, ring2, 'reveal', [[L(1), 0, 'linear'], [L(3), 1]]);
  mod(s2, ring2, 'rotation', { source: 'saw', amount: 360, rate: 16 }, [1]);
  fx(s2, 'bloom');
  const rgb2 = fx(s2, 'rgbsplit', { amount: 0 });
  mod(s2, rgb2, 'amount', { source: 'hit', amount: 0.012, sharpness: 4 });

  // ===== 3. Tunnel (bars 10-18): the drop =====
  const s3 = scene('shader', 'blocktunnel', 'Block tunnel');
  set(shaderOf(s3).id, { speed: 3.2, twist: 0.6, bassPump: 0.6, beatFlash: 0.35, glow: 0.7, paletteMix: 0.3, background: [0.02, 0, 0.06], blockColor: [0.95, 0.35, 0.75], tint: [0.1, 0.8, 1], fog: 0.02 });
  const zb3 = fx(s3, 'zoomblur', { strength: 0.15, onBeat: 1 });
  const rgb3 = fx(s3, 'rgbsplit', { amount: 0 });
  mod(s3, rgb3, 'amount', { source: 'hit', amount: 0.015, sharpness: 5 });

  // ===== 4. Kaliset x ring wormhole (bars 18-26): merge layers =====
  const s4 = scene('shader', 'kali', 'Kali x Wormhole');
  const kali = shaderOf(s4).id;
  set(kali, { speed: 1.2 });
  const wpre = presetByKey('wormhole');
  S().addNode(s4, 'shader', { name: wpre.label, data: { code: wpre.code } });
  const worm = S().selectedNodeId;
  const merge = fx(s4, 'merge', { mode1: 3, opacity1: 0.8, key1: 0.15 });
  wire(s4, worm, 'image', merge, 'iChannel1');
  mod(s4, merge, 'opacity1', { source: 'lfo', amount: 0.35, rate: 16 });
  fx(s4, 'bloom');
  S().tidyGraph(s4);

  // ===== 5. Vector knot (bars 26-34): hidden-line torus knot over a checker world =====
  const s5 = scene('3d', 'checker', 'Vector knot');
  S().removeNode(textOf(s5).id);
  const knot = obj(s5, 'mesh', {}, { shape: SHAPE.knot, detail: 0, position: [0, 0.9, -2], size: 0.9, body: BODY.kinematic, style: STYLE.wire, color: [0.1, 1, 0.85], emissive: [0.1, 1, 0.85], emissiveIntensity: 1.5, lineColor: [0.1, 1, 0.85], lineIntensity: 1.2 });
  mod(s5, knot, 'rotation', { source: 'saw', amount: 360, rate: 16 }, [1]);
  mod(s5, knot, 'rotation', { source: 'saw', amount: 180, rate: 32 }, [0]);
  mod(s5, knot, 'size', { source: 'hit', amount: 0.12, sharpness: 5 });
  // the knot spins behind a wall of vector cubes, then rams through it on bar 4 and the cubes rain down
  key(s5, knot, 'position', [[0, [0, 0.9, -2]], [L(3.75), [0, 0.9, -2.3], 'ramp'], [L(4), [0, 0.9, 2.2]], [L(8), [0, 1.1, 1.0]]]);
  const cube5 = obj(s5, 'mesh', {}, { shape: SHAPE.box, detail: 0, size: 0.4, style: STYLE.outlines, lineColor: [1, 0.25, 0.85], lineIntensity: 1.3 });
  arrayOf(s5, cube5, { mode: ARRAY.grid, grid: [9, 6, 1], spacing: [0.42, 0.42, 0.42], center: 0, position: [-1.68, 0.2, 0.6], body: BODY.dynamic, mass: 0.6, bounce: 0.15, friction: 0.6 });
  set(r3d(s5).id, { simStart: L(3.7), floorBounce: 0.2 });
  key(s5, cam(s5).id, 'position', [[0, [0, 1.4, 6]], [L(8), [0, 2.2, 4.4]]]);
  fx(s5, 'bloom');

  // ===== 6. Menger flythrough (bars 34-42) =====
  const s6 = scene('shader', 'menger', 'Menger');
  set(shaderOf(s6).id, { speed: 1.4, beatFlash: 0.5, turnEvery: 4, seed: 7, color: [0.15, 0.2, 0.55], glowColor: [1, 0.3, 0.8], glow: 1.6, fog: 0.04 });
  const rgb6 = fx(s6, 'rgbsplit', { amount: 0 });
  mod(s6, rgb6, 'amount', { source: 'hit', amount: 0.012, sharpness: 5 });

  // ===== 7. Greetings (bars 42-50): copper bars, bouncing gold text, sine scroller =====
  const s7 = scene('3d', 'copper', 'Greetings');
  const t7 = textOf(s7).id;
  S().setNodeData(t7, { text: 'GREETINGS' });
  set(t7, { position: [0, 1.1, 0], size: 0.7, color: [1, 0.8, 0.3], metalness: 0.9, roughness: 0.25, waveAmp: 0.25, waveFreq: 1.2, beatBounce: 0.35, emissive: [1, 0.5, 0.1], emissiveIntensity: 0.4 });
  chrome(s7, t7, shaderOf(s7).id, { mapAmount: 0.5, color: [1, 0.8, 0.3] });
  const scr = fx(s7, 'scroller', { y: 0.18, size: 0.12, speed: 0.55, waveAmp: 0.5, rainbow: 1, mirror: 1 });
  S().setNodeData(scr, { text: "SLIDE'N'DRIVE  ***  GREETINGS FLY OUT TO ALL DEMOSCENERS, PIXEL PUSHERS, TRACKER WIZARDS AND SHADER CODERS  ***  MADE IN THE BROWSER WITH DEMOTOOL - OPEN SOURCE AT GITHUB.COM/MSPACEMEDIA/DEMOTOOL  ***  KEEP THE SCENE ALIVE!          " });
  fx(s7, 'bloom');

  // ===== 8. Spike ball (bars 50-58): chrome sphere spiking to the music =====
  const s8 = scene('3d', 'hexgrid', 'Spike ball');
  S().removeNode(textOf(s8).id);
  const bg8 = shaderOf(s8).id;
  const ball = obj(s8, 'mesh', {}, { shape: SHAPE.sphere, detail: 5, position: [0, 0.8, 0], size: 1.1 });
  deform(ball, 'spikes');
  chrome(s8, ball, bg8, { color: [0.9, 0.95, 1] });
  mod(s8, ball, 'rotation', { source: 'saw', amount: 360, rate: 32 }, [1]);
  key(s8, cam(s8).id, 'position', [[0, [-4, 2, 4]], [L(4), [0, 0.6, 5.5]], [L(8), [4, 2.2, 3.5]]]);
  obj(s8, 'particles', {}, {
    position: [0, 0.8, 0], emitShape: 1, emitSize: [1, 1, 1], rate: 25, burstHit: 70, speed: 5, speedRandom: 0.5, spread: 180,
    gravity: [0, -3, 0], drag: 1.2, life: 1.4, lifeRandom: 0.4, sizeStart: 0.05, sizeEnd: 0, stretch: 0.12, particle: 3,
    colorStart: [0.4, 0.9, 1], colorEnd: [1, 0.2, 0.8], glow: 2.5,
  }, 'Sparks');
  fx(s8, 'outerglow', { intensity: 1.3, radius: 0.45, hueCycle: 0.3, beatPulse: 0.8 });
  fx(s8, 'bloom');

  // ===== 9. Kaleido rings (bars 58-61) =====
  const s9 = scene('shader', 'plasmarings', 'Kaleido rings');
  const k9 = fx(s9, 'kaleido', { segments: 8 });
  mod(s9, k9, 'angle', { source: 'saw', amount: 360, rate: 8 });

  // ===== 10. Breakdown (bars 61-66): aurora, outline logo, zoom-blur build =====
  const s10 = scene('3d', 'aurora', 'Breakdown');
  const t10 = textOf(s10).id;
  S().setNodeData(t10, { text: "SLIDE'N'DRIVE" });
  set(t10, { position: [0, 0.7, 0], size: 0.55, style: STYLE.outlines, lineColor: [0.6, 1, 0.8], lineIntensity: 2.5, edgeAngle: 25 });
  key(s10, t10, 'reveal', [[0, 0, 'linear'], [L(2), 1]]);
  key(s10, cam(s10).id, 'position', [[0, [0, 0.7, 7]], [L(5), [0, 0.7, 3.2]]]);
  const zb10 = fx(s10, 'zoomblur', { strength: 0 });
  key(s10, zb10, 'strength', [[L(3), 0, 'ramp'], [L(5), 0.7]]);
  fx(s10, 'bloom');

  // ===== 11. Dot sphere (bar 72) =====
  const s11 = scene('shader', 'dotsphere', 'Dot sphere');

  // ===== 12. Finale (bars 73-77): exploding logo on the kicks, credits =====
  const s12 = scene('3d', 'sunburst', 'Finale');
  const bg12 = shaderOf(s12).id;
  const t12 = textOf(s12).id;
  S().setNodeData(t12, { text: "SLIDE'N'DRIVE" });
  set(t12, { position: [0, 2.4, 0], size: 0.6, depth: 0.9, body: BODY.dynamic, perLetter: 1, mass: 1, bounce: 0.05, friction: 1.2 });
  chrome(s12, t12, bg12, { color: [1, 0.9, 0.8] });
  // every kick throws the letters up a little
  mod(s12, t12, 'push', { source: 'hit', amount: 11, sharpness: 9 }, [1]);
  // the last bar blows the logo apart
  key(s12, t12, 'push', [[L(3), [0, 0, 0], 'step'], [L(3) + 0.01, [0, 45, 12], 'step'], [L(3) + 0.2, [0, 0, 0], 'step']]);
  set(t12, { spinVelocity: [0, 0, 0] });
  set(r3d(s12).id, { simStart: 0, gravity: [0, -12, 0] });
  obj(s12, 'particles', {}, {
    position: [0, 0, -0.8], emitShape: 3, emitSize: [2.5, 0.5, 0.5], rate: 0, burstHit: 40, speed: 6.5, speedRandom: 0.4, spread: 30,
    gravity: [0, -7, 0], drag: 0.6, life: 2.2, sizeStart: 0.045, sizeEnd: 0.03, spinRate: 720, particle: 1,
    colorStart: [1, 0.8, 0.3], colorEnd: [1, 0.3, 0.7], colorRandom: 0.5, glow: 2.5, floor: 1,
  }, 'Confetti');
  set(bg12, { colA: [0.35, 0.05, 0.4], colB: [0.95, 0.4, 0.15] });
  obj(s12, 'text', { text: 'MSPACEMEDIA 2026  -  MADE WITH DEMOTOOL' }, { position: [0, 0.12, 1.1], size: 0.16, color: [1, 1, 1], emissive: [1, 1, 1], emissiveIntensity: 0.5 });
  key(s12, cam(s12).id, 'position', [[0, [0, 0.9, 5]], [L(4), [0, 1.1, 6.5]]]);
  fx(s12, 'bloom');
  const st12 = fx(s12, 'strobe', { amount: 0 });
  mod(s12, st12, 'amount', { source: 'hit', amount: 0.5, sharpness: 8 });

  // ===== shared look: grain + vignette, LINKED across every scene =====
  const g = fx(s1, 'grain', { amount: 0.06 });
  const v = fx(s1, 'vignette', { strength: 0.5 });
  S().copyNodes(s1, [g, v]);
  S().pasteNodes(S().project.scenes.filter((x) => x.id !== s1).map((x) => x.id), 'link');

  // ===== timeline =====
  const clip = (sid, fromBar, toBar, transition, opts = {}) => ({
    id: newId('clip'), sceneId: sid, start: B(fromBar), duration: L(toBar - fromBar), track: opts.track ?? 0,
    ...(transition ? { transition } : {}), ...(opts.out ? { transitionOut: opts.out } : {}), ...(opts.offset ? { offset: opts.offset } : {}),
  });
  const T = (type, bars) => ({ type, duration: L(bars) });
  const clips = [
    clip(s1, 1, 5.25, T('fadeblack', 1)),
    clip(s2, 5, 10, T('crossfade', 0.25), { track: 1 }),
    clip(s3, 10, 18, T('flash', 0.25)),
    clip(s4, 18, 26, T('crossfade', 1), { track: 1 }),
    clip(s5, 26, 34, T('wipe', 0.5)),
    clip(s6, 34, 42, T('flash', 0.25), { track: 1 }),
    clip(s7, 42, 50, T('zoom', 0.5)),
    clip(s8, 50, 58, T('crossfade', 0.5), { track: 1 }),
    clip(s9, 58, 61, T('flash', 0.25)),
    clip(s10, 61, 66, T('fadeblack', 0.5), { track: 1 }),
    // climax: one-bar cuts back through the best scenes
    clip(s3, 66, 67, T('flash', 0.125), { offset: L(4) }),
    clip(s4, 67, 68, T('flash', 0.125), { offset: L(5), track: 1 }),
    clip(s6, 68, 69, T('flash', 0.125), { offset: L(6) }),
    clip(s8, 69, 70, T('flash', 0.125), { offset: L(3), track: 1 }),
    clip(s5, 70, 71, T('flash', 0.125), { offset: L(5) }),
    clip(s3, 71, 72, T('flash', 0.125), { offset: L(7), track: 1 }),
    clip(s11, 72, 73, T('cut', 0)),
    clip(s12, 73, 77, T('flash', 0.25), { track: 1 }),
  ];
  const end = Math.min(B(77), 126.4);
  clips.at(-1).duration = end - clips.at(-1).start;
  S().setProject({ ...S().project, timeline: { clips } });
  S().setDuration(end);
  S().setMeta({ title: "Slide'n'Drive", author: 'mspacemedia' });

  // master fade to black over the tail
  const video = S().project.master.find((n) => n.type === 'video');
  S().setCurve(paramPath('master', video.id, 'fade', 0), { keys: [{ t: B(76), v: 0, interp: 'smooth' }, { t: end - 0.1, v: 1, interp: 'linear' }] });
  S().selectScene(s1);

  await sleep(1500);
  const errs = Object.entries(S().compileErrors).filter(([, e]) => e?.length);

  // ---- outputs ----
  const project = S().project;
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project));
  for (const a of project.assets) zip.file(`assets/${a.id}/${a.name}`, await getAsset(a.id));
  const zipB64 = await zip.generateAsync({ type: 'base64', compression: 'STORE' });
  const html = await exportHtml();
  const htmlText = await html.blob.text();
  return {
    bpm, beatOffset, threshold, hits: rt.hitData.times.length,
    scenes: project.scenes.map((s) => s.name), clips: clips.length, end,
    errs: errs.map(([id, e]) => `${id}: ${e[0].message ?? JSON.stringify(e[0])}`),
    zipB64, htmlText, missing: html.missing,
  };
}, fs.readFileSync(MP3).toString('base64'));

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'slidendrive.demo.zip'), Buffer.from(result.zipB64, 'base64'));
fs.writeFileSync(path.join(OUT, 'index.html'), result.htmlText);
delete result.zipB64;
delete result.htmlText;
console.log(JSON.stringify(result, null, 1));
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
await browser.close();
