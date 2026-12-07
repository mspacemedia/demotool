// Shape modifiers: nodes that take shapes in and change their outlines. Trim path (draw on), round corners,
// offset (grow / shrink), outline stroke (the stroke as a filled shape), boolean combine, resample and warp.
// Each works on a shape's paths in its own space (booleans in Render 2D space), keeps its style and transform,
// and caches by the input's key so a Duplicator's copies are processed once.
import * as ClipperNS from 'clipper-lib';
import { noise3 } from '../fields';
import type { ParamValues } from '../project';
import { apply, DEG, pathLengths, pointAt, transformPath } from './geom';
import { dashPath } from './tess';
import { transformOf } from './style';
import { CAP, JOIN, type Affine, type Paint, type Path2, type Shape2 } from './types';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;

export const TRIM_MODES = ['Each path', 'All paths as one'];
export const BOOLEAN_OPS = ['Union (add)', 'Subtract (A minus B)', 'Intersect', 'Exclude (xor)'];
export const WARP_MODES = ['Wave', 'Noise', 'Twist', 'Bulge'];
export const OFFSET_JOINS = ['Miter', 'Round', 'Bevel'];

/** Modifier node types (shapes in, shapes out). */
export const MODIFIER_TYPES = new Set(['trimPath', 'roundCorners', 'offsetPath', 'outlineStroke', 'boolean2d', 'resample2d', 'warp2d']);

// ---------- cache: modifier results by input key and settings ----------

const cache = new Map<string, Path2[]>();
function cached(key: string, make: () => Path2[]): Path2[] {
  let v = cache.get(key);
  if (!v) {
    if (cache.size > 2000) cache.clear();
    v = make();
    cache.set(key, v);
  }
  return v;
}

/** The shape with new paths under a new key. */
function reshaped(s: Shape2, key: string, paths: Path2[], extra: Partial<Shape2> = {}): Shape2 {
  return { ...s, key, paths, ...extra };
}

// ---------- trim ----------

/** The part of a path from a to b (lengths along it; b may pass the end of a closed path and wrap). */
function subPath(p: Path2, acc: number[], a: number, b: number): Path2 {
  const total = acc[acc.length - 1];
  const n = p.pts.length / 2;
  const pts: number[] = [];
  const pa = pointAt(p, acc, a);
  pts.push(pa.x, pa.y);
  // vertices strictly between a and b, wrapping round a closed path
  const segs = acc.length - 1;
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 1; i <= segs; i++) {
      const d = acc[i] + lap * total;
      if (d <= a) continue;
      if (d >= b) break;
      const k = i % n;
      pts.push(p.pts[k * 2], p.pts[k * 2 + 1]);
    }
    if (!p.closed) break;
  }
  const pb = pointAt(p, acc, b);
  pts.push(pb.x, pb.y);
  return { pts, closed: false };
}

/** Keep the part of each path from start to end (0..1), slid by offset. */
export function trimPaths(paths: Path2[], start: number, end: number, offset: number, together: boolean): Path2[] {
  let a = Math.min(start, end), b = Math.max(start, end);
  if (b - a >= 1 - 1e-6) return paths;
  if (b - a <= 1e-6) return [];
  a += offset;
  b += offset;
  const trimOne = (p: Path2, acc: number[], lo: number, hi: number): Path2[] => {
    const total = acc[acc.length - 1];
    if (total <= 0) return [];
    if (p.closed) {
      // wrap the window onto [0, 1) and cut across the start when it straddles it
      const s = lo - Math.floor(lo);
      return [subPath(p, acc, s * total, (s + (hi - lo)) * total)];
    }
    const l = Math.max(0, Math.min(1, lo)), h = Math.max(0, Math.min(1, hi));
    return h > l ? [subPath(p, acc, l * total, h * total)] : [];
  };
  if (!together) return paths.flatMap((p) => trimOne(p, pathLengths(p), a, b));
  // all paths as one long line, in order
  const lens = paths.map(pathLengths);
  const totals = lens.map((l) => l[l.length - 1]);
  const sum = totals.reduce((x, y) => x + y, 0);
  if (sum <= 0) return [];
  const out: Path2[] = [];
  let from = 0;
  const lo = Math.max(0, Math.min(1, a)) * sum, hi = Math.max(0, Math.min(1, b)) * sum;
  paths.forEach((p, i) => {
    const t = totals[i];
    const x = Math.max(lo, from), y = Math.min(hi, from + t);
    if (y > x && t > 0) out.push(subPath({ pts: p.pts, closed: p.closed }, lens[i], x - from, y - from));
    from += t;
  });
  return out;
}

// ---------- round corners ----------

/** Fillet every corner with an arc of the given radius (limited by half the neighbouring edges). */
export function roundPaths(paths: Path2[], radius: number): Path2[] {
  if (radius <= 0) return paths;
  return paths.map((p) => {
    const n = p.pts.length / 2;
    if (n < 3) return p;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const open = !p.closed && (i === 0 || i === n - 1);
      const x = p.pts[i * 2], y = p.pts[i * 2 + 1];
      if (open) {
        out.push(x, y);
        continue;
      }
      const pi = (i - 1 + n) % n, ni = (i + 1) % n;
      const ax = p.pts[pi * 2] - x, ay = p.pts[pi * 2 + 1] - y;
      const bx = p.pts[ni * 2] - x, by = p.pts[ni * 2 + 1] - y;
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la < 1e-6 || lb < 1e-6) continue;
      const ux = ax / la, uy = ay / la, vx = bx / lb, vy = by / lb;
      const cos = Math.max(-1, Math.min(1, ux * vx + uy * vy));
      const half = Math.acos(cos) / 2; // half the corner angle
      if (half > Math.PI / 2 - 1e-3) {
        out.push(x, y); // straight on
        continue;
      }
      // distance from the corner to where the arc touches each edge
      let d = radius / Math.tan(half);
      d = Math.min(d, la / 2, lb / 2);
      const r = d * Math.tan(half);
      const t1x = x + ux * d, t1y = y + uy * d, t2x = x + vx * d, t2y = y + vy * d;
      // arc centre along the bisector
      const bxs = ux + vx, bys = uy + vy, bl = Math.hypot(bxs, bys) || 1;
      const cd = r / Math.sin(half);
      const cx = x + (bxs / bl) * cd, cy = y + (bys / bl) * cd;
      const a0 = Math.atan2(t1y - cy, t1x - cx);
      let sweep = Math.atan2(t2y - cy, t2x - cx) - a0;
      while (sweep > Math.PI) sweep -= Math.PI * 2;
      while (sweep < -Math.PI) sweep += Math.PI * 2;
      const segs = Math.max(2, Math.ceil((Math.abs(sweep) / (Math.PI / 2)) * Math.max(3, Math.sqrt(r) * 2)));
      for (let k = 0; k <= segs; k++) {
        const a = a0 + (sweep * k) / segs;
        out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
    }
    return { pts: out, closed: p.closed };
  });
}

// ---------- Clipper: offset, outline, booleans ----------

// clipper-lib is CommonJS: bundlers hand it over as the module or as its default export
const CL = ((ClipperNS as unknown as { default?: typeof ClipperNS }).default ?? ClipperNS) as typeof ClipperNS;
const SCALE = 100; // 0.01 px precision in Clipper's integer space

function toClipper(paths: Path2[]): ClipperNS.Paths {
  return paths.map((p) => {
    const q: ClipperNS.Path = [];
    for (let i = 0; i < p.pts.length; i += 2) q.push({ X: Math.round(p.pts[i] * SCALE), Y: Math.round(p.pts[i + 1] * SCALE) });
    return q;
  });
}
function fromClipper(paths: ClipperNS.Paths): Path2[] {
  return paths
    .filter((q) => q.length >= 3)
    .map((q) => {
      const pts: number[] = [];
      for (const v of q) pts.push(v.X / SCALE, v.Y / SCALE);
      return { pts, closed: true };
    });
}
// Clipper 6 has no bevel join: square is the nearest
const joinOf = (j: number) => (j === JOIN.round ? CL.JoinType.jtRound : j === JOIN.bevel ? CL.JoinType.jtSquare : CL.JoinType.jtMiter);

/** Even-odd outlines as clean non-overlapping ones (outer and hole orientations fixed). */
function normalise(paths: ClipperNS.Paths, fill = CL.PolyFillType.pftEvenOdd): ClipperNS.Paths {
  const c = new CL.Clipper();
  c.AddPaths(paths, CL.PolyType.ptSubject, true);
  const out: ClipperNS.Paths = [];
  c.Execute(CL.ClipType.ctUnion, out, fill, fill);
  return out;
}

function inflate(groups: [ClipperNS.Paths, number, number][], delta: number): ClipperNS.Paths {
  const o = new CL.ClipperOffset(4, 0.25 * SCALE);
  for (const [paths, join, end] of groups) if (paths.length) o.AddPaths(paths, join, end);
  const out: ClipperNS.Paths = [];
  o.Execute(out, delta);
  return out;
}

/** Grow (positive) or shrink (negative) the closed outlines. */
export function offsetPaths(paths: Path2[], amount: number, join: number): Path2[] {
  const closed = paths.filter((p) => p.closed && p.pts.length >= 6);
  if (!closed.length) return [];
  // even-odd first, so holes shrink as the outline grows
  const norm = normalise(toClipper(closed));
  if (Math.abs(amount) < 1e-3) return fromClipper(norm);
  return fromClipper(inflate([[norm, joinOf(join), CL.EndType.etClosedPolygon]], amount * SCALE));
}

/** The area a stroke of this width covers, as closed outlines (joins and caps as the stroke would draw them). */
export function outlinePaths(paths: Path2[], width: number, join: number, cap: number): Path2[] {
  if (width <= 0) return [];
  const closed = toClipper(paths.filter((p) => p.closed));
  const open = toClipper(paths.filter((p) => !p.closed));
  const capType = cap === CAP.round ? CL.EndType.etOpenRound : cap === CAP.square ? CL.EndType.etOpenSquare : CL.EndType.etOpenButt;
  const out = inflate([[closed, joinOf(join), CL.EndType.etClosedLine], [open, joinOf(join), capType]], (width / 2) * SCALE);
  return fromClipper(normalise(out, CL.PolyFillType.pftNonZero));
}

/** Union / subtract / intersect / xor of two sets of outlines (Render 2D space). */
export function booleanPaths(a: Path2[], b: Path2[], op: number): Path2[] {
  const A = normalise(toClipper(a.filter((p) => p.closed)));
  const B = normalise(toClipper(b.filter((p) => p.closed)));
  const type = [CL.ClipType.ctUnion, CL.ClipType.ctDifference, CL.ClipType.ctIntersection, CL.ClipType.ctXor][op] ?? CL.ClipType.ctUnion;
  const c = new CL.Clipper();
  c.AddPaths(A, CL.PolyType.ptSubject, true);
  c.AddPaths(B, CL.PolyType.ptClip, true);
  const out: ClipperNS.Paths = [];
  c.Execute(type, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
  return fromClipper(out);
}

// ---------- resample and warp ----------

/** Points every `spacing` along each path (corners are cut when the spacing is large). */
export function resamplePaths(paths: Path2[], spacing: number): Path2[] {
  const step = Math.max(0.5, spacing);
  return paths.map((p) => {
    const acc = pathLengths(p);
    const total = acc[acc.length - 1];
    const count = Math.max(p.closed ? 3 : 2, Math.min(20000, Math.round(total / step)));
    const pts: number[] = [];
    const last = p.closed ? count - 1 : count - 1;
    for (let i = 0; i <= last; i++) {
      const q = pointAt(p, acc, (i / (p.closed ? count : count - 1)) * total);
      pts.push(q.x, q.y);
    }
    return { pts, closed: p.closed };
  });
}

/** Extra points on long edges, so a warp bends them (keeps the corners). */
export function subdividePaths(paths: Path2[], maxEdge: number): Path2[] {
  const m = Math.max(0.5, maxEdge);
  return paths.map((p) => {
    const n = p.pts.length / 2;
    const segs = p.closed ? n : n - 1;
    const pts: number[] = [];
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n;
      const x0 = p.pts[i * 2], y0 = p.pts[i * 2 + 1], x1 = p.pts[j * 2], y1 = p.pts[j * 2 + 1];
      const k = Math.min(500, Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / m)));
      for (let s = 0; s < k; s++) pts.push(x0 + ((x1 - x0) * s) / k, y0 + ((y1 - y0) * s) / k);
    }
    if (!p.closed && n) pts.push(p.pts[(n - 1) * 2], p.pts[(n - 1) * 2 + 1]);
    return { pts, closed: p.closed };
  });
}

/** Move every point: a travelling wave, noise, a twist or a bulge (in the shape's own space). */
export function warpPaths(paths: Path2[], p: ParamValues, t: number): Path2[] {
  const mode = Math.round(f1(p, 'warpMode'));
  const amount = f1(p, 'amount', 20);
  const length = Math.max(1, f1(p, 'wavelength', 150));
  const phase = t * f1(p, 'speed', 1) + f1(p, 'phase');
  const ang = f1(p, 'direction') * DEG;
  const dx = Math.cos(ang), dy = Math.sin(ang);
  const seed = Math.round(f1(p, 'seed', 1));
  const radius = Math.max(1, f1(p, 'warpRadius', 300));
  return subdividePaths(paths, Math.max(2, f1(p, 'detail', 8))).map((q) => {
    const pts = q.pts.slice();
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (mode === 1) {
        pts[i] += (noise3(x / length, y / length, phase + seed * 3.1) * 2 - 1) * amount;
        pts[i + 1] += (noise3(x / length + 17.3, y / length - 9.1, phase + seed * 3.1) * 2 - 1) * amount;
      } else if (mode === 2) {
        // turn points around the centre, more the farther out they are
        const r = Math.hypot(x, y);
        const a = (amount * DEG * r) / radius;
        const c = Math.cos(a), s = Math.sin(a);
        pts[i] = x * c - y * s;
        pts[i + 1] = x * s + y * c;
      } else if (mode === 3) {
        // push out (or pull in) around the centre, strongest at the middle
        const r = Math.hypot(x, y);
        const k = 1 + (amount / 100) * Math.max(0, 1 - r / radius) ** 2;
        pts[i] = x * k;
        pts[i + 1] = y * k;
      } else {
        // a wave travelling along the direction, moving points across it
        const along = x * dx + y * dy;
        const w = Math.sin((along / length - phase) * Math.PI * 2) * amount;
        pts[i] += -dy * w;
        pts[i + 1] += dx * w;
      }
    }
    return { pts, closed: q.closed };
  });
}

// ---------- the nodes ----------

/** A paint's gradient points carried into another space (for shapes baked into Render 2D space). */
function movePaint(p: Paint | null, m: Affine): Paint | null {
  if (!p || p.kind === 0) return p;
  return { ...p, from: apply(m, p.from[0], p.from[1]), to: apply(m, p.to[0], p.to[1]) };
}


/** Apply a modifier node to the shapes wired into it. `b`: shapes of a Boolean's second input. */
export function modifyShapes(type: string, p: ParamValues, shapes: Shape2[], b: Shape2[], t: number): Shape2[] {
  switch (type) {
    case 'trimPath': {
      const start = f1(p, 'trimStart'), end = f1(p, 'trimEnd', 1), offset = f1(p, 'trimOffset');
      const together = Math.round(f1(p, 'trimMode')) === 1;
      const tag = `trim:${start}:${end}:${offset}:${together}`;
      return shapes.map((s) => reshaped(s, `${tag}|${s.key}`, cached(`${tag}|${s.key}`, () => trimPaths(s.paths, start, end, offset, together))));
    }
    case 'roundCorners': {
      const r = f1(p, 'radius', 20);
      const tag = `round:${r}`;
      return shapes.map((s) => reshaped(s, `${tag}|${s.key}`, cached(`${tag}|${s.key}`, () => roundPaths(s.paths, r))));
    }
    case 'offsetPath': {
      const amount = f1(p, 'amount', 10), join = Math.round(f1(p, 'join', 1));
      const tag = `offset:${amount}:${join}`;
      return shapes.map((s) => reshaped(s, `${tag}|${s.key}`, cached(`${tag}|${s.key}`, () => offsetPaths(s.paths, amount, join))));
    }
    case 'outlineStroke': {
      // the stroke becomes the fill; the shape keeps no stroke
      return shapes
        .filter((s) => s.stroke)
        .map((s) => {
          const st = s.strokeStyle;
          const tag = `outline:${st.width}:${st.join}:${st.cap}:${st.dash}:${st.gap}:${st.offset}`;
          const paths = cached(`${tag}|${s.key}`, () => {
            const src = st.dash > 0 && st.gap > 0 ? s.paths.flatMap((q) => dashPath(q, st.dash, st.gap, st.offset)) : s.paths;
            return outlinePaths(src, st.width, st.join, st.cap);
          });
          return reshaped(s, `${tag}|${s.key}`, paths, { fill: s.stroke, stroke: null });
        });
    }
    case 'resample2d': {
      const spacing = f1(p, 'spacing', 10);
      const tag = `resample:${spacing}`;
      return shapes.map((s) => reshaped(s, `${tag}|${s.key}`, cached(`${tag}|${s.key}`, () => resamplePaths(s.paths, spacing))));
    }
    case 'warp2d': {
      // animated: keyed by time too, cached only for this frame's copies
      const tag = `warp:${JSON.stringify(p)}:${t}`;
      const local = new Map<string, Path2[]>();
      return shapes.map((s) => {
        let paths = local.get(s.key);
        if (!paths) local.set(s.key, (paths = warpPaths(s.paths, p, t)));
        return reshaped(s, `${tag}|${s.key}`, paths);
      });
    }
    case 'boolean2d': {
      if (!shapes.length) return [];
      const op = Math.round(f1(p, 'op'));
      const world = (list: Shape2[]) => list.flatMap((s) => s.paths.map((q) => transformPath(q, s.xf)));
      const a = world(shapes), bb = world(b);
      const key = `bool:${op}:${shapes.map((s) => `${s.key}@${s.xf.map((v) => v.toFixed(2))}`).join(',')}|${b.map((s) => `${s.key}@${s.xf.map((v) => v.toFixed(2))}`).join(',')}`;
      const paths = cached(key, () => booleanPaths(a, bb, op));
      const first = shapes[0];
      return [{ ...first, key, paths, xf: transformOf(p), opacity: first.opacity * f1(p, 'opacity', 1), fill: movePaint(first.fill, first.xf), stroke: movePaint(first.stroke, first.xf), index: undefined, count: undefined }];
    }
  }
  return shapes;
}

