// Image node: draws an image asset over the screen with fit / zoom / offset / rotation / tiling and colour controls.
import * as THREE from 'three';
import { fullscreenMaterial, PingPong, type FullscreenPass } from './passes';

const FRAG = `
uniform sampler2D tImg;
uniform bool hasImg;
uniform bool linearImg;
uniform vec2 imgSize;
uniform vec2 res;
uniform int fit;
uniform int tile;
uniform float zoom;
uniform vec2 offset;
uniform float angle;
uniform vec3 tint;
uniform float brightness;
uniform float contrast;
uniform float saturation;
uniform float opacity;
uniform vec3 background;

void main() {
  float sa = res.x / res.y;
  // screen position in screen heights, centred; then into the image's frame
  vec2 p = (vUv - 0.5) * vec2(sa, 1.0) - offset;
  float c = cos(angle), s = sin(angle);
  p = mat2(c, -s, s, c) * p / max(zoom, 1e-4);
  float ia = imgSize.x / max(imgSize.y, 1.0);
  vec2 size; // image size in screen heights
  if (fit == 0) size = ia > sa ? vec2(ia, 1.0) : vec2(sa, sa / ia);       // cover
  else if (fit == 1) size = ia > sa ? vec2(sa, sa / ia) : vec2(ia, 1.0);  // contain
  else if (fit == 2) size = vec2(sa, 1.0);                                // stretch
  else size = imgSize / 1080.0;                                           // original pixels at 1080p
  vec2 uv = p / size + 0.5;

  vec4 img = hasImg ? texture(tImg, uv) : vec4(0.0);
  // outside the image when not tiled: anti-aliased edge
  float m = 1.0;
  if (tile == 0) {
    vec2 e = min(uv, 1.0 - uv) / max(fwidth(uv), vec2(1e-6));
    m = clamp(min(e.x, e.y) + 0.5, 0.0, 1.0);
  }
  vec3 col = max((img.rgb - 0.5) * contrast + 0.5, 0.0);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(l), col, saturation), 0.0) * tint * brightness;
  // HDR / EXR are linear light: encode like the 8-bit images so both look the same on screen
  if (linearImg) col = pow(col, vec3(1.0 / 2.2));
  float a = img.a * m * opacity;
  outColor = vec4(mix(background, col, a), a);
}
`;

export class ImageNodeRuntime {
  readonly pp: PingPong;
  private material = fullscreenMaterial(FRAG, {
    tImg: { value: null },
    hasImg: { value: false },
    linearImg: { value: false },
    imgSize: { value: new THREE.Vector2(1, 1) },
    res: { value: new THREE.Vector2(1, 1) },
    fit: { value: 0 },
    tile: { value: 0 },
    zoom: { value: 1 },
    offset: { value: new THREE.Vector2() },
    angle: { value: 0 },
    tint: { value: new THREE.Vector3(1, 1, 1) },
    brightness: { value: 1 },
    contrast: { value: 1 },
    saturation: { value: 1 },
    opacity: { value: 1 },
    background: { value: new THREE.Vector3() },
  });

  constructor(w: number, h: number) {
    this.pp = new PingPong(w, h);
  }

  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, tex: THREE.Texture | null, res: [number, number], p: Record<string, number[]>, time: number): THREE.Texture {
    const u = this.material.uniforms;
    const num = (k: string, d: number) => p[k]?.[0] ?? d;
    const img = tex?.image as { width?: number; height?: number } | undefined;
    u.tImg.value = tex;
    u.hasImg.value = !!tex;
    u.linearImg.value = !!tex && tex.type !== THREE.UnsignedByteType;
    (u.imgSize.value as THREE.Vector2).set(img?.width ?? 1, img?.height ?? 1);
    (u.res.value as THREE.Vector2).set(res[0], res[1]);
    u.fit.value = Math.round(num('fit', 0));
    u.tile.value = Math.round(num('tile', 0));
    u.zoom.value = num('zoom', 1);
    const off = p.offset ?? [0, 0];
    const scroll = p.scroll ?? [0, 0];
    (u.offset.value as THREE.Vector2).set(off[0] + scroll[0] * time, off[1] + scroll[1] * time);
    u.angle.value = ((num('angle', 0) + num('spin', 0) * time) * Math.PI) / 180;
    (u.tint.value as THREE.Vector3).fromArray(p.tint ?? [1, 1, 1]);
    u.brightness.value = num('brightness', 1);
    u.contrast.value = num('contrast', 1);
    u.saturation.value = num('saturation', 1);
    u.opacity.value = num('opacity', 1);
    (u.background.value as THREE.Vector3).fromArray(p.background ?? [0, 0, 0]);
    pass.render(renderer, this.material, this.pp.write);
    this.pp.swap();
    return this.pp.read.texture;
  }

  dispose(): void {
    this.pp.dispose();
    this.material.dispose();
  }
}
