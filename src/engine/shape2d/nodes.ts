// The 2D nodes as pure functions: params (and wired shapes) at one moment -> a list of shapes.
import type { GraphNode, ParamValues } from '../project';
import { apply, DEG, ellipsePaths, hash01, mul, pathsBounds, pathsKey, polygonPath, rectPath, starPath, trs, worldPaths, type Bounds } from './geom';
import { distribute, DIST, MAX_COPIES } from './distribute';
import { applyEffectors, type CopyState, type Effector } from './effectors';
import { PAINT, type Affine, type Paint, type Path2, type RGBA, type Shape2, type StrokeStyle } from './types';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vn = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

/** What a 2D node can read besides its params: shapes wired into a port (one list per wire), and splines. */
export interface ShapeInputs {
  shapes(port: string): Shape2[][];
  /** the wired shapes as they are `dt` seconds later (for per-copy time offsets); falls back to now */
  shapesAt?(port: string, dt: number): Shape2[][];
  /** effectors wired into a port, in wire order */
  effectors?(port: string): Effector[];
  /** a wired spline sampled as a 2D path in reference pixels (null when nothing is wired) */
  splinePath?(port: string, unitScale: number, samples: number): Path2 | null;
}

export const SHAPE_TYPES = new Set(['rect2d', 'ellipse2d', 'polygon2d', 'star2d', 'line2d', 'path2d', 'textShape', 'group2d', 'duplicator']);

/** Text outlines: all paths, and per letter its paths around its own centre (cx, cy). */
export interface TextOutlines {
  paths: Path2[];
  key: string;
  letters?: { paths: Path2[]; key: string; cx: number; cy: number }[];
}

/** The node's own placement (position · rotation · scale around the pivot). */
export function transformOf(p: ParamValues): Affine {
  const pos = vn(p, 'position', [0, 0]);
  const s = vn(p, 'scale', [1, 1]);
  const k = f1(p, 'size', 1);
  const pv = vn(p, 'pivot', [0, 0]);
  return trs(pos[0], pos[1], f1(p, 'rotation') * DEG, s[0] * k, s[1] * k, pv[0], pv[1]);
}

function rgba(c: number[], a: number, k: number): RGBA {
  return [c[0] * k, c[1] * k, c[2] * k, a];
}

/** A solid colour or a gradient laid across the shape's bounds. */
function paintOf(p: ParamValues, prefix: 'fill' | 'stroke', b: Bounds, k: number): Paint {
  const a = rgba(vn(p, `${prefix}Color`, [1, 1, 1]), f1(p, `${prefix}Opacity`, 1), k);
  const kind = prefix === 'fill' ? Math.round(f1(p, 'gradient')) : PAINT.solid;
  if (kind === PAINT.solid) return { kind, a, b: a, from: [0, 0], to: [1, 0] };
  const cb = rgba(vn(p, 'gradientColor', [1, 1, 1]), f1(p, 'gradientOpacity', 1), k);
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const hw = Math.max(1e-3, (b.maxX - b.minX) / 2), hh = Math.max(1e-3, (b.maxY - b.minY) / 2);
  const spread = Math.max(0.05, f1(p, 'gradientScale', 1));
  if (kind === PAINT.linear) {
    const ang = f1(p, 'gradientAngle', 90) * DEG;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    // half the extent of the bounds along the direction
    const r = (Math.abs(dx) * hw + Math.abs(dy) * hh) * spread;
    return { kind, a, b: cb, from: [cx - dx * r, cy - dy * r], to: [cx + dx * r, cy + dy * r] };
  }
  const c = vn(p, 'gradientCenter', [0, 0]);
  const ox = cx + c[0] * hw, oy = cy + c[1] * hh;
  return { kind, a, b: cb, from: [ox, oy], to: [ox + Math.max(hw, hh) * spread, oy] };
}

export function strokeStyleOf(p: ParamValues): StrokeStyle {
  return {
    width: f1(p, 'strokeWidth', 6),
    join: Math.round(f1(p, 'join')),
    cap: Math.round(f1(p, 'cap')),
    dash: f1(p, 'dash'),
    gap: f1(p, 'gap', 12),
    offset: f1(p, 'dashOffset'),
  };
}

/** A shape node's output: its paths with its style and transform. */
export function styledShape(p: ParamValues, paths: Path2[], key: string): Shape2[] {
  if (f1(p, 'visible', 1) < 0.5 || !paths.length) return [];
  const b = pathsBounds(paths);
  const k = f1(p, 'brightness', 1);
  const anyClosed = paths.some((q) => q.closed);
  const fill = f1(p, 'fill', 1) >= 0.5 && anyClosed ? paintOf(p, 'fill', b, k) : null;
  const stroke = f1(p, 'stroke') >= 0.5 && f1(p, 'strokeWidth', 6) > 0 ? paintOf(p, 'stroke', b, k) : null;
  if (!fill && !stroke) return [];
  return [{ key, paths, fill, stroke, strokeStyle: strokeStyleOf(p), xf: transformOf(p), opacity: f1(p, 'opacity', 1), blend: Math.round(f1(p, 'blend')) }];
}

/** The outline of a primitive shape node (in its own space), and a key that names it. */
export function primitivePaths(type: string, p: ParamValues): { paths: Path2[]; key: string } | null {
  switch (type) {
    case 'rect2d': {
      const s = vn(p, 'rectSize', [200, 200]);
      const r = f1(p, 'cornerRadius');
      return { paths: [rectPath(s[0], s[1], r)], key: `rect:${s[0]}:${s[1]}:${r}` };
    }
    case 'ellipse2d': {
      const r = vn(p, 'radius2', [100, 100]);
      const a0 = f1(p, 'startAngle'), a1 = f1(p, 'endAngle', 360), inner = f1(p, 'innerRadius');
      return { paths: ellipsePaths(r[0], r[1], a0, a1, inner), key: `ell:${r[0]}:${r[1]}:${a0}:${a1}:${inner}` };
    }
    case 'polygon2d': {
      const n = Math.round(f1(p, 'sides', 6)), r = f1(p, 'polyRadius', 100);
      return { paths: [polygonPath(n, r)], key: `poly:${n}:${r}` };
    }
    case 'star2d': {
      const n = Math.round(f1(p, 'points', 5)), r = f1(p, 'outerRadius', 120), ri = f1(p, 'innerRadius', 0.45) * r;
      return { paths: [starPath(n, r, ri)], key: `star:${n}:${r}:${ri}` };
    }
    case 'line2d': {
      const a = vn(p, 'from', [-200, 0]), b = vn(p, 'to', [200, 0]);
      return { paths: [{ pts: [a[0], a[1], b[0], b[1]], closed: false }], key: `line:${a}:${b}` };
    }
  }
  return null;
}

/** A paint mixed towards a tint colour. */
function tinted(p: Paint | null, t: [number, number, number], k: number): Paint | null {
  if (!p) return p;
  const mix = (c: RGBA): RGBA => [c[0] + (t[0] - c[0]) * k, c[1] + (t[1] - c[1]) * k, c[2] + (t[2] - c[2]) * k, c[3]];
  return { ...p, a: mix(p.a), b: mix(p.b) };
}

/** A shape with an effector result applied around its own origin (its position in the parent's space). */
function withCopy(s: Shape2, c: CopyState, parent: Affine, fade: number): Shape2 {
  const ox = s.xf[4], oy = s.xf[5];
  const local: Affine = [s.xf[0], s.xf[1], s.xf[2], s.xf[3], 0, 0];
  const xf = mul(parent, mul(trs(ox + c.x, oy + c.y, c.rot, c.sx, c.sy), local));
  const out: Shape2 = { ...s, xf, opacity: s.opacity * c.opacity * fade, index: c.i, count: c.n };
  if (c.tint && c.tintAmount > 0) {
    out.fill = tinted(s.fill, c.tint, c.tintAmount);
    out.stroke = tinted(s.stroke, c.tint, c.tintAmount);
  }
  return out;
}

const newCopy = (i: number, n: number, wx: number, wy: number): CopyState => ({ i, n, u: n > 1 ? i / (n - 1) : 0, x: 0, y: 0, rot: 0, sx: 1, sy: 1, opacity: 1, tint: null, tintAmount: 0, dt: 0, wx, wy });

/**
 * Group: the wired shapes in order, moved / turned / scaled together and faded by the group's opacity.
 * Wired effectors act on each shape around its own origin (shape n = copy n), e.g. the letters of a Text shape.
 */
export function group(p: ParamValues, lists: Shape2[][], effectors: Effector[] = []): Shape2[] {
  if (f1(p, 'visible', 1) < 0.5) return [];
  const m = transformOf(p);
  const op = f1(p, 'opacity', 1);
  const all = lists.flat();
  if (!effectors.length) return all.map((s) => ({ ...s, xf: mul(m, s.xf), opacity: s.opacity * op }));
  const n = all.length;
  return all.map((s, i) => {
    const [wx, wy] = apply(m, s.xf[4], s.xf[5]);
    const c = newCopy(i, n, wx, wy);
    applyEffectors(c, effectors);
    return withCopy(s, c, m, op);
  });
}

/**
 * Duplicator: copies of the wired shapes on a distribution, with per-copy steps, jitter, a reveal and effectors.
 * `sourcesAt(dt)` gives the wired shapes `dt` seconds later, for copies with a time offset.
 */
export function duplicate(p: ParamValues, lists: Shape2[][], path: Shape2[] | null, effectors: Effector[] = [], sourcesAt?: (dt: number) => Shape2[][]): Shape2[] {
  if (f1(p, 'visible', 1) < 0.5) return [];
  const sources = lists.filter((l) => l.length);
  if (!sources.length) return [];
  const timeOffset = f1(p, 'timeOffset');
  // time-shifted sources, a few distinct frames shared by many copies
  const shifted = new Map<number, Shape2[][]>();
  const sourcesFor = (dt: number): Shape2[][] => {
    if (!sourcesAt || Math.abs(dt) < 1e-6) return sources;
    const q = Math.round(dt * 60) / 60;
    let l = shifted.get(q);
    if (!l) {
      l = shifted.size < 64 ? sourcesAt(q).filter((x) => x.length) : sources;
      if (l.length !== sources.length) l = sources; // a source vanished at that time: keep the picks stable
      shifted.set(q, l);
    }
    return l;
  };
  const mode = Math.round(f1(p, 'distribution', DIST.grid));
  const needsPath = mode === DIST.path || mode === DIST.inside || mode === DIST.corners;
  const slots = distribute(p, needsPath && path ? worldPaths(path) : null);
  const n = Math.min(slots.length, MAX_COPIES);
  const seed = Math.round(f1(p, 'seed', 1));
  const pick = Math.round(f1(p, 'shapePick'));
  const stepRot = f1(p, 'stepRotation') * DEG;
  const stepScale = f1(p, 'stepScale', 1);
  const stepOpacity = f1(p, 'stepOpacity');
  const jPos = vn(p, 'jitterPos', [0, 0]);
  const jRot = f1(p, 'jitterRot') * DEG;
  const jScale = f1(p, 'jitterScale');
  const reveal = f1(p, 'reveal', 1);
  const reverse = f1(p, 'revealReverse') >= 0.5;
  const m = transformOf(p);
  const op = f1(p, 'opacity', 1);
  const out: Shape2[] = [];
  const blocks = Math.max(1, Math.ceil(n / sources.length));
  for (let i = 0; i < n; i++) {
    const kk = Math.min(1, Math.max(0, reveal * n - (reverse ? n - 1 - i : i)));
    if (kk <= 0) continue;
    const grow = 1 - Math.pow(1 - kk, 3);
    const s = slots[i];
    const which = pick === 1 ? Math.floor(hash01(i, 7, seed) * sources.length) % sources.length : pick === 2 ? Math.min(sources.length - 1, Math.floor(i / blocks)) : i % sources.length;
    const scale = Math.pow(stepScale, i) * (1 + (hash01(i, 6, seed) - 0.5) * 2 * jScale) * grow;
    const x = s.x + (hash01(i, 1, seed) - 0.5) * 2 * jPos[0];
    const y = s.y + (hash01(i, 2, seed) - 0.5) * 2 * jPos[1];
    const [wx, wy] = apply(m, x, y);
    const c = newCopy(i, n, wx, wy);
    c.x = x;
    c.y = y;
    c.rot = s.angle + stepRot * i + (hash01(i, 5, seed) - 0.5) * 2 * jRot;
    c.sx = c.sy = scale;
    c.opacity = Math.max(0, Math.min(1, 1 + (n > 1 ? (stepOpacity * i) / (n - 1) : 0)));
    c.dt = i * timeOffset;
    if (effectors.length) applyEffectors(c, effectors);
    if (c.opacity <= 0) continue;
    const copy: Affine = mul(m, trs(c.x, c.y, c.rot, c.sx, c.sy));
    const tint = c.tint && c.tintAmount > 0 ? c.tint : null;
    const list = sourcesFor(c.dt);
    for (const src of list[which] ?? sources[which]) {
      const shape: Shape2 = { ...src, xf: mul(copy, src.xf), opacity: src.opacity * c.opacity * op, index: i, count: n };
      if (tint) {
        shape.fill = tinted(src.fill, tint, c.tintAmount);
        shape.stroke = tinted(src.stroke, tint, c.tintAmount);
      }
      out.push(shape);
    }
  }
  return out;
}

/** Evaluate any 2D shape node (not the Render 2D). */
export function evalShapeNode(node: GraphNode, p: ParamValues, inputs: ShapeInputs, extra: { text?: (p: ParamValues, data: Record<string, unknown>) => TextOutlines | null } = {}): Shape2[] {
  switch (node.type) {
    case 'group2d':
      return group(p, inputs.shapes('shapes'), inputs.effectors?.('effectors') ?? []);
    case 'duplicator': {
      const path = inputs.shapes('path');
      const at = inputs.shapesAt;
      return duplicate(p, inputs.shapes('shapes'), path.length ? path.flat() : null, inputs.effectors?.('effectors') ?? [], at ? (dt) => at('shapes', dt) : undefined);
    }
    case 'path2d': {
      const samples = Math.max(2, Math.round(f1(p, 'samples', 128)));
      const path = inputs.splinePath?.('spline', f1(p, 'unitScale', 100), samples) ?? null;
      if (!path) return [];
      return styledShape(p, [path], pathsKey([path]));
    }
    case 'textShape': {
      const t = extra.text?.(p, node.data);
      if (!t) return [];
      if (f1(p, 'perLetter') < 0.5 || !t.letters) return styledShape(p, t.paths, t.key);
      // one shape per letter, each around its own centre, so effectors in a Group 2D move letters one by one
      const whole = transformOf(p);
      const out: Shape2[] = [];
      for (const l of t.letters) {
        const [s] = styledShape(p, l.paths, l.key);
        if (s) out.push({ ...s, xf: mul(whole, [1, 0, 0, 1, l.cx, l.cy]) });
      }
      return out;
    }
  }
  const prim = primitivePaths(node.type, p);
  return prim ? styledShape(p, prim.paths, prim.key) : [];
}
