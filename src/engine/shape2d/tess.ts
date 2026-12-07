// Tessellation of 2D shapes into triangles: fills (even-odd, so rings and letter holes work whatever their
// winding) and strokes (miter / round / bevel joins, butt / round / square caps, dashes).
import * as THREE from 'three';
import { insidePaths, pathLengths, pointAt } from './geom';
import { CAP, JOIN, type Path2, type StrokeStyle } from './types';

const MITER_LIMIT = 4;

/** Drop repeated points (and a closing point that repeats the first). */
function clean(p: Path2): Path2 {
  const pts: number[] = [];
  for (let i = 0; i < p.pts.length; i += 2) {
    const x = p.pts[i], y = p.pts[i + 1];
    const n = pts.length;
    if (n && Math.abs(pts[n - 2] - x) < 1e-6 && Math.abs(pts[n - 1] - y) < 1e-6) continue;
    pts.push(x, y);
  }
  if (p.closed && pts.length >= 4 && Math.abs(pts[0] - pts[pts.length - 2]) < 1e-6 && Math.abs(pts[1] - pts[pts.length - 1]) < 1e-6) pts.length -= 2;
  return { pts, closed: p.closed };
}

/**
 * Fill triangles (flat x, y list, three points per triangle). Closed paths are grouped into outlines and holes by
 * how many other paths contain them (even-odd), then each outline is triangulated with its holes (earcut).
 */
export function fillTriangles(paths: Path2[]): number[] {
  const rings = paths.filter((p) => p.closed).map(clean).filter((p) => p.pts.length >= 6);
  if (!rings.length) return [];
  // depth = how many other rings contain this one's first point
  const depth = rings.map((r, i) => {
    let d = 0;
    for (let j = 0; j < rings.length; j++) if (j !== i && insidePaths([rings[j]], r.pts[0], r.pts[1])) d++;
    return d;
  });
  const out: number[] = [];
  const toV = (r: Path2) => {
    const v: THREE.Vector2[] = [];
    for (let i = 0; i < r.pts.length; i += 2) v.push(new THREE.Vector2(r.pts[i], r.pts[i + 1]));
    return v;
  };
  for (let i = 0; i < rings.length; i++) {
    if (depth[i] % 2) continue;
    // holes: rings one level deeper that sit inside this outline
    const holes = rings.filter((h, j) => depth[j] === depth[i] + 1 && insidePaths([rings[i]], h.pts[0], h.pts[1]));
    const contour = toV(rings[i]);
    const holeV = holes.map(toV);
    const all = [...contour, ...holeV.flat()];
    for (const tri of THREE.ShapeUtils.triangulateShape(contour, holeV)) for (const k of tri) out.push(all[k].x, all[k].y);
  }
  return out;
}

/** Split a path into the dashes of a dash pattern (open polylines). */
export function dashPath(p: Path2, dash: number, gap: number, offset: number): Path2[] {
  const acc = pathLengths(p);
  const total = acc[acc.length - 1];
  const period = dash + gap;
  if (dash <= 0 || gap <= 0 || total <= 0) return [p];
  if ((total / period) > 20000) return [p]; // far too many dashes to draw: draw a solid line instead
  const out: Path2[] = [];
  const n = p.pts.length / 2;
  const segs = acc.length - 1;
  // dashes start at -offset (mod period)
  let start = -(((offset % period) + period) % period);
  for (; start < total; start += period) {
    const a = Math.max(0, start), b = Math.min(total, start + dash);
    if (b <= a) continue;
    const pts: number[] = [];
    const pa = pointAt(p, acc, a);
    pts.push(pa.x, pa.y);
    for (let i = 1; i <= segs; i++) {
      if (acc[i] <= a) continue;
      if (acc[i] >= b) break;
      const k = i % n;
      pts.push(p.pts[k * 2], p.pts[k * 2 + 1]);
    }
    const pb = pointAt(p, acc, b - 1e-9);
    pts.push(pb.x, pb.y);
    out.push({ pts, closed: false });
  }
  return out;
}

function pushTri(out: number[], ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
  out.push(ax, ay, bx, by, cx, cy);
}

/** A fan of triangles around (cx, cy) from angle a0 to a1 at radius r. */
function fan(out: number[], cx: number, cy: number, r: number, a0: number, a1: number): void {
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  const segs = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / Math.max(4, Math.min(32, Math.round(Math.sqrt(r) * 3))))));
  let px = cx + Math.cos(a0) * r, py = cy + Math.sin(a0) * r;
  for (let i = 1; i <= segs; i++) {
    const a = a0 + (sweep * i) / segs;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    pushTri(out, cx, cy, px, py, x, y);
    px = x;
    py = y;
  }
}

function strokePolyline(p: Path2, s: StrokeStyle, out: number[]): void {
  const hw = s.width / 2;
  const n = p.pts.length / 2;
  if (n < 2 || hw <= 0) {
    if (n === 1 && hw > 0 && s.cap === CAP.round) fan(out, p.pts[0], p.pts[1], hw, 0, Math.PI * 2 - 1e-6);
    return;
  }
  const P = p.pts.slice();
  const closed = p.closed && n >= 3;
  // square caps: stretch the end segments by half the width
  if (!closed && s.cap === CAP.square) {
    let dx = P[0] - P[2], dy = P[1] - P[3];
    let l = Math.hypot(dx, dy) || 1;
    P[0] += (dx / l) * hw;
    P[1] += (dy / l) * hw;
    const e = (n - 1) * 2;
    dx = P[e] - P[e - 2];
    dy = P[e + 1] - P[e - 1];
    l = Math.hypot(dx, dy) || 1;
    P[e] += (dx / l) * hw;
    P[e + 1] += (dy / l) * hw;
  }
  const segs = closed ? n : n - 1;
  // segment directions and normals
  const dir: number[] = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const dx = P[j * 2] - P[i * 2], dy = P[j * 2 + 1] - P[i * 2 + 1];
    const l = Math.hypot(dx, dy) || 1;
    dir.push(dx / l, dy / l);
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const nx = -dir[i * 2 + 1] * hw, ny = dir[i * 2] * hw;
    const ax = P[i * 2], ay = P[i * 2 + 1], bx = P[j * 2], by = P[j * 2 + 1];
    pushTri(out, ax + nx, ay + ny, ax - nx, ay - ny, bx + nx, by + ny);
    pushTri(out, bx + nx, by + ny, ax - nx, ay - ny, bx - nx, by - ny);
  }
  // joins between segment i-1 and i at point i
  const first = closed ? 0 : 1;
  const last = closed ? n - 1 : n - 2;
  for (let k = first; k <= last; k++) {
    const i0 = (k - 1 + segs) % segs, i1 = k % segs;
    const d0x = dir[i0 * 2], d0y = dir[i0 * 2 + 1], d1x = dir[i1 * 2], d1y = dir[i1 * 2 + 1];
    const cross = d0x * d1y - d0y * d1x;
    if (Math.abs(cross) < 1e-9 && d0x * d1x + d0y * d1y > 0) continue; // straight on
    const cx = P[k * 2], cy = P[k * 2 + 1];
    // the outer side: left normal when turning right (cross < 0), right normal when turning left
    const side = cross > 0 ? -1 : 1;
    const n0x = -d0y * hw * side, n0y = d0x * hw * side;
    const n1x = -d1y * hw * side, n1y = d1x * hw * side;
    if (s.join === JOIN.round) {
      fan(out, cx, cy, hw, Math.atan2(n0y, n0x), Math.atan2(n1y, n1x));
      continue;
    }
    pushTri(out, cx, cy, cx + n0x, cy + n0y, cx + n1x, cy + n1y);
    if (s.join === JOIN.miter) {
      // miter tip: along the bisector of the two normals
      const mx = n0x + n1x, my = n0y + n1y;
      const ml = Math.hypot(mx, my);
      if (ml < 1e-9) continue;
      const cosHalf = ml / (2 * hw);
      const len = hw / Math.max(cosHalf, 1e-6);
      if (len / hw > MITER_LIMIT) continue; // too sharp: stays bevelled
      const tx = cx + (mx / ml) * len, ty = cy + (my / ml) * len;
      pushTri(out, cx + n0x, cy + n0y, tx, ty, cx + n1x, cy + n1y);
    }
  }
  if (!closed && s.cap === CAP.round) {
    const a0 = Math.atan2(dir[1], dir[0]);
    fan(out, P[0], P[1], hw, a0 + Math.PI / 2, a0 + Math.PI * 1.5 - 1e-6);
    const e = (n - 1) * 2;
    const a1 = Math.atan2(dir[(segs - 1) * 2 + 1], dir[(segs - 1) * 2]);
    fan(out, P[e], P[e + 1], hw, a1 - Math.PI / 2, a1 + Math.PI / 2 - 1e-6);
  }
}

/** Stroke triangles (flat x, y list) for all paths of a shape. */
export function strokeTriangles(paths: Path2[], s: StrokeStyle): number[] {
  const out: number[] = [];
  if (s.width <= 0) return out;
  for (const raw of paths) {
    const p = clean(raw);
    if (!p.pts.length) continue;
    const parts = s.dash > 0 && s.gap > 0 ? dashPath(p, s.dash, s.gap, s.offset) : [p];
    for (const part of parts) strokePolyline(part, s, out);
  }
  return out;
}

/** A triangle list as a three.js geometry (z = 0). */
export function triangleGeometry(tris: number[]): THREE.BufferGeometry {
  const pos = new Float32Array((tris.length / 2) * 3);
  for (let i = 0, j = 0; i < tris.length; i += 2, j += 3) {
    pos[j] = tris[i];
    pos[j + 1] = tris[i + 1];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return g;
}
