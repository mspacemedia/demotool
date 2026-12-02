// Colour lookup tables: .cube files (Adobe / Resolve format, 3D or 1D) parsed into an image the LUT effect reads.
// The texture uses the same layout as PNG LUTs from other tools (a strip of N blue slices, each N x N with red
// across and green down, top row first), so one shader path handles .cube files, 256x16 strips and 512x512
// 8x8-tile PNGs alike.
import * as THREE from 'three';

export interface Lut3D {
  size: number;
  /** size³ RGB triples, red fastest, then green, then blue (the .cube order) */
  data: Float32Array;
  title?: string;
}

/** Parse a .cube file. 1D LUTs and non-0..1 domains are resampled into a plain 3D table. */
export function parseCube(text: string): Lut3D {
  let size3 = 0;
  let size1 = 0;
  let title: string | undefined;
  const dmin = [0, 0, 0];
  const dmax = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (key === 'LUT_3D_SIZE') size3 = parseInt(parts[1], 10);
    else if (key === 'LUT_1D_SIZE') size1 = parseInt(parts[1], 10);
    else if (key === 'DOMAIN_MIN') parts.slice(1, 4).forEach((v, i) => (dmin[i] = parseFloat(v)));
    else if (key === 'DOMAIN_MAX') parts.slice(1, 4).forEach((v, i) => (dmax[i] = parseFloat(v)));
    else if (key === 'LUT_1D_INPUT_RANGE' || key === 'LUT_3D_INPUT_RANGE') {
      const lo = parseFloat(parts[1]);
      const hi = parseFloat(parts[2]);
      dmin.fill(lo);
      dmax.fill(hi);
    } else if (/^[-+.\d]/.test(parts[0])) {
      if (parts.length < 3) throw new Error(`.cube: bad data line "${line}"`);
      values.push(parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2]));
    }
  }
  if (!size3 && !size1) throw new Error('.cube: no LUT_3D_SIZE or LUT_1D_SIZE');
  const n = size3 || size1;
  const expected = size3 ? n * n * n * 3 : n * 3;
  if (n < 2 || n > 256) throw new Error(`.cube: unsupported size ${n}`);
  if (values.length < expected) throw new Error(`.cube: expected ${expected / 3} entries, found ${values.length / 3}`);
  const src = Float32Array.from(values.slice(0, expected));
  const identityDomain = dmin.every((v) => v === 0) && dmax.every((v) => v === 1);
  if (size3 && identityDomain) return { size: n, data: src, title };

  // resample onto a 0..1 grid
  const size = size3 ? n : Math.min(n, 33);
  const data = new Float32Array(size * size * size * 3);
  const toDomain = (x: number, c: number) => Math.min(1, Math.max(0, (x - dmin[c]) / (dmax[c] - dmin[c] || 1)));
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const rgb = [r, g, b].map((v, c) => toDomain(v / (size - 1), c));
        const o = ((b * size + g) * size + r) * 3;
        if (size3) {
          const s = sampleLut({ size: n, data: src }, rgb[0], rgb[1], rgb[2]);
          data.set(s, o);
        } else {
          for (let c = 0; c < 3; c++) data[o + c] = sample1D(src, n, rgb[c], c);
        }
      }
  return { size, data, title };
}

function sample1D(src: Float32Array, n: number, x: number, c: number): number {
  const f = x * (n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  const t = f - i;
  return src[i * 3 + c] * (1 - t) + src[(i + 1) * 3 + c] * t;
}

/** Trilinear lookup of r, g, b in 0..1 (the reference for the shader, and used when resampling). */
export function sampleLut(lut: { size: number; data: Float32Array }, r: number, g: number, b: number): [number, number, number] {
  const n = lut.size;
  const f = [r, g, b].map((v) => Math.min(1, Math.max(0, v)) * (n - 1));
  const i0 = f.map((v) => Math.min(n - 2, Math.floor(v)));
  const t = f.map((v, k) => v - i0[k]);
  const out: [number, number, number] = [0, 0, 0];
  for (let dz = 0; dz < 2; dz++)
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const w = (dx ? t[0] : 1 - t[0]) * (dy ? t[1] : 1 - t[1]) * (dz ? t[2] : 1 - t[2]);
        if (!w) continue;
        const o = (((i0[2] + dz) * n + i0[1] + dy) * n + i0[0] + dx) * 3;
        out[0] += lut.data[o] * w;
        out[1] += lut.data[o + 1] * w;
        out[2] += lut.data[o + 2] * w;
      }
  return out;
}

/** RGBA half-float pixels, (N*N) x N, rows bottom-up as WebGL stores them, laid out top-down like a PNG LUT. */
export function lutPixels(lut: Lut3D): Uint16Array {
  const n = lut.size;
  const w = n * n;
  const px = new Uint16Array(w * n * 4);
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        const s = ((b * n + g) * n + r) * 3;
        const row = n - 1 - g; // green runs down the image; WebGL row 0 is the bottom
        const d = (row * w + b * n + r) * 4;
        px[d] = THREE.DataUtils.toHalfFloat(lut.data[s]);
        px[d + 1] = THREE.DataUtils.toHalfFloat(lut.data[s + 1]);
        px[d + 2] = THREE.DataUtils.toHalfFloat(lut.data[s + 2]);
        px[d + 3] = THREE.DataUtils.toHalfFloat(1);
      }
  return px;
}

export function lutTexture(lut: Lut3D): THREE.DataTexture {
  const tex = new THREE.DataTexture(lutPixels(lut), lut.size * lut.size, lut.size, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const isLutFile = (name: string) => /\.cube$/i.test(name);
