// Project thumbnails: the production as it looks at the playhead (no editor camera or grid), 320 x 180 JPEG.
import { canvas, engine, transport } from './runtime';

export const THUMB_W = 320;
export const THUMB_H = 180;

export function captureThumb(): string | null {
  if (!canvas.width || !canvas.height) return null;
  const view = engine.editorView;
  engine.editorView = null;
  try {
    engine.renderAt(transport.time());
    const out = document.createElement('canvas');
    out.width = THUMB_W;
    out.height = THUMB_H;
    const g = out.getContext('2d');
    if (!g) return null;
    // cover: crop the canvas to 16:9
    const ar = THUMB_W / THUMB_H;
    let sw = canvas.width;
    let sh = sw / ar;
    if (sh > canvas.height) {
      sh = canvas.height;
      sw = sh * ar;
    }
    g.drawImage(canvas, (canvas.width - sw) / 2, (canvas.height - sh) / 2, sw, sh, 0, 0, THUMB_W, THUMB_H);
    return out.toDataURL('image/jpeg', 0.75);
  } catch (err) {
    console.warn('Could not capture a thumbnail', err);
    return null;
  } finally {
    // the render loop draws the editor view again on its next frame
    engine.editorView = view;
  }
}
