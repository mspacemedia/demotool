// Builds the hero of the demotool.space landing page from DemoTool's own preset shaders, so the page shows exactly
// what the editor ships. For each preset in HERO it:
//   - takes the code from src/engine/shaderLibrary*.ts and wraps it like the engine does (buildFragment: includes,
//     builtin uniforms, Shadertoy names), with every [expose] parameter baked in as a constant (default or override);
//   - compiles and renders it in Chrome, writing stills/<key>.webp (shown before WebGL starts / without WebGL)
//     and, for the first preset, og.jpg (social preview);
//   - rewrites the site's index.html: the HERO data block, the preset buttons, the first still and name;
//   - if the dev server is running, screenshots the editor with the showcase open (editor.webp).
// The site itself is not part of this repo (it is gitignored); point SITE at its folder.
// Usage: node scripts/build-site.mjs [siteDir]      (default: ./demotool-space-site)
//        HERO_KEYS=wormhole,kali,... to try other presets.  Needs puppeteer-core and a local Chrome (CHROME=path).
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const SITE = path.resolve(process.argv[2] ?? process.env.SITE ?? path.join(ROOT, 'demotool-space-site'));
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

/** The hero presets: library key, display name, tab label, time of the still, parameter overrides. */
let HERO = [
  { key: 'wormhole', name: 'RING WORMHOLE', tab: 'Wormhole', t: 6 },
  { key: 'synthwave', name: 'SYNTHWAVE MOUNTAINS', tab: 'Synthwave', t: 4 },
  { key: 'kali', name: 'KALISET FRACTAL FLIGHT', tab: 'Kaliset', t: 5 },
];
if (process.env.HERO_KEYS) HERO = process.env.HERO_KEYS.split(',').map((key) => ({ key, name: key.toUpperCase(), tab: key, t: 5 }));

const STILL_W = 1000, STILL_H = 740; // matches the <img> in the page
const OG_W = 1200, OG_H = 630;
const DEV_URL = process.env.DEV_URL ?? 'http://localhost:5173/';
const EDITOR_SCENE = 'Greetings'; // showcase scene shown in the editor screenshot (editor.webp)...
const EDITOR_AT = 5; // ...this many seconds into its clip
const BPM = 120;// the page fakes a beat: uBeat, uHit and a pulsing uFFT, so music-reactive presets move

// ---- shader sources, through the engine's own code
const vite = await createServer({ root: ROOT, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
const { SHADER_PRESETS } = await vite.ssrLoadModule('/src/engine/shaderLibrary.ts');
const { buildFragment, parseUniforms } = await vite.ssrLoadModule('/src/engine/shaders/glsl.ts');
await vite.close();

const glslNum = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
function heroFragment(h) {
  const preset = SHADER_PRESETS.find((p) => p.key === h.key);
  if (!preset) throw Error(`no shader preset "${h.key}" (keys: ${SHADER_PRESETS.map((p) => p.key).join(', ')})`);
  if (/\b(iChannel\d|uPrev)\b/.test(preset.code)) console.warn(`  ${h.key}: uses textures/feedback, which the page does not provide`);
  let src = buildFragment(preset.code).source;
  for (const u of parseUniforms(preset.code)) {
    const v = h.params?.[u.name] ?? u.default;
    const vals = (Array.isArray(v) ? v : [v]).map((x) => (u.type === 'int' ? String(Math.round(x)) : glslNum(x)));
    const value = u.size === 1 ? vals[0] : `${u.type}(${vals.join(', ')})`;
    const decl = new RegExp(`^\\s*uniform\\s+(?:(?:lowp|mediump|highp)\\s+)?${u.type}\\s+${u.name}\\s*;`, 'm');
    if (!decl.test(src)) throw Error(`${h.key}: cannot find the declaration of ${u.name}`);
    src = src.replace(decl, `const ${u.type} ${u.name} = ${value};`);
  }
  return { label: preset.label, frag: src };
}
const shaders = HERO.map((h) => ({ ...h, ...heroFragment(h) }));

// ---- render stills (and check every shader compiles) in real Chrome
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--use-angle=d3d11'] });
const page = await browser.newPage();
await page.setContent('<canvas id="c"></canvas>');
const shots = await page.evaluate(
  async (shaders, sizes, BPM) => {
    const canvas = document.getElementById('c');
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) return { error: 'no WebGL2 in headless Chrome' };
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      return s;
    };
    const vs = sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 position;void main(){gl_Position=vec4(position,0.,1.);}');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const out = [];
    for (const s of shaders) {
      let p;
      try {
        p = gl.createProgram();
        gl.attachShader(p, vs);
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, s.frag));
        gl.bindAttribLocation(p, 0, 'position');
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      } catch (e) {
        out.push({ key: s.key, error: String(e.message ?? e) });
        continue;
      }
      gl.useProgram(p);
      const shot = {};
      for (const [name, w, h, type, q] of sizes) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
        const u = (n) => gl.getUniformLocation(p, n);
        const t = s.t, beat = (t * BPM) / 60, pulse = Math.pow(1 - (beat % 1), 4);
        for (const n of ['uTime', 'uLocalTime', 'uShaderTime']) gl.uniform1f(u(n), t);
        gl.uniform1f(u('uBeat'), beat);
        gl.uniform2f(u('uResolution'), w, h);
        gl.uniform4f(u('uFFT'), 0.15 + 0.7 * pulse, 0.1 + 0.4 * pulse, 0.25, 0.15);
        gl.uniform1f(u('uHit'), pulse);
        gl.uniform1f(u('uTimeDelta'), 1 / 60);
        gl.uniform1i(u('uFrame'), Math.round(t * 60));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        shot[name] = canvas.toDataURL(type, q);
      }
      out.push({ key: s.key, ...shot });
    }
    return out;
  },
  shaders.map(({ key, t, frag }) => ({ key, t, frag })),
  [
    ['still', STILL_W, STILL_H, 'image/webp', 0.82],
    ['og', OG_W, OG_H, 'image/jpeg', 0.88],
  ],
  BPM,
);
// ---- the editor itself, with the showcase open on a scene (needs `npm run dev`; skipped if it isn't running)
let editorShot = null;
try {
  const editor = await browser.newPage();
  await editor.setViewport({ width: 1600, height: 900 });
  await editor.goto(DEV_URL, { waitUntil: 'networkidle0', timeout: 20000 }); // a fresh profile opens the showcase
  editorShot = await editor.evaluate(async (sceneName, EDITOR_AT) => {
    const urls = performance.getEntriesByType('resource').map((e) => e.name);
    const find = (p) => urls.find((u) => new URL(u).pathname === p) ?? p;
    const rt = await import(find('/src/editor/runtime.ts'));
    const { useEditor } = await import(find('/src/editor/store/store.ts'));
    await rt.ready;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 50 && !useEditor.getState().project.scenes.some((s) => s.name === sceneName); i++) await sleep(200);
    const scene = useEditor.getState().project.scenes.find((s) => s.name === sceneName);
    if (!scene) return null;
    useEditor.getState().selectScene(scene.id); // shows its graph and inspector
    await sleep(500);
    const clip = useEditor.getState().project.timeline.clips.find((c) => c.sceneId === scene.id);
    if (clip) rt.transport.seek(clip.start + Math.min(EDITOR_AT, clip.duration * 0.9));
    [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Fit')?.click(); // frame the graph
    await sleep(2500); // shaders compiled, frame rendered
    return true;
  }, EDITOR_SCENE, EDITOR_AT);
  if (editorShot) editorShot = await editor.screenshot({ type: 'webp', quality: 80 });
  else console.warn(`  editor: no scene "${EDITOR_SCENE}" in the project the editor opened; editor.webp left as it is`);
} catch (e) {
  console.warn(`  editor: not captured (${e.message.split('\n')[0]}); start \`npm run dev\` to refresh editor.webp`);
}
await browser.close();
if (shots.error) throw Error(shots.error);
const failed = shots.filter((s) => s.error);
if (failed.length) {
  for (const f of failed) console.error(`${f.key} does not compile:\n${f.error}`);
  process.exit(1);
}

// ---- write the site
const b64 = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
fs.mkdirSync(path.join(SITE, 'stills'), { recursive: true });
for (const s of shots) fs.writeFileSync(path.join(SITE, 'stills', `${s.key}.webp`), b64(s.still));
fs.writeFileSync(path.join(SITE, 'og.jpg'), b64(shots[0].og));
if (editorShot) fs.writeFileSync(path.join(SITE, 'editor.webp'), editorShot);

const indexPath = path.join(SITE, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
const swap = (re, text, what) => {
  if (!re.test(html)) throw Error(`index.html: cannot find ${what}`);
  html = html.replace(re, typeof text === 'function' ? text : () => text);
};
const data = shaders.map(({ key, name, t, frag }) => ({ key, name, t, still: `stills/${key}.webp`, frag }));
swap(/\/\*@hero\*\/[\s\S]*?\/\*@end-hero\*\//, `/*@hero*/const HERO=${JSON.stringify(data)};/*@end-hero*/`, 'the /*@hero*/ block');
const buttons = shaders
  .map((s, i) => `<button class="preset" data-shader="${i}" aria-pressed="${i === 0}">${String(i + 1).padStart(2, '0')} / ${s.tab}</button>`)
  .join('');
swap(/(<div class="presets"[^>]*>)[\s\S]*?(<\/div>)/, (_, open, close) => open + buttons + close, 'the preset buttons');
swap(/<img id="shaderStill" src="[^"]*"/, `<img id="shaderStill" src="stills/${shaders[0].key}.webp"`, 'the still <img>');
swap(/<b id="shader-name">[^<]*<\/b>/, `<b id="shader-name">${shaders[0].name}</b>`, 'the shader name');
fs.writeFileSync(indexPath, html);

const kb = (p) => `${Math.round(fs.statSync(p).size / 1024)} KB`;
for (const s of shaders) console.log(`${s.key.padEnd(12)} ${s.label.padEnd(40)} stills/${s.key}.webp ${kb(path.join(SITE, 'stills', `${s.key}.webp`))}`);
if (editorShot) console.log(`editor.webp ${kb(path.join(SITE, 'editor.webp'))} (scene "${EDITOR_SCENE}")`);
console.log(`og.jpg ${kb(path.join(SITE, 'og.jpg'))}, index.html ${kb(indexPath)}  ->  ${SITE}`);
