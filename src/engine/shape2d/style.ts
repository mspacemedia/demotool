// Style and placement of 2D shapes from their params: transform, fill / stroke paints (gradients laid across the
// shape's bounds) and stroke style.
import type { ParamValues } from '../project';
import { DEG, pathsBounds, trs, type Bounds } from './geom';
import { PAINT, type Affine, type Paint, type Path2, type RGBA, type Shape2, type StrokeStyle } from './types';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vn = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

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
export function paintOf(p: ParamValues, prefix: 'fill' | 'stroke', b: Bounds, k: number): Paint {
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
