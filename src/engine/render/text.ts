// 3D text: font outlines (opentype.js) -> extruded per-letter meshes, so each letter can be animated.
import opentype from 'opentype.js';
import * as THREE from 'three';
import orbitronUrl from '@fontsource/orbitron/files/orbitron-latin-900-normal.woff?url';
import pressStartUrl from '@fontsource/press-start-2p/files/press-start-2p-latin-400-normal.woff?url';
import silkscreenUrl from '@fontsource/silkscreen/files/silkscreen-latin-400-normal.woff?url';
import silkscreenBoldUrl from '@fontsource/silkscreen/files/silkscreen-latin-700-normal.woff?url';
import vt323Url from '@fontsource/vt323/files/vt323-latin-400-normal.woff?url';

export const DEFAULT_FONT = 'default';

/** Fonts that come with the tool (all SIL Open Font Licence). Keys are stored in a node's fontAssetId. */
export const BUILTIN_FONTS: { key: string; label: string; url: string }[] = [
  { key: DEFAULT_FONT, label: 'Orbitron (built-in)', url: orbitronUrl },
  { key: 'builtin:pressstart2p', label: 'Press Start 2P (8-bit pixel, built-in)', url: pressStartUrl },
  { key: 'builtin:silkscreen', label: 'Silkscreen (small pixel, built-in)', url: silkscreenUrl },
  { key: 'builtin:silkscreenbold', label: 'Silkscreen Bold (chunky pixel, built-in)', url: silkscreenBoldUrl },
  { key: 'builtin:vt323', label: 'VT323 (terminal, built-in)', url: vt323Url },
];
const builtinLoads = new Map<string, Promise<void>>();

const fonts = new Map<string, opentype.Font>();
const fontListeners = new Set<() => void>();

/** Notified when a font finishes loading (text nodes rebuild). */
export function onFontLoaded(fn: () => void): () => void {
  fontListeners.add(fn);
  return () => { fontListeners.delete(fn); };
}

/** CSS font families registered with the browser (for canvas-rendered text such as the scroller). */
const cssFamilies = new Map<string, string>();

export function registerFont(key: string, buffer: ArrayBuffer): void {
  fonts.set(key, opentype.parse(buffer));
  for (const listener of fontListeners) listener();
  if (typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
    const family = `demofont-${key.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    new FontFace(family, buffer.slice(0))
      .load()
      .then((face) => {
        document.fonts.add(face);
        cssFamilies.set(key, family);
        for (const listener of fontListeners) listener();
      })
      .catch((err) => console.warn('FontFace failed', err));
  }
}

/** CSS family for canvas text, or null while it is still loading (triggers the load). */
export function cssFontFamily(key: string): string | null {
  const fam = cssFamilies.get(key);
  if (fam) return fam;
  if (!fonts.has(key)) getFont(key); // kicks off the default font load
  return cssFamilies.get(key) ?? null;
}

export function getFont(key: string): opentype.Font | undefined {
  const f = fonts.get(key);
  if (f) return f;
  const builtin = BUILTIN_FONTS.find((b) => b.key === key);
  if (!builtin) return getFont(DEFAULT_FONT); // an imported font not loaded (yet): the default stands in
  if (!builtinLoads.has(key))
    builtinLoads.set(
      key,
      fetch(builtin.url)
        .then((r) => r.arrayBuffer())
        .then((buf) => registerFont(key, buf))
        .catch((err) => console.error(`Font ${builtin.label} failed to load`, err)),
    );
  // the default stands in while a built-in font loads
  return key === DEFAULT_FONT ? undefined : getFont(DEFAULT_FONT);
}

/** Resolves once a font (and the default that stands in for it) has loaded; imported fonts resolve at once. */
export async function loadFont(key: string): Promise<void> {
  getFont(key);
  await Promise.all([builtinLoads.get(DEFAULT_FONT), builtinLoads.get(key)]);
}

export interface Letter {
  char: string;
  /** glyph geometry, centred on its own middle (so letters pivot around their centre) */
  geometry: THREE.BufferGeometry;
  /** letter centre in text space (em units), before alignment */
  center: THREE.Vector2;
  line: number;
}

export interface TextLayout {
  letters: Letter[];
  lineWidths: number[];
  lineHeight: number;
}

const geoCache = new Map<string, { geometry: THREE.BufferGeometry; center: THREE.Vector2 }>();

function glyphGeometry(fontKey: string, glyph: opentype.Glyph, bevel: number) {
  const key = `${fontKey}|${glyph.index}|${bevel.toFixed(3)}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  const path = glyph.getPath(0, 0, 1); // 1 unit = 1 em, y down
  const sp = new THREE.ShapePath();
  for (const c of path.commands) {
    switch (c.type) {
      case 'M':
        sp.moveTo(c.x, -c.y);
        break;
      case 'L':
        sp.lineTo(c.x, -c.y);
        break;
      case 'Q':
        sp.quadraticCurveTo(c.x1, -c.y1, c.x, -c.y);
        break;
      case 'C':
        sp.bezierCurveTo(c.x1, -c.y1, c.x2, -c.y2, c.x, -c.y);
        break;
    }
  }
  // holes are found by containment (even-odd), so TrueType and CFF winding both work
  const shapes = sp.toShapes();
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: 1,
    curveSegments: 6,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.6,
    bevelSegments: 2,
  });
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const center = new THREE.Vector2((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2);
  geometry.translate(-center.x, -center.y, -0.5);
  const entry = { geometry, center };
  geoCache.set(key, entry);
  return entry;
}

/** Lay out text (supports \n) with kerning and tracking. Returns null until the font has loaded. */
export function layoutText(fontKey: string, text: string, bevel: number, tracking: number, lineHeight: number): TextLayout | null {
  const font = getFont(fontKey);
  if (!font) return null;
  // cache glyphs under the font actually used (an imported font may still be loading -> default)
  fontKey = fonts.has(fontKey) ? fontKey : DEFAULT_FONT;
  const upm = font.unitsPerEm;
  const letters: Letter[] = [];
  const lineWidths: number[] = [];
  text.split('\n').forEach((line, li) => {
    let x = 0;
    let prev: opentype.Glyph | null = null;
    for (const ch of line) {
      const glyph = font.charToGlyph(ch);
      if (prev) x += font.getKerningValue(prev, glyph) / upm;
      if (ch.trim()) {
        const g = glyphGeometry(fontKey, glyph, bevel);
        letters.push({ char: ch, geometry: g.geometry, center: new THREE.Vector2(x + g.center.x, g.center.y - li * lineHeight), line: li });
      }
      x += (glyph.advanceWidth ?? upm * 0.5) / upm + tracking;
      prev = glyph;
    }
    lineWidths.push(Math.max(0, x - tracking));
  });
  return { letters, lineWidths, lineHeight };
}
