import * as THREE from 'three';
import type { TransitionType } from '../project';

// fadeblack renders as a crossfade whose other side is black (the engine passes black as A)
export const TRANSITION_CODES: Record<TransitionType, number> = { cut: 0, crossfade: 1, fadeblack: 1, wipe: 2, flash: 3, zoom: 4 };

const FRAG = `
precision highp float;
uniform sampler2D uA; // outgoing (below)
uniform sampler2D uB; // incoming (top clip)
uniform float uMix;
uniform int uType;
uniform float uFade;      // master fade amount
uniform vec3 uFadeColor;
uniform vec2 uResolution;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float m = clamp(uMix, 0.0, 1.0);
  vec3 a = texture(uA, uv).rgb;
  vec3 b = texture(uB, uv).rgb;
  vec3 col = b;
  if (uType == 1) {
    col = mix(a, b, m);
  } else if (uType == 2) {
    float edge = uv.x + (uv.y - 0.5) * 0.2;
    col = mix(a, b, smoothstep(edge - 0.03, edge + 0.03, m * 1.26 - 0.13));
  } else if (uType == 3) {
    // fade through white
    float w = 1.0 - abs(m * 2.0 - 1.0);
    col = mix(m < 0.5 ? a : b, vec3(1.0), w * w);
  } else if (uType == 4) {
    // outgoing zooms in and fades, incoming zooms out from slightly larger
    vec2 c = uv - 0.5;
    vec3 za = texture(uA, c / (1.0 + m * 0.6) + 0.5).rgb;
    vec3 zb = texture(uB, c * (1.3 - 0.3 * m) + 0.5).rgb;
    col = mix(za, zb, smoothstep(0.0, 1.0, m));
  }
  col = mix(col, uFadeColor, clamp(uFade, 0.0, 1.0));
  outColor = vec4(col, 1.0);
}
`;

const VERT = `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export function createCompositeMaterial(): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uA: { value: null },
      uB: { value: null },
      uMix: { value: 1 },
      uType: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uFade: { value: 0 },
      uFadeColor: { value: new THREE.Vector3() },
    },
    depthTest: false,
    depthWrite: false,
  });
}
