// Builds the standalone demo player into ONE self-contained HTML file (JS, CSS and the default font inlined).
// The editor's "Export HTML" fetches it and injects the project + assets.
// The physics engines are copied next to it as rapier.mjs and rapier2d.mjs, and the tracker player as libopenmpt.mjs; the exporter
// embeds each one only in demos that need it.
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const outDir = fileURLToPath(new URL('./public/_player', import.meta.url));

function copyRapier(): Plugin {
  return {
    name: 'copy-rapier',
    closeBundle() {
      copyFileSync(fileURLToPath(new URL('./node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs', import.meta.url)), `${outDir}/rapier.mjs`);
      copyFileSync(fileURLToPath(new URL('./node_modules/@dimforge/rapier2d-compat/dist/rapier.mjs', import.meta.url)), `${outDir}/rapier2d.mjs`);
      copyFileSync(fileURLToPath(new URL('./node_modules/chiptune3/libopenmpt.worklet.js', import.meta.url)), `${outDir}/libopenmpt.mjs`);
    },
  };
}

export default defineConfig({
  root: 'src/player',
  base: './',
  publicDir: false,
  plugins: [viteSingleFile(), copyRapier()],
  build: {
    outDir,
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 5000,
  },
});
