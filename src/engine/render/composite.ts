import * as THREE from 'three';
import type { Clip, ClipBlendMode, TransitionType } from '../project';

// fadeblack renders as a crossfade whose other side is black (the engine passes black as A)
export const TRANSITION_CODES: Record<TransitionType, number> = { cut: 0, crossfade: 1, fadeblack: 1, wipe: 2, flash: 3, zoom: 4 };

const FRAG = `
precision highp float;
uniform sampler2D uA; // outgoing (below)
uniform sampler2D uB; // incoming (top clip)
uniform sampler2D uBelow; // accumulated lower clips, including during fade to/from black
uniform int uBlend;
uniform float uMix;
uniform int uType;
uniform float uFade;      // master fade amount
uniform vec3 uFadeColor;
uniform vec2 uResolution;
out vec4 outColor;

vec3 incomingAt(vec2 uv) {
  vec4 clip = texture(uB, uv);
  if (uBlend == 0) return clip.rgb;
  vec3 below = texture(uBelow, uv).rgb;
  if (uBlend == 1) return mix(below, clip.rgb, clamp(clip.a, 0.0, 1.0));
  if (uBlend == 2) return below + clip.rgb;
  if (uBlend == 3) return 1.0 - (1.0 - clamp(below, 0.0, 1.0)) * (1.0 - clamp(clip.rgb, 0.0, 1.0));
  return below * clip.rgb;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float m = clamp(uMix, 0.0, 1.0);
  vec3 a = texture(uA, uv).rgb;
  vec3 b = incomingAt(uv);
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
    vec3 zb = incomingAt(c * (1.3 - 0.3 * m) + 0.5);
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
      uBelow: { value: null },
      uBlend: { value: 0 },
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

export const CLIP_BLEND_CODES: Record<ClipBlendMode, number> = { normal: 0, alpha: 1, add: 2, screen: 3, multiply: 4 };

/** Use the transition closest to its clip edge if both lengths overlap. */
export function clipTransition(clip: Clip, t: number): { type: TransitionType; mix: number } {
  const end = clip.start + clip.duration;
  const tin = clip.transition, tout = clip.transitionOut;
  const mIn = tin && tin.type !== 'cut' && tin.duration > 0 && t < clip.start + tin.duration ? (t - clip.start) / tin.duration : 1;
  const mOut = tout && tout.type !== 'cut' && tout.duration > 0 && t > end - tout.duration ? (end - t) / tout.duration : 1;
  const mix = Math.max(0, Math.min(mIn, mOut));
  return { type: mix >= 1 ? 'cut' : (mIn <= mOut ? tin : tout)?.type ?? 'cut', mix };
}
