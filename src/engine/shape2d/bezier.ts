// Bezier paths for the Path 2D node: anchor points with in / out handles (relative to the anchor), joined by
// cubic curves. Pure maths shared by the node (drawing) and the editor's pen tool (hit tests, splitting).
import type { Path2 } from './types';

export type V2 = [number, number];

export interface BezierPoint {
  /** the anchor */
  a: V2;
  /** handle towards the previous point, relative to the anchor ([0, 0] = none) */
  hin: V2;
  /** handle towards the next point, relative to the anchor */
  hout: V2;
}

/** How dragging one handle moves the other: corner (no handles), mirrored (smooth), or free (broken). */
export const POINT_MODES = ['Corner', 'Smooth', 'Broken'];
export const POINT_MODE = { corner: 0, smooth: 1, broken: 2 } as const;

/** Control points of segment i (from point i to point i + 1, wrapping when closed). */
export function segment(pts: BezierPoint[], i: number): [V2, V2, V2, V2] {
  const p = pts[i], q = pts[(i + 1) % pts.length];
  return [p.a, [p.a[0] + p.hout[0], p.a[1] + p.hout[1]], [q.a[0] + q.hin[0], q.a[1] + q.hin[1]], q.a];
}

export const segmentCount = (n: number, closed: boolean) => (n < 2 ? 0 : closed ? n : n - 1);

export function cubicAt(c: [V2, V2, V2, V2], t: number): V2 {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]];
}

const straight = (c: [V2, V2, V2, V2]) => c[1][0] === c[0][0] && c[1][1] === c[0][1] && c[2][0] === c[3][0] && c[2][1] === c[3][1];

/** Steps to flatten a segment: from the length of its control polygon (about one step per `tol` pixels). */
function stepsOf(c: [V2, V2, V2, V2], detail: number): number {
  if (straight(c)) return 1;
  let len = 0;
  for (let i = 1; i < 4; i++) len += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
  return Math.max(4, Math.min(200, Math.ceil(Math.sqrt(len) * detail)));
}

/** The path as a polyline (corners stay sharp; `detail` scales the steps per curve). */
export function flattenBezier(pts: BezierPoint[], closed: boolean, detail = 1.5): Path2 {
  const out: number[] = [];
  if (!pts.length) return { pts: out, closed };
  out.push(pts[0].a[0], pts[0].a[1]);
  const segs = segmentCount(pts.length, closed);
  for (let i = 0; i < segs; i++) {
    const c = segment(pts, i);
    const steps = stepsOf(c, detail);
    // a closed path's last segment ends at the first point: leave it out (the path closes itself)
    const last = closed && i === segs - 1 ? steps - 1 : steps;
    for (let k = 1; k <= last; k++) out.push(...cubicAt(c, k / steps));
  }
  return { pts: out, closed: closed && pts.length > 2 };
}

/** Split segment c at t (de Casteljau): the two halves' control points. */
export function splitCubic(c: [V2, V2, V2, V2], t: number): [[V2, V2, V2, V2], [V2, V2, V2, V2]] {
  const lerp = (p: V2, q: V2): V2 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const ab = lerp(c[0], c[1]), bc = lerp(c[1], c[2]), cd = lerp(c[2], c[3]);
  const abc = lerp(ab, bc), bcd = lerp(bc, cd);
  const m = lerp(abc, bcd);
  return [[c[0], ab, abc, m], [m, bcd, cd, c[3]]];
}

/** The point on the path nearest to (x, y), as a segment and a t along it, with its distance. */
export function nearestOnPath(pts: BezierPoint[], closed: boolean, x: number, y: number, project: (p: V2) => V2 = (p) => p): { seg: number; t: number; dist: number } | null {
  let best: { seg: number; t: number; dist: number } | null = null;
  const segs = segmentCount(pts.length, closed);
  for (let i = 0; i < segs; i++) {
    const c = segment(pts, i);
    const S = 48;
    let bt = 0, bd = Infinity;
    for (let k = 0; k <= S; k++) {
      const q = project(cubicAt(c, k / S));
      const d = Math.hypot(q[0] - x, q[1] - y);
      if (d < bd) (bd = d), (bt = k / S);
    }
    // refine around the best sample
    let lo = Math.max(0, bt - 1 / S), hi = Math.min(1, bt + 1 / S);
    for (let it = 0; it < 20; it++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      const q1 = project(cubicAt(c, m1)), q2 = project(cubicAt(c, m2));
      if (Math.hypot(q1[0] - x, q1[1] - y) < Math.hypot(q2[0] - x, q2[1] - y)) hi = m2;
      else lo = m1;
    }
    const t = (lo + hi) / 2;
    const q = project(cubicAt(c, t));
    const d = Math.hypot(q[0] - x, q[1] - y);
    if (!best || d < best.dist) best = { seg: i, t, dist: d };
  }
  return best;
}

/**
 * Insert a point on segment `seg` at t without changing the curve's shape: returns the new list of points
 * (the neighbours' handles shorten to match).
 */
export function insertOnSegment(pts: BezierPoint[], seg: number, t: number): { points: BezierPoint[]; index: number } {
  const c = segment(pts, seg);
  const [l, r] = splitCubic(c, t);
  const j = (seg + 1) % pts.length;
  const out = pts.map((p) => ({ a: [...p.a] as V2, hin: [...p.hin] as V2, hout: [...p.hout] as V2 }));
  const rel = (p: V2, o: V2): V2 => [p[0] - o[0], p[1] - o[1]];
  out[seg].hout = rel(l[1], l[0]);
  out[j].hin = rel(r[2], r[3]);
  const m = l[3];
  const corner = straight(c);
  const np: BezierPoint = { a: [m[0], m[1]], hin: corner ? [0, 0] : rel(l[2], m), hout: corner ? [0, 0] : rel(r[1], m) };
  out.splice(seg + 1, 0, np);
  return { points: out, index: seg + 1 };
}

/** Smooth handles for a point from its neighbours (Catmull-Rom style), e.g. for a point drawn with a click. */
export function autoHandles(prev: V2 | null, p: V2, next: V2 | null, k = 1 / 3): { hin: V2; hout: V2 } {
  if (!prev || !next) return { hin: [0, 0], hout: [0, 0] };
  const tx = (next[0] - prev[0]) / 2, ty = (next[1] - prev[1]) / 2;
  const dIn = Math.hypot(p[0] - prev[0], p[1] - prev[1]), dOut = Math.hypot(next[0] - p[0], next[1] - p[1]);
  const L = Math.hypot(tx, ty) || 1;
  return { hin: [(-tx / L) * dIn * k, (-ty / L) * dIn * k], hout: [(tx / L) * dOut * k, (ty / L) * dOut * k] };
}

/** Simplify a freehand stroke (Ramer–Douglas–Peucker) and give the kept points smooth handles. */
export function fitStroke(raw: V2[], tolerance: number): BezierPoint[] {
  if (raw.length < 2) return raw.map((a) => ({ a, hin: [0, 0], hout: [0, 0] }));
  const keep = new Array<boolean>(raw.length).fill(false);
  keep[0] = keep[raw.length - 1] = true;
  const stack: [number, number][] = [[0, raw.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [ax, ay] = raw[i], [bx, by] = raw[j];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
    let far = -1, fd = tolerance;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((raw[k][0] - ax) * dy - (raw[k][1] - ay) * dx) / L;
      if (d > fd) (fd = d), (far = k);
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([i, far], [far, j]);
    }
  }
  const pts = raw.filter((_, i) => keep[i]);
  return pts.map((a, i) => ({ a: [a[0], a[1]], ...autoHandles(pts[i - 1] ?? null, a, pts[i + 1] ?? null) }));
}

/** A path drawn in the default Path 2D: a gentle S-curve through n points. */
export function defaultPathPoint(i: number, n: number): BezierPoint {
  const u = n > 1 ? i / (n - 1) : 0;
  const x = Math.round((u - 0.5) * 600);
  const y = Math.round(Math.sin(u * Math.PI * 2) * 120);
  const dx = n > 1 ? 600 / (n - 1) / 3 : 0;
  const dy = Math.round(Math.cos(u * Math.PI * 2) * 120 * Math.PI * 2 * (dx / 600));
  return { a: [x, y], hin: i > 0 ? [-Math.round(dx), -dy] : [0, 0], hout: i < n - 1 ? [Math.round(dx), dy] : [0, 0] };
}
