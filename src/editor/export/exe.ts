// "Export .exe": the prebuilt native player shell (player-shell/, Rust + WebView2) with the HTML player appended.
// Layout read back by the shell: [shell exe][demo html][b"DEMOTOOL"][u64 LE html length].
import { exportHtml } from './html';

export async function exportExe(onProgress?: (msg: string) => void): Promise<{ blob: Blob; bytes: number; missing: string[] }> {
  onProgress?.('Loading native player…');
  const res = await fetch(`${import.meta.env.BASE_URL}_shell/demo-player.exe`, { cache: 'no-store' });
  if (!res.ok) throw new Error('The native player shell is not built yet. Run "npm run build:shell" once (needs Rust; the MSVC build tools are already on this machine).');
  const shell = await res.arrayBuffer();
  const html = await exportHtml(onProgress);
  const htmlBytes = await html.blob.arrayBuffer();
  const footer = new Uint8Array(16);
  footer.set(new TextEncoder().encode('DEMOTOOL'), 0);
  new DataView(footer.buffer).setBigUint64(8, BigInt(htmlBytes.byteLength), true);
  const blob = new Blob([shell, htmlBytes, footer], { type: 'application/vnd.microsoft.portable-executable' });
  return { blob, bytes: blob.size, missing: html.missing };
}
