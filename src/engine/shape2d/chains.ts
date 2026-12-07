// Chains: Follow (copies trail behind a leader shape through time, like a snake or a tentacle) and Connect
// (lines through shapes: one line through them in order, a plexus between near neighbours, or rays to a point).
// Both are pure functions of the wired shapes at a time.
import type { ParamValues } from '../project';
import { mul, pathsKey, rotationOf, scaleOf, trs } from './geom';
import { paintOf, strokeStyleOf, styledShape, transformOf } from './style';
import type { Affine, Path2, Shape2 } from './types';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vn = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

export const CONNECT_MODES = ['Line through them', 'Plexus (near neighbours)', 'Lines to a point'];
export const CHAIN_TYPES = new Set(['follow2d', 'connect2d']);

/** Where a leader shape list is: the first shape's position, turn and size. */
export interface Pose {
  x: number;
  y: number;
  rot: number;
  scale: number;
}
export function poseOf(list: Shape2[]): Pose | null {
  const s = list[0];
  if (!s) return null;
  return { x: s.xf[4], y: s.xf[5], rot: rotationOf(s.xf), scale: scaleOf(s.xf) };
}

/**
 * Follow: link n sits where the leader was n × delay seconds ago (averaged over `smoothing` seconds), optionally
 * turned along its path of travel, shrinking and fading towards the tail. `leaderAt(ago)` gives the leader then.
 */
export function follow(p: ParamValues, links: Shape2[][], leaderAt: (ago: number) => Pose | null): Shape2[] {
  if (f1(p, 'visible', 1) < 0.5) return [];
  const sources = links.filter((l) => l.length);
  if (!sources.length) return [];
  const count = Math.max(1, Math.min(500, Math.round(f1(p, 'count', 20))));
  const delay = Math.max(0, f1(p, 'delay', 0.05));
  const smoothing = Math.max(0, f1(p, 'smoothing'));
  const align = f1(p, 'alignMotion', 1) >= 0.5;
  const taper = f1(p, 'taper', 0.3);
  const fadeTail = f1(p, 'fadeTail', 0.5);
  const turnWithLeader = f1(p, 'followTurn', 0) >= 0.5;
  const m = transformOf(p);
  const op = f1(p, 'opacity', 1);
  const K = smoothing > 0 ? 6 : 1;
  const poseAt = (ago: number): Pose | null => {
    if (K === 1) return leaderAt(ago);
    let x = 0, y = 0, rot = 0, scale = 0, n = 0;
    for (let k = 0; k < K; k++) {
      const q = leaderAt(ago + (smoothing * k) / (K - 1));
      if (!q) continue;
      x += q.x;
      y += q.y;
      rot += q.rot;
      scale += q.scale;
      n++;
    }
    return n ? { x: x / n, y: y / n, rot: rot / n, scale: scale / n } : null;
  };
  const out: Shape2[] = [];
  for (let i = 0; i < count; i++) {
    const ago = i * delay;
    const q = poseAt(ago);
    if (!q) continue;
    let rot = turnWithLeader ? q.rot : 0;
    if (align) {
      // direction of travel: from a moment before to now
      const before = poseAt(ago + Math.max(1 / 60, delay * 0.5));
      if (before && Math.hypot(q.x - before.x, q.y - before.y) > 1e-3) rot = Math.atan2(q.y - before.y, q.x - before.x) + (turnWithLeader ? q.rot : 0);
    }
    const u = count > 1 ? i / (count - 1) : 0;
    const k = 1 + (taper - 1) * u;
    const fade = op * (1 - (1 - fadeTail) * u);
    const xf: Affine = mul(m, trs(q.x, q.y, rot, k, k));
    for (const src of sources[i % sources.length]) out.push({ ...src, xf: mul(xf, src.xf), opacity: src.opacity * fade, index: i, count });
  }
  return out;
}

/** The shapes' positions in order (one per copy: the first shape of each copy number). */
export function pointsOf(shapes: Shape2[]): [number, number][] {
  const pts: [number, number][] = [];
  let last: number | undefined = undefined;
  for (const s of shapes) {
    if (s.index !== undefined && s.index === last) continue;
    last = s.index;
    pts.push([s.xf[4], s.xf[5]]);
  }
  return pts;
}

/** A Catmull-Rom curve through points (open or closed), `steps` points per span. */
export function smoothThrough(pts: [number, number][], closed: boolean, tension: number, steps = 8): number[] {
  const n = pts.length;
  const out: number[] = [];
  if (n < 3) {
    for (const q of pts) out.push(q[0], q[1]);
    return out;
  }
  const at = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const spans = closed ? n : n - 1;
  const s = (1 - tension) / 2;
  for (let i = 0; i < spans; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const m1 = [(p2[0] - p0[0]) * s, (p2[1] - p0[1]) * s], m2 = [(p3[0] - p1[0]) * s, (p3[1] - p1[1]) * s];
    for (let k = 0; k < steps; k++) {
      const t = k / steps, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push(h00 * p1[0] + h10 * m1[0] + h01 * p2[0] + h11 * m2[0], h00 * p1[1] + h10 * m1[1] + h01 * p2[1] + h11 * m2[1]);
    }
  }
  if (!closed) out.push(pts[n - 1][0], pts[n - 1][1]);
  return out;
}

/** Plexus pairs: each point to its nearest neighbours within maxDist (at most maxLinks lines per point). */
export function plexusPairs(pts: [number, number][], maxDist: number, maxLinks: number): [number, number, number][] {
  const n = pts.length;
  const links = new Array<number>(n).fill(0);
  const cand: [number, number, number][] = [];
  const md2 = maxDist * maxDist;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const dx = pts[i][0] - pts[j][0], dy = pts[i][1] - pts[j][1];
      const d2 = dx * dx + dy * dy;
      if (d2 <= md2) cand.push([i, j, Math.sqrt(d2)]);
    }
  // shortest first, so each point keeps its nearest neighbours
  cand.sort((a, b) => a[2] - b[2]);
  const out: [number, number, number][] = [];
  for (const c of cand) {
    if (links[c[0]] >= maxLinks || links[c[1]] >= maxLinks) continue;
    links[c[0]]++;
    links[c[1]]++;
    out.push(c);
  }
  return out;
}

/** A unit line (0,0)-(1,0): every plexus / ray line is an instance of it, stretched by its transform. */
const UNIT: Path2[] = [{ pts: [0, 0, 1, 0], closed: false }];

/** Connect: lines through the wired shapes. */
export function connect(p: ParamValues, shapes: Shape2[]): Shape2[] {
  if (f1(p, 'visible', 1) < 0.5) return [];
  const pts = pointsOf(shapes);
  if (!pts.length) return [];
  const mode = Math.round(f1(p, 'connectMode'));
  const m = transformOf(p);
  if (mode === 0) {
    if (pts.length < 2) return [];
    const closed = f1(p, 'closed') >= 0.5 && pts.length >= 3;
    const smooth = f1(p, 'smooth') >= 0.5;
    const flat = smooth ? smoothThrough(pts, closed, f1(p, 'tension', 0.5)) : pts.flat();
    const path: Path2 = { pts: flat, closed };
    // the line is in Render 2D space already; the node's own transform moves it on top
    return styledShape(p, [path], pathsKey([path]));
  }
  const maxDist = Math.max(1, f1(p, 'maxDistance', 160));
  const fadeByDistance = f1(p, 'fadeDistance', 1) >= 0.5;
  const pairs: [number, number, number][] = [];
  const ends = [...pts];
  if (mode === 1) pairs.push(...plexusPairs(pts, maxDist, Math.max(1, Math.round(f1(p, 'maxLinks', 4)))));
  else {
    const target = vn(p, 'target', [0, 0]);
    ends.push([target[0], target[1]]);
    const t = ends.length - 1;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - target[0], pts[i][1] - target[1]);
      if (!fadeByDistance || d <= maxDist) pairs.push([i, t, d]);
    }
  }
  const b = { minX: 0, minY: 0, maxX: 1, maxY: 0 };
  const k = f1(p, 'brightness', 1);
  const stroke = paintOf({ ...p, gradient: [0] }, 'stroke', b, k);
  // stretched unit lines: butt caps and no dashes (they would stretch with the line)
  const strokeStyle = { ...strokeStyleOf(p), cap: 0, dash: 0 };
  const op = f1(p, 'opacity', 1);
  const blend = Math.round(f1(p, 'blend'));
  return pairs.map(([i, j, d], n) => {
    const [ax, ay] = ends[i], [bx, by] = ends[j];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-6;
    // x axis along the line (scaled to its length), y axis across it unscaled: stroke width stays true
    const xf: Affine = mul(m, [dx, dy, -dy / len, dx / len, ax, ay]);
    const fade = fadeByDistance ? Math.max(0, 1 - d / maxDist) : 1;
    return { key: 'unitline', paths: UNIT, fill: null, stroke, strokeStyle, xf, opacity: op * fade, blend, index: n, count: pairs.length };
  });
}
