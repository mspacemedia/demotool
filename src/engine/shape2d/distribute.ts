// Where a Duplicator puts its copies: line, grid, radial, along a path, random in a box, inside a shape, or on a
// shape's corners. Pure functions of the params (and the wired path), so they are exact at any time.
import type { ParamValues } from '../project';
import { DEG, hash01, insidePaths, pathLengths, pathsBounds, pointAt } from './geom';
import type { Path2 } from './types';

export const DISTRIBUTIONS = ['Linear', 'Grid', 'Radial', 'Along path', 'Random (in a box)', 'Inside shape', 'Shape corners'];
export const DIST = { linear: 0, grid: 1, radial: 2, path: 3, random: 4, inside: 5, corners: 6 } as const;
/** Upper limit of copies a Duplicator makes. */
export const MAX_COPIES = 5000;

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v2 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

/** One copy's place: position and turn (radians) before per-copy steps, jitter and effectors. */
export interface Slot {
  x: number;
  y: number;
  angle: number;
}

/** Deterministic random points, keeping at least minDist apart when possible (dart throwing). */
function scatter(count: number, minDist: number, sample: (k: number) => [number, number] | null): Slot[] {
  const out: Slot[] = [];
  const md2 = minDist * minDist;
  let k = 0;
  const maxTries = minDist > 0 ? 30 : 1;
  for (let i = 0; i < count; i++) {
    let placed = false;
    for (let t = 0; t < maxTries && !placed; t++) {
      // several samples per try, for shapes that cover little of their box
      let pt: [number, number] | null = null;
      for (let s = 0; s < 16 && !pt; s++) pt = sample(k++);
      if (!pt) continue;
      if (md2 > 0 && out.some((o) => (o.x - pt![0]) ** 2 + (o.y - pt![1]) ** 2 < md2)) continue;
      out.push({ x: pt[0], y: pt[1], angle: 0 });
      placed = true;
    }
    if (!placed && minDist > 0) break; // full: no room for more
  }
  return out;
}

export function distribute(p: ParamValues, path: Path2[] | null): Slot[] {
  const mode = Math.round(f1(p, 'distribution', DIST.grid));
  const count = Math.max(0, Math.min(MAX_COPIES, Math.round(f1(p, 'count', 8))));
  const spacing = v2(p, 'spacing', [120, 120]);
  const centered = f1(p, 'center', 1) >= 0.5;
  const align = f1(p, 'align', 1) >= 0.5;
  const seed = Math.round(f1(p, 'seed', 1));
  const out: Slot[] = [];
  switch (mode) {
    case DIST.linear: {
      const off = centered ? (count - 1) / 2 : 0;
      for (let i = 0; i < count; i++) out.push({ x: (i - off) * spacing[0], y: (i - off) * spacing[1], angle: 0 });
      break;
    }
    case DIST.grid: {
      const g = v2(p, 'grid', [5, 5]);
      const nx = Math.max(1, Math.round(g[0]));
      const ny = Math.max(1, Math.min(Math.round(g[1]), Math.floor(MAX_COPIES / nx)));
      const ox = centered ? (nx - 1) / 2 : 0, oy = centered ? (ny - 1) / 2 : 0;
      // row by row from the top left, like reading
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push({ x: (i - ox) * spacing[0], y: (oy - j) * spacing[1], angle: 0 });
      break;
    }
    case DIST.radial: {
      const r = f1(p, 'radius', 300);
      const arc = f1(p, 'arc', 360);
      const start = f1(p, 'startAngle', 90) * DEG;
      // a full circle doesn't put a copy on top of the first one at the end
      const div = Math.abs(arc) >= 360 ? count : Math.max(1, count - 1);
      for (let i = 0; i < count; i++) {
        const a = start + (arc * DEG * i) / div;
        out.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, angle: align ? a - Math.PI / 2 : 0 });
      }
      break;
    }
    case DIST.path: {
      const paths = (path ?? []).filter((q) => q.pts.length >= 4);
      if (!paths.length) break;
      const q = paths[0];
      const acc = pathLengths(q);
      const total = acc[acc.length - 1];
      const a = f1(p, 'pathStart', 0), b = f1(p, 'pathEnd', 1), shift = f1(p, 'pathOffset', 0);
      const div = q.closed && Math.abs(b - a) >= 1 - 1e-6 ? count : Math.max(1, count - 1);
      for (let i = 0; i < count; i++) {
        const u = a + ((b - a) * i) / (count === 1 ? 1 : div) + shift;
        const pt = pointAt(q, acc, (q.closed ? u : Math.min(1, Math.max(0, u))) * total);
        out.push({ x: pt.x, y: pt.y, angle: align ? pt.angle : 0 });
      }
      break;
    }
    case DIST.random: {
      const area = v2(p, 'area', [1200, 700]);
      const md = f1(p, 'minDistance', 0);
      return scatter(count, md, (k) => [(hash01(k, 11, seed) - 0.5) * area[0], (hash01(k, 12, seed) - 0.5) * area[1]]);
    }
    case DIST.inside: {
      const paths = (path ?? []).filter((q) => q.closed && q.pts.length >= 6);
      if (!paths.length) break;
      const b = pathsBounds(paths);
      const md = f1(p, 'minDistance', 0);
      return scatter(count, md, (k) => {
        const x = b.minX + hash01(k, 13, seed) * (b.maxX - b.minX);
        const y = b.minY + hash01(k, 14, seed) * (b.maxY - b.minY);
        return insidePaths(paths, x, y) ? [x, y] : null;
      });
    }
    case DIST.corners: {
      for (const q of path ?? []) {
        const n = q.pts.length / 2;
        for (let i = 0; i < n && out.length < MAX_COPIES; i++) {
          const prev = q.closed ? (i - 1 + n) % n : Math.max(0, i - 1);
          const next = q.closed ? (i + 1) % n : Math.min(n - 1, i + 1);
          const angle = Math.atan2(q.pts[next * 2 + 1] - q.pts[prev * 2 + 1], q.pts[next * 2] - q.pts[prev * 2]);
          out.push({ x: q.pts[i * 2], y: q.pts[i * 2 + 1], angle: align ? angle : 0 });
        }
      }
      break;
    }
  }
  return out;
}
