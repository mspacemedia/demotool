// Text as 2D outlines: glyph paths from opentype.js (the same fonts as 3D Text and the Text effect), flattened to
// polylines. Holes in letters come out right through even-odd filling.
import type { ParamValues } from '../project';
import { DEFAULT_FONT, getFont } from '../render/text';
import { pathsBounds } from './geom';
import type { TextOutlines } from './nodes';
import type { Path2 } from './types';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;

const cache = new Map<string, TextOutlines>();

/** Points along a quadratic / cubic curve (the start point excluded). */
function curve(out: number[], x0: number, y0: number, pts: number[], cubic: boolean, size: number): void {
  const [x1, y1, x2, y2, x3 = 0, y3 = 0] = pts;
  const len = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + (cubic ? Math.hypot(x3 - x2, y3 - y2) : 0);
  const segs = Math.max(2, Math.min(24, Math.ceil(Math.sqrt(len * size) * 0.6)));
  for (let i = 1; i <= segs; i++) {
    const t = i / segs, u = 1 - t;
    if (cubic) out.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
    else out.push(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2);
  }
}

/** Outlines of the node's text in reference pixels, centred on 0 by its alignment. Null while the font loads. */
export function textPaths(p: ParamValues, data: Record<string, unknown>): TextOutlines | null {
  const text = String(data.text ?? '');
  const fontKey = String(data.fontAssetId ?? DEFAULT_FONT) || DEFAULT_FONT;
  const size = f1(p, 'fontSize', 120);
  const tracking = f1(p, 'tracking');
  const lineHeight = f1(p, 'lineHeight', 1.2);
  const align = Math.round(f1(p, 'align', 1));
  const font = getFont(fontKey);
  if (!font) return null;
  const key = `text:${fontKey}:${font.names.fullName?.en ?? ''}:${size}:${tracking}:${lineHeight}:${align}:${text}`;
  if (cache.has(key)) return cache.get(key)!;
  const upm = font.unitsPerEm;
  const paths: Path2[] = [];
  const letters: NonNullable<TextOutlines['letters']> = [];
  const lines = text.split('\n');
  lines.forEach((line, li) => {
    // advance widths first, for the alignment
    let width = 0;
    const glyphs = font.stringToGlyphs(line);
    glyphs.forEach((g, i) => {
      width += ((g.advanceWidth ?? upm * 0.5) / upm) * size + (i < glyphs.length - 1 ? tracking * size : 0);
      if (i > 0) width += (font.getKerningValue(glyphs[i - 1], g) / upm) * size;
    });
    let x = align === 0 ? 0 : align === 1 ? -width / 2 : -width;
    const baseline = -li * lineHeight * size + ((lines.length - 1) * lineHeight * size) / 2 - size * 0.35;
    glyphs.forEach((g, i) => {
      if (i > 0) x += (font.getKerningValue(glyphs[i - 1], g) / upm) * size;
      const first = paths.length;
      const cmds = g.getPath(x, 0, size).commands;
      let cur: number[] = [];
      let cx = 0, cy = 0;
      const flush = (closed: boolean) => {
        if (cur.length >= 6) paths.push({ pts: cur, closed });
        cur = [];
      };
      for (const c of cmds) {
        // opentype is y down: flip, and lift to the baseline
        if (c.type === 'M') {
          flush(true);
          cur.push(c.x, baseline - c.y);
          cx = c.x;
          cy = c.y;
        } else if (c.type === 'L') {
          cur.push(c.x, baseline - c.y);
          cx = c.x;
          cy = c.y;
        } else if (c.type === 'Q') {
          curve(cur, cx, baseline - cy, [c.x1, baseline - c.y1, c.x, baseline - c.y], false, size / 100);
          cx = c.x;
          cy = c.y;
        } else if (c.type === 'C') {
          curve(cur, cx, baseline - cy, [c.x1, baseline - c.y1, c.x2, baseline - c.y2, c.x, baseline - c.y], true, size / 100);
          cx = c.x;
          cy = c.y;
        } else if (c.type === 'Z') flush(true);
      }
      flush(true);
      if (paths.length > first) {
        // the letter around its own centre, named by glyph and size so repeated letters share geometry
        const own = paths.slice(first);
        const b = pathsBounds(own);
        const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
        letters.push({ paths: own.map((q) => ({ pts: q.pts.map((v, k) => v - (k % 2 ? cy : cx)), closed: q.closed })), key: `glyph:${fontKey}:${g.index}:${size}:${Math.round(cy * 100)}`, cx, cy });
      }
      x += ((g.advanceWidth ?? upm * 0.5) / upm) * size + tracking * size;
    });
  });
  const out: TextOutlines = { paths, key, letters };
  if (cache.size > 200) cache.clear();
  cache.set(key, out);
  return out;
}
