// The machines the Retro machine node imitates: screen size and pixel shape, palette (fixed, or picked per frame
// at the machine's colour depth or from its hardware colours) and colour-cell rules (attribute clash). Pure data
// and maths, no GPU.

export interface Machine {
  name: string;
  width: number;
  height: number;
  /** shape of the whole picture on a TV (4:3 for most) */
  aspect: number;
  /** the picture inside the TV border: picture width / visible width with border (1 = no border) */
  inset: number;
  /** a fixed palette (sRGB 0..255) */
  palette?: number[][];
  /** or: colours picked per frame, how many and how many bits per channel */
  colours?: number;
  bits?: number;
  /** picked colours are snapped to these hardware colours */
  master?: number[][];
  /** colour cells: each cellW × cellH block may use `perCell` colours (plus the shared background if `sharedBg`) */
  cell?: { w: number; h: number; perCell: 2 | 3; sharedBg?: boolean; brightGroups?: boolean };
}

const hex = (...c: string[]) => c.map((h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);

export const C64_PALETTE = hex('000000', 'ffffff', '68372b', '70a4b2', '6f3d86', '588d43', '352879', 'b8c76f', '6f4f25', '433900', '9a6759', '444444', '6c6c6c', '9ad284', '6c5eb5', '959595');
export const C64_NAMES = ['black', 'white', 'red', 'cyan', 'purple', 'green', 'blue', 'yellow', 'orange', 'brown', 'light red', 'dark grey', 'grey', 'light green', 'light blue', 'light grey'];
// normal colours 0-7, bright colours 8-15 (black is in both); a cell's two colours share a brightness
const SPECTRUM = [...hex('000000', '0000d7', 'd70000', 'd700d7', '00d700', '00d7d7', 'd7d700', 'd7d7d7'), ...hex('000000', '0000ff', 'ff0000', 'ff00ff', '00ff00', '00ffff', 'ffff00', 'ffffff')];
const EGA = hex('000000', '0000aa', '00aa00', '00aaaa', 'aa0000', 'aa00aa', 'aa5500', 'aaaaaa', '555555', '5555ff', '55ff55', '55ffff', 'ff5555', 'ff55ff', 'ffff55', 'ffffff');
const CGA1 = hex('000000', '55ffff', 'ff55ff', 'ffffff');
const CGA0 = hex('000000', '55ff55', 'ff5555', 'ffff55');
const MSX = hex('000000', '21c842', '5edc78', '5455ed', '7d76fc', 'd4524d', '42ebf5', 'fc5554', 'ff7978', 'd4c154', 'e6ce80', '21b03b', 'c95bba', 'cccccc', 'ffffff');
const GAMEBOY = hex('0f380f', '306230', '8bac0f', '9bbc0f');
const BBC = hex('000000', 'ff0000', '00ff00', 'ffff00', '0000ff', 'ff00ff', '00ffff', 'ffffff');
const CPC: number[][] = [];
for (const r of [0, 128, 255]) for (const g of [0, 128, 255]) for (const b of [0, 128, 255]) CPC.push([r, g, b]);

export const MACHINES: Machine[] = [
  { name: 'Amiga OCS (32 of 4096 colours)', width: 320, height: 256, aspect: 4 / 3, inset: 0.86, colours: 32, bits: 4 },
  { name: 'Amiga AGA (256 colours)', width: 320, height: 256, aspect: 4 / 3, inset: 0.86, colours: 256, bits: 8 },
  { name: 'Atari ST (16 of 512 colours)', width: 320, height: 200, aspect: 4 / 3, inset: 0.84, colours: 16, bits: 3 },
  { name: 'Atari STE (16 of 4096 colours)', width: 320, height: 200, aspect: 4 / 3, inset: 0.84, colours: 16, bits: 4 },
  { name: 'C64 hires (2 colours per 8×8)', width: 320, height: 200, aspect: 4 / 3, inset: 0.83, palette: C64_PALETTE, cell: { w: 8, h: 8, perCell: 2 } },
  { name: 'C64 multicolour (wide pixels, 3 + background per 4×8)', width: 160, height: 200, aspect: 4 / 3, inset: 0.83, palette: C64_PALETTE, cell: { w: 4, h: 8, perCell: 3, sharedBg: true } },
  { name: 'C64 (16 colours, no cells)', width: 320, height: 200, aspect: 4 / 3, inset: 0.83, palette: C64_PALETTE },
  { name: 'ZX Spectrum (2 colours per 8×8)', width: 256, height: 192, aspect: 4 / 3, inset: 0.8, palette: SPECTRUM, cell: { w: 8, h: 8, perCell: 2, brightGroups: true } },
  { name: 'Amstrad CPC mode 0 (16 of 27, wide pixels)', width: 160, height: 200, aspect: 4 / 3, inset: 0.83, colours: 16, master: CPC },
  { name: 'Amstrad CPC mode 1 (4 of 27)', width: 320, height: 200, aspect: 4 / 3, inset: 0.83, colours: 4, master: CPC },
  { name: 'MSX 1 (2 colours per 8×1)', width: 256, height: 192, aspect: 4 / 3, inset: 0.8, palette: MSX, cell: { w: 8, h: 1, perCell: 2 } },
  { name: 'BBC Micro mode 2 (8 colours, wide pixels)', width: 160, height: 256, aspect: 4 / 3, inset: 0.86, palette: BBC },
  { name: 'PC CGA (cyan, magenta, white)', width: 320, height: 200, aspect: 4 / 3, inset: 1, palette: CGA1 },
  { name: 'PC CGA (green, red, yellow)', width: 320, height: 200, aspect: 4 / 3, inset: 1, palette: CGA0 },
  { name: 'PC EGA (16 colours)', width: 320, height: 200, aspect: 4 / 3, inset: 1, palette: EGA },
  { name: 'PC VGA mode 13h (256 of 262144)', width: 320, height: 200, aspect: 4 / 3, inset: 1, colours: 256, bits: 6 },
  { name: 'Game Boy (4 greens)', width: 160, height: 144, aspect: 10 / 9, inset: 1, palette: GAMEBOY },
  { name: 'Custom (size, colours, bits below)', width: 320, height: 200, aspect: 4 / 3, inset: 1, colours: 16, bits: 4 },
];
export const MACHINE_NAMES = MACHINES.map((m) => m.name);
export const MACHINE = { custom: MACHINES.length - 1 } as const;

const luma = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const dist = (a: number[], b: number[]) => {
  const r = a[0] - b[0], g = a[1] - b[1], bl = a[2] - b[2];
  return 2 * r * r + 4 * g * g + 3 * bl * bl;
};

/**
 * Median cut: `n` colours for the pixels (rgb 0..1, packed), each channel rounded to `bits` bits, or snapped to
 * the nearest of `master` (0..255). Sorted dark to light, without duplicates.
 */
export function pickPalette(px: Float32Array, n: number, bits?: number, master?: number[][]): number[][] {
  const count = Math.floor(px.length / 3);
  if (!count) return [[0, 0, 0]];
  type Box = { idx: Uint32Array };
  const all = new Uint32Array(count);
  for (let i = 0; i < count; i++) all[i] = i;
  const boxes: Box[] = [{ idx: all }];
  const range = (b: Box): [number, number] => {
    let best = 0, axis = 0;
    for (let c = 0; c < 3; c++) {
      let lo = Infinity, hi = -Infinity;
      for (const i of b.idx) {
        const v = px[i * 3 + c];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const w = (hi - lo) * [2, 4, 3][c];
      if (w > best) (best = w), (axis = c);
    }
    return [best, axis];
  };
  while (boxes.length < n) {
    // split the box with the most spread (weighted by how many pixels it holds)
    let pick = -1, score = 0, axis = 0;
    boxes.forEach((b, k) => {
      if (b.idx.length < 2) return;
      const [r, a] = range(b);
      const s = r * Math.sqrt(b.idx.length);
      if (s > score) (score = s), (pick = k), (axis = a);
    });
    if (pick < 0 || score <= 1e-6) break;
    const b = boxes[pick];
    const sorted = Array.from(b.idx).sort((i, j) => px[i * 3 + axis] - px[j * 3 + axis]);
    const mid = sorted.length >> 1;
    boxes.splice(pick, 1, { idx: Uint32Array.from(sorted.slice(0, mid)) }, { idx: Uint32Array.from(sorted.slice(mid)) });
  }
  const levels = bits ? (1 << bits) - 1 : 0;
  const out: number[][] = [];
  for (const b of boxes) {
    const m = [0, 0, 0];
    for (const i of b.idx) for (let c = 0; c < 3; c++) m[c] += px[i * 3 + c];
    let col = m.map((v) => Math.min(1, Math.max(0, v / b.idx.length)) * 255);
    if (master) {
      let best = master[0], bd = Infinity;
      for (const h of master) {
        const d = dist(col, h);
        if (d < bd) (bd = d), (best = h);
      }
      col = best.slice();
    } else if (levels) col = col.map((v) => (Math.round((v / 255) * levels) / levels) * 255);
    else col = col.map((v) => Math.round(v));
    if (!out.some((o) => o[0] === col[0] && o[1] === col[1] && o[2] === col[2])) out.push(col);
  }
  return out.sort((a, b) => luma(a) - luma(b));
}

/** Index of the most common palette colour among the pixels (rgb 0..1): the C64 multicolour background. */
export function commonColour(px: Float32Array, palette: number[][]): number {
  const votes = new Array(palette.length).fill(0);
  const c = [0, 0, 0];
  for (let i = 0; i + 2 < px.length; i += 3) {
    c[0] = px[i] * 255;
    c[1] = px[i + 1] * 255;
    c[2] = px[i + 2] * 255;
    let best = 0, bd = Infinity;
    palette.forEach((p, k) => {
      const d = dist(c, p);
      if (d < bd) (bd = d), (best = k);
    });
    votes[best]++;
  }
  return votes.indexOf(Math.max(...votes));
}
