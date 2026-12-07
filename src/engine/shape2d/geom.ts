// Geometry helpers for 2D shapes: affine maths, primitive outlines, bounds, measuring and sampling paths.
import type { Affine, Path2, Shape2 } from './types';

export const DEG = Math.PI / 180;

/** Deterministic random number in [0, 1) for copy i, channel k (same as the 3D Array's). */
export function hash01(i: number, k: number, seed = 0): number {
  let h = Math.imul(i + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(seed + 0x165667b1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** m · n (apply n first, then m). */
export function mul(m: Affine, n: Affine): Affine {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function apply(m: Affine, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Translate · rotate · scale, around a pivot (a point in the shape's own space). */
export function trs(x: number, y: number, rotRad: number, sx: number, sy: number, px = 0, py = 0): Affine {
  const c = Math.cos(rotRad);
  const s = Math.sin(rotRad);
  const a = c * sx, b = s * sx, cc = -s * sy, d = c * sy;
  return [a, b, cc, d, x - (a * px + cc * py), y - (b * px + d * py)];
}

/** Rotation of an affine (radians) and its mean scale. */
export function rotationOf(m: Affine): number {
  return Math.atan2(m[1], m[0]);
}
export function scaleOf(m: Affine): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Segments for a full circle of radius r (in reference pixels): smooth at any size, bounded. */
export function circleSegments(r: number): number {
  return Math.max(12, Math.min(256, Math.round(Math.sqrt(Math.max(0, r)) * 6)));
}

/** Arc points from angle a0 to a1 (radians, inclusive) around (cx, cy). */
function arc(out: number[], cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, segs: number): void {
  for (let i = 0; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs;
    out.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
}

/** Rectangle centred on 0, counter-clockwise, with rounded corners (radius clamped to half the short side). */
export function rectPath(w: number, h: number, radius: number): Path2 {
  const hw = Math.abs(w) / 2, hh = Math.abs(h) / 2;
  const r = Math.max(0, Math.min(radius, hw, hh));
  if (r < 1e-3) return { pts: [-hw, -hh, hw, -hh, hw, hh, -hw, hh], closed: true };
  const segs = Math.max(2, Math.round(circleSegments(r) / 4));
  const pts: number[] = [];
  arc(pts, hw - r, -hh + r, r, r, -Math.PI / 2, 0, segs);
  arc(pts, hw - r, hh - r, r, r, 0, Math.PI / 2, segs);
  arc(pts, -hw + r, hh - r, r, r, Math.PI / 2, Math.PI, segs);
  arc(pts, -hw + r, -hh + r, r, r, Math.PI, Math.PI * 1.5, segs);
  // a radius of half the side (a pill or circle) makes the arcs meet: drop the repeated points
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 2) {
    const n = out.length;
    if (n && Math.abs(out[n - 2] - pts[i]) < 1e-6 && Math.abs(out[n - 1] - pts[i + 1]) < 1e-6) continue;
    out.push(pts[i], pts[i + 1]);
  }
  if (out.length > 4 && Math.abs(out[0] - out[out.length - 2]) < 1e-6 && Math.abs(out[1] - out[out.length - 1]) < 1e-6) out.length -= 2;
  return { pts: out, closed: true };
}

/**
 * Ellipse, ring, pie or arc band. Angles in degrees (0 = right, counter-clockwise); inner = hole size (0..1).
 * A full turn with no hole is one closed path; a ring is two (the hole is found by even-odd filling).
 */
export function ellipsePaths(rx: number, ry: number, startDeg: number, endDeg: number, inner: number): Path2[] {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  let sweep = endDeg - startDeg;
  const full = Math.abs(sweep) >= 360 - 1e-6;
  if (full) sweep = 360;
  if (Math.abs(sweep) < 1e-6) return [];
  const a0 = startDeg * DEG;
  const a1 = a0 + sweep * DEG;
  const segs = Math.max(2, Math.ceil((circleSegments(Math.max(rx, ry)) * Math.abs(sweep)) / 360));
  const k = Math.max(0, Math.min(0.999, inner));
  if (full) {
    const outer: number[] = [];
    arc(outer, 0, 0, rx, ry, 0, Math.PI * 2, segs);
    outer.length -= 2; // the last point repeats the first
    const paths: Path2[] = [{ pts: outer, closed: true }];
    if (k > 1e-3) {
      const hole: number[] = [];
      arc(hole, 0, 0, rx * k, ry * k, Math.PI * 2, 0, segs);
      hole.length -= 2;
      paths.push({ pts: hole, closed: true });
    }
    return paths;
  }
  const pts: number[] = [];
  arc(pts, 0, 0, rx, ry, a0, a1, segs);
  if (k > 1e-3) arc(pts, 0, 0, rx * k, ry * k, a1, a0, segs);
  else pts.push(0, 0);
  return [{ pts, closed: true }];
}

/** Regular polygon with a corner at the top. */
export function polygonPath(sides: number, r: number): Path2 {
  const n = Math.max(3, Math.round(sides));
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 2 + (i * Math.PI * 2) / n;
    pts.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return { pts, closed: true };
}

/** Star with a point at the top. */
export function starPath(points: number, outer: number, inner: number): Path2 {
  const n = Math.max(2, Math.round(points));
  const pts: number[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 ? inner : outer;
    pts.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return { pts, closed: true };
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function pathsBounds(paths: Path2[]): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of paths)
    for (let i = 0; i < p.pts.length; i += 2) {
      const x = p.pts[i], y = p.pts[i + 1];
      if (x < b.minX) b.minX = x;
      if (x > b.maxX) b.maxX = x;
      if (y < b.minY) b.minY = y;
      if (y > b.maxY) b.maxY = y;
    }
  if (b.minX > b.maxX) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return b;
}

/** A path's points in another space. */
export function transformPath(p: Path2, m: Affine): Path2 {
  const pts = new Array<number>(p.pts.length);
  for (let i = 0; i < p.pts.length; i += 2) {
    pts[i] = m[0] * p.pts[i] + m[2] * p.pts[i + 1] + m[4];
    pts[i + 1] = m[1] * p.pts[i] + m[3] * p.pts[i + 1] + m[5];
  }
  return { pts, closed: p.closed };
}

/** Every path of a shape list in Render 2D space (for distributing along / inside them). */
export function worldPaths(list: Shape2[]): Path2[] {
  const out: Path2[] = [];
  for (const s of list) for (const p of s.paths) out.push(transformPath(p, s.xf));
  return out;
}

/** Cumulative lengths at each point (and, for closed paths, back to the start at the end). */
export function pathLengths(p: Path2): number[] {
  const n = p.pts.length / 2;
  const acc = [0];
  const segs = p.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    acc.push(acc[i] + Math.hypot(p.pts[j * 2] - p.pts[i * 2], p.pts[j * 2 + 1] - p.pts[i * 2 + 1]));
  }
  return acc;
}

/** Point and direction (radians) at distance d along a path (clamped; wraps on closed paths). */
export function pointAt(p: Path2, acc: number[], d: number): { x: number; y: number; angle: number } {
  const n = p.pts.length / 2;
  const total = acc[acc.length - 1];
  if (n === 0) return { x: 0, y: 0, angle: 0 };
  if (n === 1 || total <= 0) return { x: p.pts[0], y: p.pts[1], angle: 0 };
  if (p.closed) d = ((d % total) + total) % total;
  else d = Math.max(0, Math.min(total, d));
  // binary search for the segment
  let lo = 0, hi = acc.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (acc[mid] <= d) lo = mid;
    else hi = mid;
  }
  const i = lo, j = (lo + 1) % n;
  const len = acc[lo + 1] - acc[lo] || 1;
  const f = (d - acc[lo]) / len;
  const x0 = p.pts[i * 2], y0 = p.pts[i * 2 + 1], x1 = p.pts[j * 2], y1 = p.pts[j * 2 + 1];
  return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, angle: Math.atan2(y1 - y0, x1 - x0) };
}

/** Even-odd point-in-paths test (closed paths only). */
export function insidePaths(paths: Path2[], x: number, y: number): boolean {
  let inside = false;
  for (const p of paths) {
    if (!p.closed) continue;
    const n = p.pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = p.pts[i * 2], yi = p.pts[i * 2 + 1], xj = p.pts[j * 2], yj = p.pts[j * 2 + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Signed area (positive = counter-clockwise). */
export function signedArea(p: Path2): number {
  let a = 0;
  const n = p.pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += p.pts[j * 2] * p.pts[i * 2 + 1] - p.pts[i * 2] * p.pts[j * 2 + 1];
  return a / 2;
}

/** Short stable key for a list of paths (rounded coordinates). */
export function pathsKey(paths: Path2[]): string {
  let h = 2166136261;
  for (const p of paths) {
    h = Math.imul(h ^ (p.closed ? 1 : 2), 16777619);
    for (const v of p.pts) h = Math.imul(h ^ Math.round(v * 100), 16777619);
    h = Math.imul(h ^ 0x5bd1e995, 16777619);
  }
  return `p${(h >>> 0).toString(36)}`;
}
