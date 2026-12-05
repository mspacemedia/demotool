/** "#ff8800", "ff8800", "#f80" or "1, 0.5, 0" (values above 1 = HDR) -> rgb 0..1, null if it isn't a colour. */
export function parseColour(text: string): number[] | null {
  const t = text.trim();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (m) {
    const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  }
  const nums = t.split(/[\s,]+/).filter(Boolean).map(Number);
  return nums.length === 3 && nums.every((n) => Number.isFinite(n) && n >= 0) ? nums : null;
}
