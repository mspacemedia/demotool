// A Field shaped like an object (Field shape "Object"): the wired object's meshes baked into a small grid of
// signed distances (negative inside), in the object's own space. Particles and Array copies then look their
// weight up with one trilinear sample, however detailed the mesh is.
//
// Distance: the surface is sampled densely, each grid point gets its nearest sample, spread through the grid by
// forward / backward sweeps. Inside / outside: rays along z through every grid column, counting crossings.
// Open meshes (a Plane, a single-sided model) have no inside: their distance is unsigned, so the field is a shell
// around the surface.
import * as THREE from 'three';
import { isSurfaceMesh } from './render/outline';

/** grid points along the longest side */
const RES = 40;

export class ObjectSdf {
  /** grid origin and spacing in the object's space */
  readonly min = new THREE.Vector3();
  h = 1;
  nx = 0;
  ny = 0;
  nz = 0;
  data = new Float32Array(0);
  /** false for open meshes: distances are unsigned */
  closed = true;
  /** centre and bounding radius of the object (its space) */
  readonly center = new THREE.Vector3();
  radius = 1;

  /** Bake the meshes under `root` (in root's space). Returns false if there are no triangles. */
  build(root: THREE.Object3D): boolean {
    const tris = collectTriangles(root);
    if (!tris.length) return false;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < tris.length; i += 3) box.expandByPoint(v.set(tris[i], tris[i + 1], tris[i + 2]));
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(this.center);
    this.radius = Math.max(1e-3, size.length() / 2);
    const ext = Math.max(size.x, size.y, size.z, 1e-3);
    const pad = ext * 0.2;
    this.h = (ext + 2 * pad) / (RES - 1);
    const h = this.h;
    this.min.copy(box.min).subScalar(pad);
    this.nx = Math.max(2, Math.ceil((size.x + 2 * pad) / h) + 1);
    this.ny = Math.max(2, Math.ceil((size.y + 2 * pad) / h) + 1);
    this.nz = Math.max(2, Math.ceil((size.z + 2 * pad) / h) + 1);
    const { nx, ny, nz } = this;
    const N = nx * ny * nz;
    const idx = (i: number, j: number, k: number) => i + nx * (j + ny * k);
    const gx = (i: number) => this.min.x + i * h;
    const gy = (j: number) => this.min.y + j * h;
    const gz = (k: number) => this.min.z + k * h;

    // 1. nearest surface point per grid point: seed from dense samples, then sweep
    const near = new Float32Array(N * 3);
    const dist = new Float32Array(N).fill(Infinity);
    const seed = (px: number, py: number, pz: number) => {
      const fi = (px - this.min.x) / h, fj = (py - this.min.y) / h, fk = (pz - this.min.z) / h;
      const i0 = Math.floor(fi), j0 = Math.floor(fj), k0 = Math.floor(fk);
      for (let di = 0; di <= 1; di++)
        for (let dj = 0; dj <= 1; dj++)
          for (let dk = 0; dk <= 1; dk++) {
            const i = i0 + di, j = j0 + dj, k = k0 + dk;
            if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
            const c = idx(i, j, k);
            const dx = gx(i) - px, dy = gy(j) - py, dz = gz(k) - pz;
            const d = dx * dx + dy * dy + dz * dz;
            if (d < dist[c]) (dist[c] = d), (near[c * 3] = px), (near[c * 3 + 1] = py), (near[c * 3 + 2] = pz);
          }
    };
    const step = h * 0.5;
    for (let t = 0; t < tris.length; t += 9) {
      const ax = tris[t], ay = tris[t + 1], az = tris[t + 2];
      const ux = tris[t + 3] - ax, uy = tris[t + 4] - ay, uz = tris[t + 5] - az;
      const wx = tris[t + 6] - ax, wy = tris[t + 7] - ay, wz = tris[t + 8] - az;
      const nu = Math.min(200, Math.ceil(Math.hypot(ux, uy, uz) / step));
      const nw = Math.min(200, Math.ceil(Math.hypot(wx, wy, wz) / step));
      for (let a = 0; a <= nu; a++)
        for (let b = 0; b <= nw; b++) {
          const s = a / nu, r = b / nw;
          if (s + r > 1 + 1e-6) continue;
          seed(ax + ux * s + wx * r, ay + uy * s + wy * r, az + uz * s + wz * r);
        }
    }
    const relax = (c: number, n: number, i: number, j: number, k: number) => {
      if (dist[n] === Infinity) return;
      const px = near[n * 3], py = near[n * 3 + 1], pz = near[n * 3 + 2];
      const dx = gx(i) - px, dy = gy(j) - py, dz = gz(k) - pz;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < dist[c]) (dist[c] = d), (near[c * 3] = px), (near[c * 3 + 1] = py), (near[c * 3 + 2] = pz);
    };
    for (let pass = 0; pass < 2; pass++) {
      for (let dir = 1; dir >= -1; dir -= 2) {
        const ks = dir > 0 ? 0 : nz - 1, js = dir > 0 ? 0 : ny - 1, is = dir > 0 ? 0 : nx - 1;
        for (let k = ks; k >= 0 && k < nz; k += dir)
          for (let j = js; j >= 0 && j < ny; j += dir)
            for (let i = is; i >= 0 && i < nx; i += dir) {
              const c = idx(i, j, k);
              // the 13 neighbours already visited in this sweep order
              for (let dk = -1; dk <= 0; dk++)
                for (let dj = -1; dj <= 1; dj++)
                  for (let di = -1; di <= 1; di++) {
                    if (dk === 0 && (dj > 0 || (dj === 0 && di >= 0))) continue;
                    const i2 = i + di * dir, j2 = j + dj * dir, k2 = k + dk * dir;
                    if (i2 < 0 || j2 < 0 || k2 < 0 || i2 >= nx || j2 >= ny || k2 >= nz) continue;
                    relax(c, idx(i2, j2, k2), i, j, k);
                  }
            }
      }
    }

    // 2. inside / outside: crossings of rays along z through each grid column
    const cols: number[][] = Array.from({ length: nx * ny }, () => []);
    const jx = h * 1.234e-4, jy = h * 2.345e-4; // keep rays off shared edges
    for (let t = 0; t < tris.length; t += 9) {
      const ax = tris[t], ay = tris[t + 1], bx = tris[t + 3], by = tris[t + 4], cx = tris[t + 6], cy = tris[t + 7];
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-14) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - this.min.x) / h)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - this.min.x) / h));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - this.min.y) / h)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - this.min.y) / h));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const px = gx(i) + jx, py = gy(j) + jy;
          const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
          const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
          const l3 = 1 - l1 - l2;
          if (l1 < 0 || l2 < 0 || l3 < 0) continue;
          cols[i + nx * j].push(l1 * tris[t + 2] + l2 * tris[t + 5] + l3 * tris[t + 8]);
        }
    }
    let odd = 0, crossed = 0;
    for (const c of cols) {
      if (c.length) crossed++;
      if (c.length % 2) odd++;
    }
    this.closed = crossed > 0 && odd / crossed < 0.05;
    const data = new Float32Array(N);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const zs = cols[i + nx * j].sort((a, b) => a - b);
        let q = 0;
        for (let k = 0; k < nz; k++) {
          const z = gz(k);
          while (q < zs.length && zs[q] < z) q++;
          const c = idx(i, j, k);
          const d = Math.sqrt(dist[c]);
          data[c] = this.closed && zs.length % 2 === 0 && q % 2 === 1 ? -d : d;
        }
      }
    this.data = data;
    return true;
  }

  /** Signed distance (object units, negative inside) at a point in the object's space. */
  sample(x: number, y: number, z: number): number {
    const { nx, ny, nz, h, data } = this;
    if (!data.length) return Infinity;
    const fx = (x - this.min.x) / h, fy = (y - this.min.y) / h, fz = (z - this.min.z) / h;
    // outside the grid: distance to the grid plus the value at its edge
    const cx = Math.min(nx - 1, Math.max(0, fx)), cy = Math.min(ny - 1, Math.max(0, fy)), cz = Math.min(nz - 1, Math.max(0, fz));
    const extra = Math.hypot(fx - cx, fy - cy, fz - cz) * h;
    const i = Math.min(nx - 2, Math.floor(cx)), j = Math.min(ny - 2, Math.floor(cy)), k = Math.min(nz - 2, Math.floor(cz));
    const u = cx - i, v = cy - j, w = cz - k;
    const at = (a: number, b: number, c: number) => data[a + nx * (b + ny * c)];
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    const d = l(
      l(l(at(i, j, k), at(i + 1, j, k), u), l(at(i, j + 1, k), at(i + 1, j + 1, k), u), v),
      l(l(at(i, j, k + 1), at(i + 1, j, k + 1), u), l(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), u), v),
      w,
    );
    return d + extra;
  }
}

/** All triangles of the meshes under root, in root's space: flat [ax, ay, az, bx, by, bz, cx, cy, cz, ...]. */
function collectTriangles(root: THREE.Object3D): number[] {
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const out: number[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!isSurfaceMesh(mesh) || (mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.visible) return;
    const pos = mesh.geometry?.attributes.position;
    if (!pos) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const index = mesh.geometry.index;
    const n = index ? index.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(m);
      out.push(v.x, v.y, v.z);
    }
  });
  return out;
}

/** Key of what a bake depends on: the meshes and their geometries (not the root's pose). */
export function sdfKey(root: THREE.Object3D): string {
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const parts: string[] = [];
  const m = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!isSurfaceMesh(mesh) || (mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.visible) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    parts.push(`${mesh.geometry.uuid}:${(mesh.geometry.attributes.position as THREE.BufferAttribute | undefined)?.version ?? 0}:${m.elements.map((e) => e.toFixed(3)).join(',')}`);
  });
  return parts.join('|');
}
