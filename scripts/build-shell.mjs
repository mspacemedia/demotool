// Builds the native Windows player shell (Rust + WebView2) and copies it to public/_shell/,
// where the editor's "Export .exe" picks it up. Needs Rust (MSVC toolchain); run once, or after changing player-shell/.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const crate = path.resolve('player-shell');
execSync('cargo build --release', { cwd: crate, stdio: 'inherit' });
const exe = path.join(crate, 'target', 'release', 'demo-player.exe');
const dst = path.resolve('public', '_shell');
fs.mkdirSync(dst, { recursive: true });
fs.copyFileSync(exe, path.join(dst, 'demo-player.exe'));
console.log(`build-shell: ${(fs.statSync(exe).size / 1024).toFixed(0)} KB -> public/_shell/demo-player.exe`);
