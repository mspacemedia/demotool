// Vertex deform code for meshes, text and models. `vec3 deform(vec3 p, vec3 n)` runs on every vertex
// (object space, before skinning). [expose] uniforms become animatable params like any shader.
import { assemble, uniformDecls, type BuiltShader } from './shaders/glsl';

export const DEFORM_UNIFORMS: Record<string, string> = {
  uTime: 'float',
  uLocalTime: 'float',
  uBeat: 'float',
  uFFT: 'vec4',
  uHit: 'float',
};

export const DEFAULT_DEFORM = `// Vertex deform: p = object-space position, n = normal. Return the new position.
// Available: uTime, uLocalTime, uBeat, uFFT (bass, low-mid, high-mid, treble), uHit (1 on a detected kick, decays).
#include "common"
#include "noise"

[expose, header("Deform"), range(-720, 720), default(0), tooltip("Degrees of twist per unit of height")]
uniform float twist;
[expose, range(0, 1), default(0)]
uniform float noiseAmount;
[expose, range(0.1, 10), default(2)]
uniform float noiseScale;
[expose, range(0, 5), default(1)]
uniform float noiseSpeed;
[expose, range(0, 1), default(0), tooltip("Swell along the normals with the bass")]
uniform float bassPulse;
[expose, range(0, 3), default(0), tooltip("Push vertices out along their normals")]
uniform float inflate;

vec3 deform(vec3 p, vec3 n) {
  float a = radians(twist) * p.y;
  p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
  float d = (vnoise3(p * noiseScale + uTime * noiseSpeed) - 0.5) * 2.0 * noiseAmount;
  d += uFFT.x * bassPulse + inflate;
  return p + n * d;
}
`;

/** Standalone vertex shader used only to test-compile deform code and get clean error lines. */
export function buildDeformTest(userCode: string): BuiltShader {
  return assemble(
    ['#version 300 es', 'precision highp float;', 'precision highp int;', uniformDecls(DEFORM_UNIFORMS), 'in vec3 position;', 'in vec3 normal;'].join('\n'),
    userCode,
    'void main() { gl_Position = vec4(deform(position, normal), 1.0); }',
  );
}

/**
 * Deform space. Text letters and model pieces are separate meshes, so `deform` sees each one's own
 * coordinates ("each part"). For "whole object", positions go to the node's object space first, using
 * three's per-draw modelMatrix and the inverse of the node root's world matrix, then come back.
 */
export const DEFORM_SPACE = `
uniform mat4 dtRootInv;
uniform float dtWhole;
vec3 dtDeform(vec3 p, vec3 n) {
  if (dtWhole < 0.5) return deform(p, n);
  mat4 dtToObj = dtRootInv * modelMatrix;
  mat4 dtToPart = inverse(dtToObj);
  vec3 dtN = normalize(transpose(mat3(dtToPart)) * n);
  return (dtToPart * vec4(deform((dtToObj * vec4(p, 1.0)).xyz, dtN), 1.0)).xyz;
}
`;

/** The snippet injected into three.js materials after <common>. */
export function buildDeformInjection(userCode: string): string {
  return assemble(uniformDecls(DEFORM_UNIFORMS), userCode, DEFORM_SPACE).source;
}
