// Extrude 2D: 2D shapes (from the shape2d nodes) given depth, as one 3D mesh. Filled shapes extrude their
// outline (paths inside others are holes, like the even-odd fill); stroke-only shapes extrude their stroke.
import * as THREE from 'three';
import { insidePaths, signedArea, transformPath } from '../../shape2d/geom';
import { outlinePaths } from '../../shape2d/modifiers';
import type { Path2, Shape2 } from '../../shape2d/types';

export interface ExtrudeOptions {
  /** reference pixels per 3D unit */
  unitScale: number;
  depth: number;
  bevel: number;
  bevelSegments: number;
  /** colour the faces with each shape's fill (or stroke) colour */
  shapeColours: boolean;
}

/** Closed paths grouped into outlines with their holes (by nesting depth, like the even-odd rule). */
export function nestPaths(paths: Path2[]): { outer: Path2; holes: Path2[] }[] {
  const closed = paths.filter((p) => p.closed && p.pts.length >= 6 && Math.abs(signedArea(p)) > 1e-6);
  const order = closed.map((p, i) => ({ p, i, area: Math.abs(signedArea(p)) })).sort((a, b) => b.area - a.area);
  const parent = new Map<number, number>();
  const depth = new Map<number, number>();
  for (let k = 0; k < order.length; k++) {
    const me = order[k];
    let d = 0, par = -1;
    for (let j = 0; j < k; j++) {
      const o = order[j];
      if (insidePaths([o.p], me.p.pts[0], me.p.pts[1])) {
        d++;
        par = o.i; // the last (smallest) container found
      }
    }
    depth.set(me.i, d);
    parent.set(me.i, par);
  }
  const groups = new Map<number, { outer: Path2; holes: Path2[] }>();
  for (const { p, i } of order) if ((depth.get(i) ?? 0) % 2 === 0) groups.set(i, { outer: p, holes: [] });
  for (const { p, i } of order) if ((depth.get(i) ?? 0) % 2 === 1) groups.get(parent.get(i)!)?.holes.push(p);
  return [...groups.values()];
}

const toV2 = (p: Path2, k: number, ccw: boolean) => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < p.pts.length; i += 2) pts.push(new THREE.Vector2(p.pts[i] * k, p.pts[i + 1] * k));
  if ((signedArea(p) > 0) !== ccw) pts.reverse();
  return pts;
};

export function extrudeShapes(shapes: Shape2[], o: ExtrudeOptions): THREE.BufferGeometry {
  const k = 1 / Math.max(1e-3, o.unitScale);
  const parts: THREE.BufferGeometry[] = [];
  for (const s of shapes) {
    if (s.opacity <= 0 || (!s.fill && !s.stroke)) continue;
    const world = s.paths.map((p) => transformPath(p, s.xf));
    const scale = Math.sqrt(Math.abs(s.xf[0] * s.xf[3] - s.xf[1] * s.xf[2]));
    const outline = s.fill ? world : outlinePaths(world, s.strokeStyle.width * scale, s.strokeStyle.join, s.strokeStyle.cap);
    const groups = nestPaths(outline);
    if (!groups.length) continue;
    const tshapes = groups.map((g) => {
      const sh = new THREE.Shape(toV2(g.outer, k, true));
      for (const h of g.holes) sh.holes.push(new THREE.Path(toV2(h, k, false)));
      return sh;
    });
    const bevel = Math.max(0, o.bevel);
    const g = new THREE.ExtrudeGeometry(tshapes, {
      depth: Math.max(1e-4, o.depth),
      curveSegments: 1,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: Math.max(1, Math.round(o.bevelSegments)),
    });
    g.translate(0, 0, -o.depth / 2);
    const paint = s.fill ?? s.stroke!;
    if (o.shapeColours) {
      // 2D colours are display (sRGB) values; vertex colours are linear
      const col = new THREE.Color().setRGB(paint.a[0], paint.a[1], paint.a[2], THREE.SRGBColorSpace);
      const n = g.getAttribute('position').count;
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.set([col.r, col.g, col.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    parts.push(g.index ? g.toNonIndexed() : g);
  }
  if (!parts.length) return new THREE.BufferGeometry();
  const out = mergeAll(parts);
  out.computeVertexNormals();
  return out;
}

function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const names = ['position', 'normal', 'uv', 'color'].filter((n) => parts.every((p) => p.getAttribute(n)));
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const size = parts[0].getAttribute(name).itemSize;
    const total = parts.reduce((a, p) => a + p.getAttribute(name).count, 0);
    const arr = new Float32Array(total * size);
    let off = 0;
    for (const p of parts) {
      const a = p.getAttribute(name).array as Float32Array;
      arr.set(a, off);
      off += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  for (const p of parts) p.dispose();
  return out;
}
