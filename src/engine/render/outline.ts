import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';

const viewport = new THREE.Vector4();

/** Screen-space strokes are drawn as triangles, but don't represent a mesh surface. */
export class OutlineSegments extends LineSegments2 {
  override raycast(): void {}

  override onBeforeRender(renderer: THREE.WebGLRenderer): void {
    renderer.getCurrentViewport(viewport);
    this.material.resolution.set(viewport.z, viewport.w);
  }
}

export function isSurfaceMesh(object: THREE.Object3D): object is THREE.Mesh {
  return !!(object as THREE.Mesh).isMesh && !(object instanceof OutlineSegments);
}

const wideGeometries = new WeakMap<THREE.BufferGeometry, Map<THREE.BufferGeometry, LineSegmentsGeometry>>();

/** Share expanded segments between instances and release them when the owning surface is disposed. */
export function wideOutlineGeometry(surface: THREE.BufferGeometry, edges: THREE.BufferGeometry): LineSegmentsGeometry {
  let cached = wideGeometries.get(surface);
  if (!cached) {
    const geometries = new Map<THREE.BufferGeometry, LineSegmentsGeometry>();
    const dispose = () => {
      for (const geometry of geometries.values()) geometry.dispose();
      wideGeometries.delete(surface);
      surface.removeEventListener('dispose', dispose);
    };
    surface.addEventListener('dispose', dispose);
    wideGeometries.set(surface, (cached = geometries));
  }
  let geometry = cached.get(edges);
  if (!geometry) {
    geometry = new LineSegmentsGeometry().setPositions(edges.getAttribute('position').array as Float32Array);
    cached.set(edges, geometry);
  }
  return geometry;
}
