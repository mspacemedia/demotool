// Planar mirrors for 3D objects (the Material "mirror" param).
//
// Before the main render of a Render 3D, every node whose mirror amount is above 0 gets one extra render of the
// scene from the camera mirrored in its plane (the classic reflector: oblique near plane so nothing behind the
// mirror leaks in). The material then looks the reflection up projectively (vDtMirror in shaderProgram.ts).
// The plane is the flattest side of the node's first mesh: a Plane's own surface, a box's top, and so on.
import * as THREE from 'three';
import { deformOfMaterial, type DeformProgram } from './shaderProgram';
import { isSurfaceMesh } from './outline';

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _n = new THREE.Vector3();
const _p = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _view = new THREE.Vector3();
const _target = new THREE.Vector3();
const _look = new THREE.Vector3();
const _rot = new THREE.Matrix4();
const _plane = new THREE.Plane();
const _clip = new THREE.Vector4();
const _q = new THREE.Vector4();
const _nm = new THREE.Matrix3();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** The mirror plane of a mesh in world space: normal into `n`, a point on it into `p`. False if it has no geometry. */
export function mirrorPlane(mesh: THREE.Mesh, camPos: THREE.Vector3, n: THREE.Vector3, p: THREE.Vector3): boolean {
  const geo = mesh.geometry;
  if (!geo?.attributes.position) return false;
  if (!geo.boundingBox) geo.computeBoundingBox();
  _box.copy(geo.boundingBox!);
  _box.getSize(_size);
  // the thinnest axis of the mesh's own box is the mirror's normal (a Plane: z)
  const axis = _size.x <= _size.y && _size.x <= _size.z ? 0 : _size.y <= _size.z ? 1 : 2;
  n.set(0, 0, 0).setComponent(axis, 1);
  _box.getCenter(p);
  mesh.updateWorldMatrix(true, false);
  _nm.getNormalMatrix(mesh.matrixWorld);
  // the face of the box on the camera's side
  const top = p.clone().setComponent(axis, _box.max.getComponent(axis)).applyMatrix4(mesh.matrixWorld);
  const bottom = p.clone().setComponent(axis, _box.min.getComponent(axis)).applyMatrix4(mesh.matrixWorld);
  n.applyMatrix3(_nm).normalize();
  if (n.lengthSq() < 0.5) return false;
  if (_view.subVectors(camPos, top).dot(n) >= 0) p.copy(top);
  else {
    p.copy(bottom);
    n.negate();
  }
  return true;
}

/** Each mirror's deform (one mirror per node) and the first mesh that carries it. */
export function findMirrors(scene: THREE.Object3D): Map<DeformProgram, THREE.Mesh[]> {
  const found = new Map<DeformProgram, THREE.Mesh[]>();
  scene.traverseVisible((m) => {
    if (!isSurfaceMesh(m) || (m as THREE.InstancedMesh).isInstancedMesh) return;
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const d = mat && deformOfMaterial.get(mat);
    if (!d || (d.uniforms.uMirror.value as number) <= 0) return;
    const list = found.get(d);
    if (list) list.push(m);
    else found.set(d, [m]);
  });
  return found;
}

export class MirrorRenderer {
  private camera = new THREE.PerspectiveCamera();

  /** Render the reflection of every mirror in `scene` as seen from `camera` (call before the main render). */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, width: number, height: number): void {
    const mirrors = findMirrors(scene);
    if (!mirrors.size) return;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const prevTarget = renderer.getRenderTarget();
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    for (const [d, meshes] of mirrors) {
      const mesh = meshes[0];
      _camPos.setFromMatrixPosition(camera.matrixWorld);
      if (!mirrorPlane(mesh, _camPos, _n, _p)) continue;
      const target = this.target(d, width, height);
      // the mirrored camera (as three's Reflector)
      _view.subVectors(_p, _camPos);
      _view.reflect(_n).negate().add(_p);
      _rot.extractRotation(camera.matrixWorld);
      _look.set(0, 0, -1).applyMatrix4(_rot).add(_camPos);
      _target.subVectors(_p, _look).reflect(_n).negate().add(_p);
      const vc = this.camera;
      vc.position.copy(_view);
      vc.up.set(0, 1, 0).applyMatrix4(_rot).reflect(_n);
      vc.lookAt(_target);
      vc.updateMatrixWorld();
      vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
      vc.projectionMatrix.copy((camera as THREE.PerspectiveCamera).projectionMatrix);
      vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();
      const mat = d.uniforms.uMirrorMat.value as THREE.Matrix4;
      mat.copy(BIAS).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
      // oblique near plane = the mirror plane, so what is behind the mirror is clipped (Lengyel)
      _plane.setFromNormalAndCoplanarPoint(_n, _p).applyMatrix4(vc.matrixWorldInverse);
      _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
      const e = vc.projectionMatrix.elements;
      if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        _q.set((Math.sign(_clip.x) + e[8]) / e[0], (Math.sign(_clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
        _clip.multiplyScalar(2 / _clip.dot(_q));
        e[2] = _clip.x;
        e[6] = _clip.y;
        e[10] = _clip.z + 1 - 0.003;
        e[14] = _clip.w;
      }
      // the mirror itself (all meshes of this node) is not in its own reflection, and is not read while written
      const hidden = meshes.filter((m) => m.visible);
      for (const m of hidden) m.visible = false;
      d.uniforms.uMirrorTex.value = null;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, vc);
      for (const m of hidden) m.visible = true;
      d.uniforms.uMirrorTex.value = target.texture;
    }
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
  }

  private target(d: DeformProgram, width: number, height: number): THREE.WebGLRenderTarget {
    let t = d.mirrorTarget;
    if (t && (t.width !== width || t.height !== height)) t.setSize(width, height);
    if (!t) {
      t = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        depthBuffer: true,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
      });
      d.mirrorTarget = t;
    }
    return t;
  }
}
