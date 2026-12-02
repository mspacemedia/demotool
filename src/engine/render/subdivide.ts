// Subdivision for vertex deform: splits triangles (longest edge first) until no edge is longer than maxEdge,
// so vertex shaders have enough vertices to bend. Every attribute is carried along (uv, colour, skinning,
// morph targets) and material groups are kept. Neighbouring triangles split shared edges at the same point,
// so no cracks open. With smooth > 0 new vertices are pushed onto a curved surface (Phong tessellation with
// normals averaged across faces), which rounds low-poly shapes like a subdivision surface.
import * as THREE from 'three';

const NO_INTERP = new Set(['skinIndex', 'skinWeight']); // copied from an endpoint, never averaged

export interface SubdivideOptions {
  maxEdge: number;
  smooth?: number;
  /** give up (return null) above this many triangles */
  maxTriangles?: number;
}

export function subdivide(source: THREE.BufferGeometry, opts: SubdivideOptions): THREE.BufferGeometry | null {
  const maxTris = opts.maxTriangles ?? 1_500_000;
  const smooth = Math.max(0, Math.min(1, opts.smooth ?? 0));
  const g = source.index ? source.toNonIndexed() : source;
  const pos = g.attributes.position;
  if (!pos) return null;
  const names = Object.keys(g.attributes);
  const gm = g.morphAttributes as Record<string, THREE.BufferAttribute[]>;
  const morphNames = Object.keys(gm);

  // growable vertex store: one number[] per attribute (and per morph target)
  const attrs = names.map((n) => ({ name: n, src: g.attributes[n] as THREE.BufferAttribute, size: g.attributes[n].itemSize, data: [] as number[] }));
  const morphs = morphNames.flatMap((n) => gm[n].map((a, i) => ({ name: n, i, src: a as THREE.BufferAttribute, size: a.itemSize, data: [] as number[] })));
  const P: number[] = []; // positions (x,y,z) for fast edge lengths
  const SN: number[] = []; // shape normals: averaged across faces that share a position
  const vertexCount0 = pos.count;

  // averaged normals per position, so curved midpoints agree between neighbouring (even flat-shaded) faces
  const key = (x: number, y: number, z: number) => `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
  const avg = new Map<string, THREE.Vector3>();
  if (smooth > 0) {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let t = 0; t < vertexCount0; t += 3) {
      a.fromBufferAttribute(pos, t);
      b.fromBufferAttribute(pos, t + 1);
      c.fromBufferAttribute(pos, t + 2);
      const n = new THREE.Vector3().subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)); // area-weighted
      for (const v of [a, b, c]) {
        const k = key(v.x, v.y, v.z);
        const s = avg.get(k);
        if (s) s.add(n);
        else avg.set(k, n.clone());
      }
    }
    for (const v of avg.values()) v.normalize();
  }

  for (let v = 0; v < vertexCount0; v++) {
    for (const a of attrs) for (let c = 0; c < a.size; c++) a.data.push(a.src.getComponent(v, c));
    for (const m of morphs) for (let c = 0; c < m.size; c++) m.data.push(m.src.getComponent(v, c));
    const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
    P.push(x, y, z);
    if (smooth > 0) {
      const n = avg.get(key(x, y, z))!;
      SN.push(n.x, n.y, n.z);
    }
  }

  const edgeMid = new Map<string, number>();
  const tmp = new THREE.Vector3();
  const midpoint = (i: number, j: number): number => {
    const k = i < j ? `${i}_${j}` : `${j}_${i}`;
    const hit = edgeMid.get(k);
    if (hit !== undefined) return hit;
    const id = P.length / 3;
    for (const a of attrs) {
      const interp = !NO_INTERP.has(a.name);
      for (let c = 0; c < a.size; c++) a.data.push(interp ? (a.data[i * a.size + c] + a.data[j * a.size + c]) / 2 : a.data[i * a.size + c]);
      if (a.name === 'normal' && a.size === 3) {
        const o = id * 3;
        tmp.set(a.data[o], a.data[o + 1], a.data[o + 2]).normalize();
        a.data[o] = tmp.x;
        a.data[o + 1] = tmp.y;
        a.data[o + 2] = tmp.z;
      }
    }
    for (const m of morphs) for (let c = 0; c < m.size; c++) m.data.push((m.data[i * m.size + c] + m.data[j * m.size + c]) / 2);
    let mx = (P[i * 3] + P[j * 3]) / 2, my = (P[i * 3 + 1] + P[j * 3 + 1]) / 2, mz = (P[i * 3 + 2] + P[j * 3 + 2]) / 2;
    if (smooth > 0) {
      // Phong tessellation: average of the midpoint projected onto both endpoints' tangent planes
      let px = 0, py = 0, pz = 0;
      for (const e of [i, j]) {
        const nx = SN[e * 3], ny = SN[e * 3 + 1], nz = SN[e * 3 + 2];
        const d = (mx - P[e * 3]) * nx + (my - P[e * 3 + 1]) * ny + (mz - P[e * 3 + 2]) * nz;
        px += (mx - d * nx) / 2;
        py += (my - d * ny) / 2;
        pz += (mz - d * nz) / 2;
      }
      mx += (px - mx) * smooth;
      my += (py - my) * smooth;
      mz += (pz - mz) * smooth;
      tmp.set(SN[i * 3] + SN[j * 3], SN[i * 3 + 1] + SN[j * 3 + 1], SN[i * 3 + 2] + SN[j * 3 + 2]).normalize();
      SN.push(tmp.x, tmp.y, tmp.z);
      const pa = attrs.find((a) => a.name === 'position')!;
      pa.data[id * 3] = mx;
      pa.data[id * 3 + 1] = my;
      pa.data[id * 3 + 2] = mz;
    }
    P.push(mx, my, mz);
    edgeMid.set(k, id);
    return id;
  };

  const len2 = (i: number, j: number) => {
    const dx = P[i * 3] - P[j * 3], dy = P[i * 3 + 1] - P[j * 3 + 1], dz = P[i * 3 + 2] - P[j * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };
  const max2 = opts.maxEdge * opts.maxEdge;

  // split each material group separately so the groups survive
  const ranges = g.groups.length ? g.groups.map((gr) => ({ start: gr.start, count: Math.min(gr.count, vertexCount0 - gr.start), mat: gr.materialIndex ?? 0 })) : [{ start: 0, count: vertexCount0, mat: 0 }];
  const index: number[] = [];
  const groups: { start: number; count: number; mat: number }[] = [];
  for (const r of ranges) {
    const start = index.length;
    const stack: number[] = [];
    for (let t = r.start; t + 2 < r.start + r.count; t += 3) stack.push(t, t + 1, t + 2);
    while (stack.length) {
      const c = stack.pop()!, b = stack.pop()!, a = stack.pop()!;
      const ab = len2(a, b), bc = len2(b, c), ca = len2(c, a);
      const m = Math.max(ab, bc, ca);
      if (m <= max2) {
        index.push(a, b, c);
        if (index.length / 3 > maxTris) return null;
        continue;
      }
      // bisect the longest edge, keeping the winding
      if (m === ab) {
        const d = midpoint(a, b);
        stack.push(a, d, c, d, b, c);
      } else if (m === bc) {
        const d = midpoint(b, c);
        stack.push(a, b, d, a, d, c);
      } else {
        const d = midpoint(c, a);
        stack.push(a, b, d, d, b, c);
      }
      if (P.length / 3 > maxTris * 3) return null;
    }
    groups.push({ start, count: index.length - start, mat: r.mat });
  }

  const out = new THREE.BufferGeometry();
  for (const a of attrs) {
    const Arr = (a.src.array.constructor as unknown as { new (n: number[]): THREE.TypedArray }) ?? Float32Array;
    out.setAttribute(a.name, new THREE.BufferAttribute(new Arr(a.data), a.size, a.src.normalized));
  }
  const om = out.morphAttributes as Record<string, THREE.BufferAttribute[]>;
  for (const n of morphNames) om[n] = [];
  for (const m of morphs) om[m.name][m.i] = new THREE.Float32BufferAttribute(m.data, m.size);
  out.morphTargetsRelative = g.morphTargetsRelative;
  out.setIndex(index);
  if (g.groups.length) for (const gr of groups) out.addGroup(gr.start, gr.count, gr.mat);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Detail level (0 = off) -> max edge length, relative to a reference size. */
export const detailEdge = (reference: number, level: number) => reference / Math.pow(2, level + 1);
