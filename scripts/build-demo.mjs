// Rebuilds the published showcase demo from its source, public/demo/slidendrive.demo.zip (a project edited in
// the editor). Opens it in the editor (which migrates it to the current project format), then writes
//   public/demo/slidendrive.demo.zip  (opened by the editor on a first visit, and by ?demo)
//   public/demo/index.html            (standalone HTML player, the "watch" link)
// Run it after engine or player changes so the published player is current.
// To publish a new edit: Save it from the editor and run  node scripts/build-demo.mjs path/to/edit.demo.zip
// Usage: npm run dev (in another terminal), then  npm run build:demo [-- source.demo.zip]
// Needs puppeteer-core and a local Chrome (set CHROME=path to override).
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const OUT = path.join(ROOT, 'public', 'demo');
const SRC = path.resolve(process.argv[2] ?? path.join(OUT, 'slidendrive.demo.zip'));
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL_ = process.env.DEV_URL ?? 'http://localhost:5173/';

// The exported HTML embeds public/_player, which is otherwise only rebuilt when the dev server starts: rebuild it,
// or engine changes made while the dev server runs (e.g. a new scroller path) are missing from the published demo.
execSync('npm run build:player', { cwd: ROOT, stdio: 'inherit' });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--use-angle=d3d11'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !m.text().includes('favicon') && errors.push(m.text().slice(0, 300)));
await page.goto(URL_ + '?nodemo', { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 1000));

const result = await page.evaluate(async (b64) => {
  const urls = performance.getEntriesByType('resource').map((e) => e.name);
  const find = (p) => urls.find((u) => new URL(u).pathname === p) ?? p;
  const rt = await import(find('/src/editor/runtime.ts'));
  const persist = await import(find('/src/editor/io/persist.ts'));
  const { useEditor } = await import(find('/src/editor/store/store.ts'));
  const { exportHtml } = await import(find('/src/editor/export/html.ts'));
  const { getAsset } = await import(find('/src/editor/io/assets.ts'));
  const JSZip = (await import(find('/node_modules/.vite/deps/jszip.js'))).default;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await rt.ready;
  await persist.openProjectFile(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'source.demo.zip'));
  await sleep(3000); // music decoded, shaders compiled
  const project = useEditor.getState().project;
  const errs = Object.entries(useEditor.getState().compileErrors).filter(([, e]) => e?.length);
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project));
  for (const a of project.assets) zip.file(`assets/${a.id}/${a.name}`, await getAsset(a.id));
  const zipB64 = await zip.generateAsync({ type: 'base64', compression: 'STORE' });
  const html = await exportHtml();
  return {
    title: project.meta.title,
    assets: project.assets.map((a) => a.name),
    scenes: project.scenes.length,
    clips: project.timeline.clips.length,
    errs: errs.map(([id, e]) => `${id}: ${e[0].message ?? JSON.stringify(e[0])}`),
    zipB64,
    htmlText: await html.blob.text(),
    missing: html.missing,
  };
}, fs.readFileSync(SRC).toString('base64'));

// only the showcase track may be published (see .gitignore and the README)
const foreign = result.assets.filter((a) => /\.(mp3|wav|ogg|flac|m4a|aac|opus|mod|xm|s3m|it|mptm|mo3)$/i.test(a) && a !== 'slidendrive.mp3');
if (foreign.length) {
  console.error(`Refusing to publish music other than slidendrive.mp3: ${foreign.join(', ')}`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'slidendrive.demo.zip'), Buffer.from(result.zipB64, 'base64'));
fs.writeFileSync(path.join(OUT, 'index.html'), result.htmlText);
delete result.zipB64;
delete result.htmlText;
console.log(JSON.stringify(result, null, 1));
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
await browser.close();
