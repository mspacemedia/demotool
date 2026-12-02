// Copies three.js's Draco decoder into public/ so compressed glTF can be decoded offline (no CDN).
import fs from 'fs';
import path from 'path';

const src = path.resolve('node_modules/three/examples/jsm/libs/draco/gltf');
const dst = path.resolve('public/draco');
if (!fs.existsSync(src)) {
  console.warn('copy-decoders: three draco decoder not found, skipping');
  process.exit(0);
}
fs.mkdirSync(dst, { recursive: true });
for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log(`copy-decoders: ${fs.readdirSync(dst).length} files -> public/draco`);
