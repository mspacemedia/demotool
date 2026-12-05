// Text: plain 2D text over the input (titles, credits, "ROLF"). The text is drawn once into a texture (canvas 2D),
// with separately encoded coverage and exact letter indices for the typewriter reveal. A shader places, turns,
// colours, outlines and shadows it every frame, so all of those animate cheaply.
import * as THREE from 'three';
import type { ParamValues } from '../project';
import { fullscreenMaterial, type FullscreenPass, PingPong } from './passes';
import { cssFontFamily, DEFAULT_FONT } from './text';

const FONT_PX = 128;
const MAX_TEX = 4096;

const FRAG = `
uniform sampler2D tBg;
uniform bool useBg;
uniform bool uTransparent;
uniform sampler2D tText;
uniform vec2 uRes;
uniform vec2 uTex;        // texture size (px)
uniform float uRow;       // line height in texture px
uniform float uPad;       // empty margin round the text in the texture (px)
uniform float uLetters;   // number of letters
uniform vec2 uPos;        // anchor on screen (px)
uniform vec2 uAnchor;     // the same point in the texture (px from top left)
uniform float uK;         // screen px per texture px
uniform float uRot;
uniform bool uCrisp;
uniform vec3 uTop, uBottom, uOutlineColor, uShadowColor;
uniform float uOutline;   // texture px
uniform vec2 uShadow;     // texture px (x right, y down)
uniform float uReveal;    // letters shown (fractional: the next one fades in)
uniform float uOpacity;

float revealedCoverage(ivec2 pixel) {
  vec4 glyph = texelFetch(tText, clamp(pixel, ivec2(0), ivec2(uTex) - 1), 0);
  vec3 bytes = floor(glyph.rgb * 255.0 + 0.5);
  float index = dot(bytes, vec3(65536.0, 256.0, 1.0));
  return glyph.a * clamp(uReveal - index, 0.0, 1.0);
}

// Gate each sample by its letter index before filtering the coverage.
float textAt(vec2 t) {
  if (t.x < 0.0 || t.y < 0.0 || t.x >= uTex.x || t.y >= uTex.y) return 0.0;
  if (uReveal >= uLetters) return uCrisp ? texelFetch(tText, ivec2(t), 0).a : texture(tText, t / uTex).a;
  if (uCrisp) return revealedCoverage(ivec2(t));
  vec2 centered = t - 0.5;
  ivec2 p = ivec2(floor(centered));
  vec2 f = fract(centered);
  float top = mix(revealedCoverage(p), revealedCoverage(p + ivec2(1, 0)), f.x);
  float bottom = mix(revealedCoverage(p + ivec2(0, 1)), revealedCoverage(p + ivec2(1, 1)), f.x);
  return mix(top, bottom, f.y);
}

void main() {
  vec2 p = gl_FragCoord.xy - uPos;
  float cs = cos(-uRot), sn = sin(-uRot);
  p = vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y) / uK;
  vec2 t = uAnchor + vec2(p.x, -p.y);
  if (uCrisp) t = floor(t) + 0.5;
  bool transparent = uTransparent && !useBg;
  float opacity = transparent ? 1.0 : uOpacity;
  vec4 bg = useBg ? texture(tBg, gl_FragCoord.xy / uRes) : vec4(0.0, 0.0, 0.0, transparent ? 0.0 : 1.0);
  vec3 col = bg.rgb;
  float alpha = bg.a;
  if (uShadow != vec2(0.0)) {
    float s = textAt(t - uShadow);
    if (uOutline > 0.0) for (int i = 0; i < 12; i++) {
      float a = 6.2831853 * float(i) / 12.0;
      s = max(s, textAt(t - uShadow + uOutline * vec2(cos(a), sin(a))));
    }
    s *= opacity;
    col = mix(col, uShadowColor, s);
    alpha = transparent ? mix(alpha, 1.0, s) : max(alpha, s);
  }
  float f = textAt(t);
  if (uOutline > 0.0) {
    float o = f;
    for (int i = 0; i < 12; i++) {
      float a = 6.2831853 * float(i) / 12.0;
      o = max(o, textAt(t + uOutline * vec2(cos(a), sin(a))));
      o = max(o, textAt(t + 0.5 * uOutline * vec2(cos(a), sin(a))));
    }
    o *= opacity;
    col = mix(col, uOutlineColor, o);
    alpha = transparent ? mix(alpha, 1.0, o) : max(alpha, o);
  }
  // colour from the top to the bottom of each line
  float y = clamp(fract((t.y - uPad) / uRow) * 1.15 - 0.05, 0.0, 1.0);
  f *= opacity;
  col = mix(col, mix(uTop, uBottom, y), f);
  if (transparent) {
    alpha = mix(alpha, 1.0, f);
    // The compositing pass expects straight RGB. Apply the title's opacity once to its combined coverage.
    outColor = alpha > 0.0 ? vec4(col / alpha, alpha * uOpacity) : vec4(0.0);
  } else {
    outColor = vec4(col, max(alpha, f));
  }
}`;

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

export class Text2DRuntime {
  pp: PingPong;
  private texture: THREE.DataTexture | null = null;
  private key = '';
  private size = [1, 1];
  private row = FONT_PX;
  private letters = 0;
  /** where the anchor lines of the block are in the texture (px): left / centre / right, and the middle */
  private blockW = 1;
  private blockH = 1;
  private material = fullscreenMaterial(FRAG, {
    tBg: { value: null }, useBg: { value: false }, uTransparent: { value: false }, tText: { value: null }, uRes: { value: new THREE.Vector2() }, uTex: { value: new THREE.Vector2(1, 1) },
    uRow: { value: FONT_PX }, uPad: { value: 0 }, uLetters: { value: 0 }, uPos: { value: new THREE.Vector2() }, uAnchor: { value: new THREE.Vector2() }, uK: { value: 1 }, uRot: { value: 0 },
    uCrisp: { value: false }, uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uOutlineColor: { value: new THREE.Color() },
    uShadowColor: { value: new THREE.Color() }, uOutline: { value: 0 }, uShadow: { value: new THREE.Vector2() }, uReveal: { value: 1e9 }, uOpacity: { value: 1 },
  });

  constructor(w: number, h: number) {
    this.pp = new PingPong(w, h);
  }

  /** A font finished loading: draw the text again. */
  invalidate(): void {
    this.key = '';
  }

  setSize(w: number, h: number): void {
    this.pp.setSize(w, h);
  }

  private build(text: string, fontKey: string, tracking: number, lineHeight: number, align: number): void {
    const family = cssFontFamily(fontKey) ?? cssFontFamily(DEFAULT_FONT);
    const key = JSON.stringify([text, family ?? 'fallback', tracking, lineHeight, align]);
    if (key === this.key) return;
    this.key = key;
    const lines = text.split('\n');
    const measure = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')).getContext('2d') as CanvasRenderingContext2D;
    const fontAt = (px: number) => `${px}px ${family ? `"${family}"` : 'sans-serif'}`;
    measure.textBaseline = 'middle';
    // Letter by letter, so tracking is added by hand.
    const layout = (px: number) => {
      measure.font = fontAt(px);
      return lines.map((l) => {
        const chars = [...l];
        const xs: number[] = [];
        const metrics = chars.map((c) => measure.measureText(c));
        let x = 0;
        metrics.forEach(({ width }, i) => {
          xs.push(x);
          x += width + (i < chars.length - 1 ? tracking * px : 0);
        });
        return { chars, xs, metrics, width: Math.max(0, x) };
      });
    };
    let px = FONT_PX;
    let lay = layout(px);
    const pad = () => Math.ceil(px * 0.3);
    const widest = () => Math.max(1, ...lay.map((l) => l.width));
    if (widest() + pad() * 2 > MAX_TEX) {
      px = Math.max(8, Math.floor((px * (MAX_TEX - 2 * pad())) / widest()));
      lay = layout(px);
    }
    const row = Math.ceil(px * Math.max(0.5, lineHeight));
    const P = pad();
    const W = Math.min(MAX_TEX, Math.ceil(widest()) + P * 2);
    const H = Math.min(MAX_TEX, row * lines.length + P * 2);
    // Canvas antialiasing stores premultiplied colors internally, so rasterize only coverage there.
    // Store indices directly in the data texture to preserve them even at nearly transparent edges.
    const pixels = new Uint8Array(W * H * 4);
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    const ctx = cv.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    const font = fontAt(px);
    const writeGlyph = (c: string, x: number, y: number, m: TextMetrics, index: number) => {
      const left = Math.max(0, Math.floor(x - m.actualBoundingBoxLeft) - 2);
      const top = Math.max(0, Math.floor(y - m.actualBoundingBoxAscent) - 2);
      const width = Math.min(W, Math.ceil(x + m.actualBoundingBoxRight) + 2) - left;
      const height = Math.min(H, Math.ceil(y + m.actualBoundingBoxDescent) + 2) - top;
      if (width <= 0 || height <= 0) return;
      if (cv.width < width) cv.width = width;
      if (cv.height < height) cv.height = height;
      ctx.font = font;
      ctx.textBaseline = 'middle';
      ctx.clearRect(0, 0, width, height);
      ctx.fillText(c, x - left, y - top);
      const mask = ctx.getImageData(0, 0, width, height).data;
      for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
          const alpha = mask[(row * width + col) * 4 + 3];
          if (!alpha) continue;
          const pixel = ((row + top) * W + col + left) * 4;
          const previous = pixels[pixel + 3];
          if (!previous) {
            pixels[pixel] = (index >> 16) & 255;
            pixels[pixel + 1] = (index >> 8) & 255;
            pixels[pixel + 2] = index & 255;
          }
          // Keep the index of the first letter at overlapping strokes and preserve their total coverage.
          pixels[pixel + 3] = alpha + Math.round(previous * (1 - alpha / 255));
        }
      }
    };
    let n = 0;
    const blockWidth = widest();
    lay.forEach((l, li) => {
      const x0 = P + (align === 0 ? 0 : align === 2 ? blockWidth - l.width : (blockWidth - l.width) / 2);
      const y = P + li * row + row / 2;
      l.chars.forEach((c, i) => {
        if (c.trim()) writeGlyph(c, x0 + l.xs[i], y, l.metrics[i], n);
        n++;
      });
    });
    this.letters = n;
    this.texture?.dispose();
    this.texture = new THREE.DataTexture(pixels, W, H);
    this.texture.flipY = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.size = [W, H];
    this.row = row;
    this.blockW = blockWidth;
    this.blockH = row * lines.length;
    // the font size this was drawn at (text height maps to it)
    this.fontPx = px;
  }
  private fontPx = FONT_PX;

  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, bg: THREE.Texture | null, size: [number, number], p: ParamValues, data: Record<string, unknown>, local: number): THREE.Texture {
    const text = typeof data.text === 'string' ? data.text : 'TEXT';
    const align = Math.round(f1(p, 'align', 1));
    this.build(text, typeof data.fontAssetId === 'string' ? data.fontAssetId : DEFAULT_FONT, f1(p, 'tracking', 0), f1(p, 'lineHeight', 1.2), align);
    const [w, h] = size;
    const u = this.material.uniforms;
    const pos = p.position ?? [0.5, 0.5];
    const k = (Math.max(0.001, f1(p, 'size', 0.12)) * h) / this.fontPx;
    const P = Math.ceil(this.fontPx * 0.3);
    u.tBg.value = bg;
    u.useBg.value = !!bg;
    u.uTransparent.value = f1(p, 'transparentBackground') >= 0.5;
    u.tText.value = this.texture;
    (u.uRes.value as THREE.Vector2).set(w, h);
    (u.uTex.value as THREE.Vector2).set(this.size[0], this.size[1]);
    u.uRow.value = this.row;
    u.uPad.value = P;
    u.uLetters.value = this.letters;
    (u.uPos.value as THREE.Vector2).set(pos[0] * w, pos[1] * h);
    // the anchor: left edge / centre / right edge of the block, at its vertical middle
    (u.uAnchor.value as THREE.Vector2).set(P + (align === 0 ? 0 : align === 2 ? this.blockW : this.blockW / 2), P + this.blockH / 2);
    u.uK.value = k;
    u.uRot.value = (f1(p, 'rotation', 0) * Math.PI) / 180;
    u.uCrisp.value = f1(p, 'crisp', 0) >= 0.5;
    (u.uTop.value as THREE.Color).fromArray(v3(p, 'color', [1, 1, 1]));
    (u.uBottom.value as THREE.Color).fromArray(v3(p, 'colorBottom', v3(p, 'color', [1, 1, 1])));
    (u.uOutlineColor.value as THREE.Color).fromArray(v3(p, 'outlineColor', [0, 0, 0]));
    (u.uShadowColor.value as THREE.Color).fromArray(v3(p, 'shadowColor', [0, 0, 0]));
    // outline and shadow are given in text heights
    u.uOutline.value = f1(p, 'outline', 0) * this.fontPx;
    const sh = p.shadow ?? [0, 0];
    (u.uShadow.value as THREE.Vector2).set(sh[0] * this.fontPx, -sh[1] * this.fontPx);
    // typewriter: reveal 0..1 of the letters, or letters per second from the delay
    const rate = f1(p, 'typeRate', 0);
    const shown = rate > 0 ? Math.max(0, local - f1(p, 'typeDelay', 0)) * rate : f1(p, 'reveal', 1) * this.letters;
    u.uReveal.value = shown;
    const blink = f1(p, 'blink', 0);
    const on = blink <= 0 || (local * blink) % 1 < 0.5;
    u.uOpacity.value = on ? Math.max(0, Math.min(1, f1(p, 'opacity', 1))) : 0;
    pass.render(renderer, this.material, this.pp.write);
    this.pp.swap();
    return this.pp.read.texture;
  }

  dispose(): void {
    this.texture?.dispose();
    this.material.dispose();
    this.pp.dispose();
  }
}
