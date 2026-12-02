import * as THREE from 'three';
import { fullscreenMaterial, type FullscreenPass } from './passes';
import { commonColour, MACHINE, MACHINES, pickPalette, type Machine } from './retroMachines';

/*
 * Retro machine: the picture as an old computer would show it.
 *   1. down: crop to the machine's screen shape, box-filter to its resolution (with brightness / contrast / saturation)
 *   2. palette: fixed, or picked from this frame (median cut on a small read-back copy)
 *   3. cells (attribute clash): each cell tries every allowed pair / triple of colours and keeps the best
 *   4. quantise: each pixel takes the nearest allowed colour, after ordered dithering
 *   5. screen: blown up with square-edged pixels into the frame, with pillarbox or a TV border
 * Nothing is carried between frames, so seeking and export are exact.
 */

const MAX_PAL = 256;
const ANALYSE = 64;

const COMMON = `
uniform vec3 pal[${MAX_PAL}];
uniform int palN;
float cdist(vec3 a, vec3 b) { vec3 d = a - b; return dot(d * d, vec3(2.0, 4.0, 3.0)); }
`;

const DOWN = `
uniform sampler2D tSrc;
uniform vec4 crop; // x, y, w, h in uv
uniform vec2 lowSize;
uniform float brightness, contrast, saturation;
void main() {
  // box filter: 4x4 taps over the source area of this low-res pixel
  vec3 c = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 f = (floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / 4.0) / lowSize;
    c += texture(tSrc, crop.xy + f * crop.zw).rgb;
  }
  c /= 16.0;
  c = (c - 0.5) * contrast + 0.5 + brightness;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, saturation);
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const CELLS = `${COMMON}
uniform sampler2D tLow;
uniform ivec2 cellSize;
uniform int perCell;
uniform int bg; // shared background index, -1 = none
uniform int groups; // 1: a cell's colours share a brightness group (palette halves)
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy) * cellSize;
  int n = cellSize.x * cellSize.y;
  vec3 px[64];
  for (int i = 0; i < 64; i++) {
    if (i >= n) break;
    px[i] = texelFetch(tLow, o + ivec2(i % cellSize.x, i / cellSize.x), 0).rgb;
  }
  vec3 bgc = bg >= 0 ? pal[bg] : vec3(0.0);
  float best = 1e20;
  ivec3 pick = ivec3(0);
  for (int a = 0; a < palN; a++)
    for (int b = a; b < palN; b++) {
      if (groups == 1 && (a / 8) != (b / 8)) continue;
      for (int c = b; c < palN; c++) {
        if (perCell == 2 && c != b) break;
        float err = 0.0;
        for (int i = 0; i < 64; i++) {
          if (i >= n || err >= best) break;
          float d = min(cdist(px[i], pal[a]), cdist(px[i], pal[b]));
          if (perCell == 3) d = min(d, cdist(px[i], pal[c]));
          if (bg >= 0) d = min(d, cdist(px[i], bgc));
          err += d;
        }
        if (err < best) { best = err; pick = ivec3(a, b, c); }
      }
    }
  outColor = vec4(vec3(pick) / 255.0, 1.0);
}`;

const QUANT = `${COMMON}
uniform sampler2D tLow;
uniform sampler2D tCells;
uniform int useCells;
uniform ivec2 cellSize;
uniform int bg;
uniform int ditherSize; // 0 = none, 2, 4, 8
uniform float ditherAmount;
float bayerN(ivec2 p, int size) {
  if (size == 2) { int i = (p.x & 1) + (p.y & 1) * 2; return float(int[4](0, 2, 3, 1)[i]) / 4.0; }
  if (size == 4) {
    int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    return float(m[(p.x & 3) + (p.y & 3) * 4]) / 16.0;
  }
  int m8[64] = int[64](0,32,8,40,2,34,10,42, 48,16,56,24,50,18,58,26, 12,44,4,36,14,46,6,38, 60,28,52,20,62,30,54,22,
    3,35,11,43,1,33,9,41, 51,19,59,27,49,17,57,25, 15,47,7,39,13,45,5,37, 63,31,55,23,61,29,53,21);
  return float(m8[(p.x & 7) + (p.y & 7) * 8]) / 64.0;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(tLow, p, 0).rgb;
  if (ditherSize > 0) c += (bayerN(p, ditherSize) - 0.5) * ditherAmount;
  vec3 best = pal[0];
  float bd = 1e20;
  if (useCells == 1) {
    ivec3 k = ivec3(texelFetch(tCells, p / cellSize, 0).rgb * 255.0 + 0.5);
    for (int i = 0; i < 4; i++) {
      int idx = i == 0 ? k.x : i == 1 ? k.y : i == 2 ? k.z : bg;
      if (idx < 0) continue;
      float d = cdist(c, pal[idx]);
      if (d < bd) { bd = d; best = pal[idx]; }
    }
  } else {
    for (int i = 0; i < ${MAX_PAL}; i++) {
      if (i >= palN) break;
      float d = cdist(c, pal[i]);
      if (d < bd) { bd = d; best = pal[i]; }
    }
  }
  outColor = vec4(best, 1.0);
}`;

const SCREEN = `
uniform sampler2D tSrc;
uniform sampler2D tQuant;
uniform vec4 rect; // where the machine picture sits in the frame (uv)
uniform vec4 screen; // the machine's whole screen incl. border (uv); outside is black
uniform vec3 border;
uniform float amount;
void main() {
  vec3 o = texture(tSrc, vUv).rgb;
  vec3 c;
  if (vUv.x < screen.x || vUv.y < screen.y || vUv.x > screen.x + screen.z || vUv.y > screen.y + screen.w) c = vec3(0.0);
  else {
    vec2 f = (vUv - rect.xy) / rect.zw;
    if (f.x < 0.0 || f.y < 0.0 || f.x >= 1.0 || f.y >= 1.0) c = border;
    else c = texture(tQuant, f).rgb;
  }
  outColor = vec4(mix(o, c, amount), 1.0);
}`;

export interface RetroParams {
  machine: number;
  brightness: number;
  contrast: number;
  saturation: number;
  ditherSize: number;
  ditherAmount: number;
  /** 0 = the machine's own number of colours */
  colours: number;
  /** C64 multicolour background: -1 = the most common colour */
  background: number;
  /** 0 = fill the frame, 1 = machine screen shape, 2 = with TV border */
  fit: number;
  border: number[];
  amount: number;
  custom: { width: number; height: number; colours: number; bits: number };
}

const nearestTarget = (w: number, h: number, type: THREE.TextureDataType = THREE.HalfFloatType) =>
  new THREE.WebGLRenderTarget(w, h, { type, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });

export class RetroMachine {
  private low = nearestTarget(1, 1);
  private quant = nearestTarget(1, 1);
  private cells = nearestTarget(1, 1, THREE.UnsignedByteType);
  private small = nearestTarget(ANALYSE, ANALYSE);
  private pal = Array.from({ length: MAX_PAL }, () => new THREE.Vector3());
  private down = fullscreenMaterial(DOWN, {
    tSrc: { value: null }, crop: { value: new THREE.Vector4() }, lowSize: { value: new THREE.Vector2() },
    brightness: { value: 0 }, contrast: { value: 1 }, saturation: { value: 1 },
  });
  private cellMat = fullscreenMaterial(CELLS, {
    pal: { value: this.pal }, palN: { value: 1 }, tLow: { value: null }, cellSize: { value: new THREE.Vector2() }, perCell: { value: 2 }, bg: { value: -1 }, groups: { value: 0 },
  });
  private quantMat = fullscreenMaterial(QUANT, {
    pal: { value: this.pal }, palN: { value: 1 }, tLow: { value: null }, tCells: { value: null }, useCells: { value: 0 }, cellSize: { value: new THREE.Vector2() },
    bg: { value: -1 }, ditherSize: { value: 0 }, ditherAmount: { value: 0 },
  });
  private screenMat = fullscreenMaterial(SCREEN, {
    tSrc: { value: null }, tQuant: { value: null }, rect: { value: new THREE.Vector4() }, screen: { value: new THREE.Vector4() }, border: { value: new THREE.Color() }, amount: { value: 1 },
  });
  private copy = fullscreenMaterial(`uniform sampler2D tSrc;\nvoid main() { outColor = texture(tSrc, vUv); }`, { tSrc: { value: null } });
  private buf = new Uint16Array(ANALYSE * ANALYSE * 4);
  /** the palette used for the last frame (0..255), for the Inspector */
  palette: number[][] = [];

  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, input: THREE.Texture, size: [number, number], out: THREE.WebGLRenderTarget, p: RetroParams): void {
    const mi = Math.max(0, Math.min(MACHINES.length - 1, Math.round(p.machine)));
    let m: Machine = MACHINES[mi];
    if (mi === MACHINE.custom)
      m = { ...m, width: Math.max(8, Math.round(p.custom.width)), height: Math.max(8, Math.round(p.custom.height)), colours: Math.max(2, Math.min(256, Math.round(p.custom.colours))), bits: Math.max(1, Math.min(8, Math.round(p.custom.bits))) };
    const W = m.width, H = m.height;
    if (this.low.width !== W || this.low.height !== H) {
      this.low.setSize(W, H);
      this.quant.setSize(W, H);
    }
    // where the picture goes: fill the frame, or the machine's screen shape (with its border)
    const [ow, oh] = size;
    const frameAspect = ow / oh;
    const screen = new THREE.Vector4(0, 0, 1, 1);
    if (p.fit >= 1) {
      const sw = m.aspect / frameAspect;
      if (sw <= 1) screen.set((1 - sw) / 2, 0, sw, 1);
      else screen.set(0, (1 - 1 / sw) / 2, 1, 1 / sw);
    }
    const rect = screen.clone();
    if (p.fit >= 2 && m.inset < 1) {
      const ix = screen.z * m.inset, iy = screen.w * m.inset;
      rect.set(screen.x + (screen.z - ix) / 2, screen.y + (screen.w - iy) / 2, ix, iy);
    }
    // the source is cropped to the picture's shape (no squashing), unless it fills the frame
    const pictureAspect = (rect.z * ow) / (rect.w * oh);
    const crop = new THREE.Vector4(0, 0, 1, 1);
    if (p.fit >= 1) {
      if (pictureAspect < frameAspect) {
        const w = pictureAspect / frameAspect;
        crop.set((1 - w) / 2, 0, w, 1);
      } else {
        const h = frameAspect / pictureAspect;
        crop.set(0, (1 - h) / 2, 1, h);
      }
    }
    const d = this.down.uniforms;
    d.tSrc.value = input;
    (d.crop.value as THREE.Vector4).copy(crop);
    (d.lowSize.value as THREE.Vector2).set(W, H);
    d.brightness.value = p.brightness;
    d.contrast.value = p.contrast;
    d.saturation.value = p.saturation;
    pass.render(renderer, this.down, this.low);

    // palette
    const needPixels = !m.palette || (m.cell?.sharedBg && p.background < 0);
    let px: Float32Array | null = null;
    if (needPixels) {
      this.copy.uniforms.tSrc.value = this.low.texture;
      pass.render(renderer, this.copy, this.small);
      renderer.readRenderTargetPixels(this.small, 0, 0, ANALYSE, ANALYSE, this.buf);
      px = new Float32Array(ANALYSE * ANALYSE * 3);
      for (let i = 0; i < ANALYSE * ANALYSE; i++) for (let c = 0; c < 3; c++) px[i * 3 + c] = THREE.DataUtils.fromHalfFloat(this.buf[i * 4 + c]);
    }
    let palette: number[][];
    if (m.palette) palette = m.palette;
    else {
      const n = Math.max(2, Math.min(m.colours ?? 16, p.colours > 0 ? Math.round(p.colours) : Infinity));
      palette = pickPalette(px!, n, m.bits, m.master);
    }
    this.palette = palette;
    palette.forEach((c, i) => this.pal[i].set(c[0] / 255, c[1] / 255, c[2] / 255));
    const bg = m.cell?.sharedBg ? (p.background >= 0 ? Math.min(palette.length - 1, Math.round(p.background)) : commonColour(px!, palette)) : -1;

    // colour cells
    const cell = m.cell;
    if (cell) {
      const cw = Math.ceil(W / cell.w), ch = Math.ceil(H / cell.h);
      if (this.cells.width !== cw || this.cells.height !== ch) this.cells.setSize(cw, ch);
      const u = this.cellMat.uniforms;
      u.palN.value = palette.length;
      u.tLow.value = this.low.texture;
      (u.cellSize.value as THREE.Vector2).set(cell.w, cell.h);
      u.perCell.value = cell.perCell;
      u.bg.value = bg;
      u.groups.value = cell.brightGroups ? 1 : 0;
      pass.render(renderer, this.cellMat, this.cells);
    }
    const q = this.quantMat.uniforms;
    q.palN.value = palette.length;
    q.tLow.value = this.low.texture;
    q.tCells.value = this.cells.texture;
    q.useCells.value = cell ? 1 : 0;
    (q.cellSize.value as THREE.Vector2).set(cell?.w ?? 1, cell?.h ?? 1);
    q.bg.value = bg;
    const ds = [0, 2, 4, 8][Math.max(0, Math.min(3, Math.round(p.ditherSize)))];
    q.ditherSize.value = ds;
    // spread of the dither: about the gap between neighbouring colours
    q.ditherAmount.value = p.ditherAmount * (1.2 / Math.cbrt(Math.max(2, palette.length)));
    pass.render(renderer, this.quantMat, this.quant);

    const s = this.screenMat.uniforms;
    s.tSrc.value = input;
    s.tQuant.value = this.quant.texture;
    (s.rect.value as THREE.Vector4).copy(rect);
    (s.screen.value as THREE.Vector4).copy(screen);
    (s.border.value as THREE.Color).setRGB(p.border[0] ?? 0, p.border[1] ?? 0, p.border[2] ?? 0);
    s.amount.value = p.amount;
    pass.render(renderer, this.screenMat, out);
  }

  dispose(): void {
    for (const t of [this.low, this.quant, this.cells, this.small]) t.dispose();
    for (const mt of [this.down, this.cellMat, this.quantMat, this.screenMat, this.copy]) mt.dispose();
  }
}
