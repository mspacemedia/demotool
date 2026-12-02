// Model file parsing shared by the editor and the standalone player.
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { USDLoader } from 'three/addons/loaders/USDLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { isLutFile, lutTexture, parseCube } from './lut';
import type { ModelSource } from './render/objects';

let gltf: GLTFLoader | null = null;
let dracoPath = 'draco/';

/** Where the Draco decoder files live (directory URL ending in '/'). */
export function setDracoPath(path: string): void {
  dracoPath = path;
  gltf = null;
}

function gltfLoader(): GLTFLoader {
  if (!gltf) {
    const draco = new DRACOLoader();
    draco.setDecoderPath(dracoPath);
    gltf = new GLTFLoader();
    gltf.setDRACOLoader(draco);
    gltf.setMeshoptDecoder(MeshoptDecoder);
  }
  return gltf;
}

export async function parseModel(name: string, buffer: ArrayBuffer): Promise<ModelSource> {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'glb' || ext === 'gltf') {
    const g = await gltfLoader().parseAsync(buffer, '');
    return { scene: g.scene, animations: g.animations };
  }
  if (ext === 'usdz' || ext === 'usd' || ext === 'usda' || ext === 'usdc') {
    const group = await new Promise<THREE.Group>((resolve, reject) => new USDLoader().parse(buffer, '', resolve, reject));
    return { scene: group, animations: group.animations ?? [] };
  }
  if (ext === 'fbx') {
    const group = new FBXLoader().parse(buffer, '');
    return { scene: group, animations: group.animations ?? [] };
  }
  if (ext === 'obj') {
    const group = new OBJLoader().parse(new TextDecoder().decode(buffer));
    return { scene: group, animations: [] };
  }
  throw new Error(`Unsupported model format: .${ext}`);
}

/** Decoded image: a browser bitmap (8-bit, sRGB) or a float texture (HDR / EXR, linear light). */
export type DecodedImage = ImageBitmap | THREE.Texture;

/** True for high-dynamic-range files that the browser can't decode itself. */
export function isHdrImage(name: string): boolean {
  return /\.(hdr|exr)$/i.test(name);
}

/**
 * Decode an image asset, flipped so uv (0,0) is bottom-left as in GL / Shadertoy.
 * PNG / JPG / WebP / GIF / AVIF go through the browser; Radiance .hdr and OpenEXR through three's loaders.
 * A .cube colour LUT becomes a float strip texture for the LUT effect (see lut.ts).
 */
export async function decodeImage(name: string, blob: Blob): Promise<DecodedImage> {
  if (isLutFile(name)) return lutTexture(parseCube(await blob.text()));
  if (!isHdrImage(name)) return createImageBitmap(blob, { imageOrientation: 'flipY' });
  const loader = /\.exr$/i.test(name)
    ? new (await import('three/addons/loaders/EXRLoader.js')).EXRLoader()
    : new (await import('three/addons/loaders/HDRLoader.js')).HDRLoader();
  loader.setDataType(THREE.HalfFloatType);
  const url = URL.createObjectURL(blob);
  try {
    return await loader.loadAsync(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
