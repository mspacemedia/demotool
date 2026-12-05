// Intersect a triangle mesh with Voronoi cells, preserving the outside surface and closing cuts on solid meshes.
import * as THREE from 'three';

interface Vertex {
  position: THREE.Vector3;
  normal: THREE.Vector3;
}

interface Face {
  vertices: Vertex[];
  cut: boolean;
}

interface CutPlane {
  normal: THREE.Vector3;
  offset: number;
}

interface CellFace {
  points: THREE.Vector3[];
  plane?: CutPlane;
}

interface Cell {
  bounds: THREE.Box3;
  planes: CutPlane[];
}

export interface FractureSurface {
  faces: Face[];
  bounds: THREE.Box3;
  epsilon: number;
  closed: boolean;
}

function positionKey(point: THREE.Vector3, epsilon: number): string {
  return [Math.round(point.x / epsilon), Math.round(point.y / epsilon), Math.round(point.z / epsilon)].join(',');
}

function edgeKey(a: string, b: string): string {
  return a < b ? a + '|' + b : b + '|' + a;
}

/** Read indexed or non-indexed triangles, welding positions for topology checks across UV/normal seams. */
export function fractureSurface(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): FractureSurface {
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  const index = geometry.getIndex();
  const total = index?.count ?? positions.count;
  const start = geometry.drawRange.start;
  const end = Math.min(total, start + geometry.drawRange.count);
  const bounds = new THREE.Box3();
  const faces: Face[] = [];
  const reverse = matrix.determinant() < 0;

  for (let i = start; i + 2 < end; i += 3) {
    const corners = reverse ? [i, i + 2, i + 1] : [i, i + 1, i + 2];
    const ids = corners.map((j) => index?.getX(j) ?? j);
    const points = ids.map((id) => new THREE.Vector3().fromBufferAttribute(positions, id).applyMatrix4(matrix));
    const normal = THREE.Triangle.getNormal(points[0], points[1], points[2], new THREE.Vector3());
    if (normal.lengthSq() === 0) continue;
    for (const point of points) bounds.expandByPoint(point);
    faces.push({
      cut: false,
      vertices: points.map((position, j) => ({
        position,
        normal: normals ? new THREE.Vector3().fromBufferAttribute(normals, ids[j]).applyNormalMatrix(normalMatrix) : normal,
      })),
    });
  }

  const size = bounds.getSize(new THREE.Vector3());
  const epsilon = Math.max(1e-9, Math.max(size.x, size.y, size.z) * 1e-7);
  const edges = new Map<string, number>();
  for (const face of faces) {
    const keys = face.vertices.map((v) => positionKey(v.position, epsilon));
    for (let i = 0; i < keys.length; i++) {
      const a = keys[i], b = keys[(i + 1) % keys.length];
      if (a === b) continue;
      const key = edgeKey(a, b);
      edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1));
    }
  }
  return { faces, bounds, epsilon, closed: edges.size > 0 && [...edges.values()].every((balance) => balance === 0) };
}

function planeBasis(normal: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const axis = Math.abs(normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(normal, axis).normalize();
  return [u, new THREE.Vector3().crossVectors(normal, u)];
}

/** Clip the convex bounding cell first, to discard seed planes that cannot affect the mesh. */
function clipCell(faces: CellFace[], plane: CutPlane, epsilon: number): CellFace[] {
  const result: CellFace[] = [];
  const cap = new Map<string, THREE.Vector3>();
  let crossed = false;
  for (const face of faces) {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < face.points.length; i++) {
      const a = face.points[i], b = face.points[(i + 1) % face.points.length];
      const da = plane.normal.dot(a) - plane.offset, db = plane.normal.dot(b) - plane.offset;
      if (da <= epsilon) points.push(a);
      else crossed = true;
      if (Math.abs(da) <= epsilon) cap.set(positionKey(a, epsilon), a);
      if ((da < -epsilon && db > epsilon) || (da > epsilon && db < -epsilon)) {
        const point = a.clone().lerp(b, da / (da - db));
        points.push(point);
        cap.set(positionKey(point, epsilon), point);
      }
    }
    if (points.length >= 3) result.push({ points, plane: face.plane });
  }
  if (crossed && result.length && cap.size >= 3) {
    const points = [...cap.values()];
    const centre = points.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / points.length);
    const [u, v] = planeBasis(plane.normal);
    const angle = (point: THREE.Vector3) => {
      const delta = point.clone().sub(centre);
      return Math.atan2(delta.dot(v), delta.dot(u));
    };
    points.sort((a, b) => angle(a) - angle(b));
    result.push({ points, plane });
  }
  return result;
}

export function voronoiCells(bounds: THREE.Box3, seeds: THREE.Vector3[]): Cell[] {
  if (bounds.isEmpty()) return [];
  const epsilon = Math.max(1e-9, bounds.getSize(new THREE.Vector3()).length() * 1e-9);
  // Pad flat surfaces too, so they can be partitioned by the same volume cells.
  const box = bounds.clone().expandByScalar(epsilon * 16);
  const corners = Array.from({ length: 8 }, (_, i) => new THREE.Vector3(
    i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z,
  ));
  const initial: CellFace[] = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]]
    .map((indices) => ({ points: indices.map((i) => corners[i]) }));

  return seeds.map((seed) => {
    const planes = seeds.map((other) => other.clone().sub(seed))
      .filter((delta) => delta.lengthSq() > epsilon * epsilon)
      .sort((a, b) => a.lengthSq() - b.lengthSq())
      .map((delta) => {
        const distance = delta.length();
        const normal = delta.multiplyScalar(1 / distance);
        return { normal, offset: normal.dot(seed) + distance * 0.5 };
      });
    const cell = planes.reduce((faces, plane) => clipCell(faces, plane, epsilon), initial);
    const used = new Set(cell.flatMap((face) => face.plane ? [face.plane] : []));
    return { bounds: new THREE.Box3().setFromPoints(cell.flatMap((face) => face.points)), planes: planes.filter((plane) => used.has(plane)) };
  });
}

function contains(contour: THREE.Vector2[], point: THREE.Vector2): boolean {
  let inside = false;
  for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
    const a = contour[i], b = contour[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function cutFaces(polygons: Face[], plane: CutPlane, epsilon: number): Face[] {
  const points = new Map<string, THREE.Vector3>();
  const edges = new Map<string, [string, string]>();
  for (const face of polygons) {
    for (let i = 0; i < face.vertices.length; i++) {
      const a = face.vertices[i].position, b = face.vertices[(i + 1) % face.vertices.length].position;
      if (Math.abs(plane.normal.dot(a) - plane.offset) > epsilon || Math.abs(plane.normal.dot(b) - plane.offset) > epsilon) continue;
      const ka = positionKey(a, epsilon), kb = positionKey(b, epsilon);
      if (ka === kb) continue;
      const key = edgeKey(ka, kb);
      if (!edges.delete(key)) edges.set(key, [ka, kb]);
      points.set(ka, a);
      points.set(kb, b);
    }
  }

  const adjacency = new Map<string, Set<string>>();
  for (const [a, b] of edges.values()) {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  }
  const [u, v] = planeBasis(plane.normal);
  const loops: { points: THREE.Vector3[]; contour: THREE.Vector2[]; area: number; depth: number; parent: number }[] = [];
  for (const [start, neighbors] of adjacency) {
    while (neighbors.size) {
      const path: THREE.Vector3[] = [];
      let current = start;
      for (;;) {
        const next = adjacency.get(current)?.values().next().value;
        if (next === undefined) break;
        path.push(points.get(current)!);
        adjacency.get(current)!.delete(next);
        adjacency.get(next)!.delete(current);
        current = next;
        if (current === start) break;
      }
      if (current !== start || path.length < 3) continue;
      const contour = path.map((p) => new THREE.Vector2(p.dot(u), p.dot(v)));
      const area = Math.abs(THREE.ShapeUtils.area(contour));
      if (area > epsilon * epsilon) loops.push({ points: path, contour, area, depth: 0, parent: -1 });
    }
  }

  loops.sort((a, b) => b.area - a.area);
  for (let i = 0; i < loops.length; i++) {
    const loop = loops[i];
    loop.parent = loops.findLastIndex((outer, j) => j < i && contains(outer.contour, loop.contour[0]));
    if (loop.parent !== -1) loop.depth = loops[loop.parent].depth + 1;
  }
  const caps: Face[] = [];
  const triangle = new THREE.Triangle(), normal = new THREE.Vector3();
  for (let i = 0; i < loops.length; i++) {
    const outer = loops[i];
    if (outer.depth % 2 !== 0) continue;
    const holes = loops.filter((loop) => loop.parent === i);
    const vertices = [outer, ...holes].flatMap((loop) => loop.points).map((position) => ({ position, normal: plane.normal }));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer.contour, holes.map((hole) => hole.contour))) {
      triangle.set(vertices[a].position, vertices[b].position, vertices[c].position).getNormal(normal);
      if (normal.lengthSq() === 0) continue;
      caps.push({ vertices: normal.dot(plane.normal) > 0 ? [vertices[a], vertices[b], vertices[c]] : [vertices[a], vertices[c], vertices[b]], cut: true });
    }
  }
  return caps;
}

function clipSurface(faces: Face[], plane: CutPlane, epsilon: number, closed: boolean): Face[] {
  const result: Face[] = [];
  let clipped = false;
  for (const face of faces) {
    const distances = face.vertices.map(({ position }) => {
      const distance = plane.normal.dot(position) - plane.offset;
      return Math.abs(distance) <= epsilon ? 0 : distance;
    });
    if (distances.every((d) => d <= 0)) {
      result.push(face);
      continue;
    }
    clipped = true;
    if (distances.every((d) => d >= 0)) continue;
    const vertices: Vertex[] = [];
    const count = face.vertices.length;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const a = face.vertices[i], b = face.vertices[j], da = distances[i], db = distances[j];
      if (da <= 0) vertices.push(a);
      if (da * db < 0) {
        const t = da / (da - db);
        vertices.push({ position: a.position.clone().lerp(b.position, t), normal: a.normal.clone().lerp(b.normal, t).normalize() });
      }
    }
    if (vertices.length >= 3) result.push({ vertices, cut: face.cut });
  }
  if (closed && clipped) result.push(...cutFaces(result, plane, epsilon));
  return result;
}

/** One piece per non-empty intersection. Group 0 is the original surface, group 1 the cut interior. */
export function fracturePieces(surface: FractureSurface, cells: Cell[]): { geometry: THREE.BufferGeometry; centre: THREE.Vector3 }[] {
  const pieces: { geometry: THREE.BufferGeometry; centre: THREE.Vector3 }[] = [];
  for (const cell of cells) {
    if (!surface.bounds.intersectsBox(cell.bounds)) continue;
    const faces = cell.planes.reduce((remaining, plane) => clipSurface(remaining, plane, surface.epsilon, surface.closed), surface.faces);
    if (faces.length === 0) continue;
    const bounds = new THREE.Box3();
    for (const face of faces) for (const vertex of face.vertices) bounds.expandByPoint(vertex.position);
    const centre = bounds.getCenter(new THREE.Vector3());
    const positions: number[] = [], normals: number[] = [];
    const geometry = new THREE.BufferGeometry();
    for (const cut of [false, true]) {
      const start = positions.length / 3;
      for (const face of faces) {
        if (face.cut !== cut) continue;
        for (let i = 1; i < face.vertices.length - 1; i++) {
          for (const { position, normal } of [face.vertices[0], face.vertices[i], face.vertices[i + 1]]) {
            positions.push(position.x - centre.x, position.y - centre.y, position.z - centre.z);
            normals.push(normal.x, normal.y, normal.z);
          }
        }
      }
      geometry.addGroup(start, positions.length / 3 - start, cut ? 1 : 0);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.computeBoundingSphere();
    pieces.push({ geometry, centre });
  }
  return pieces;
}
