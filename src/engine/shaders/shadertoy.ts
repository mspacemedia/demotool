import { param, type ParamSpec } from '../paramSpec';
import type { Curve } from '../project';
import { evalCurve } from '../curves';

// Built-in params a Shader node gets when its code uses Shadertoy's time or mouse inputs,
// so pasted shaders can be slowed, sped up, shifted and steered from the timeline.

export const MOUSE_MODES = ['Live (viewport mouse)', 'Animated (params below)', 'Off (0,0)'];

/** Code reads iTime or something derived from it. */
export const usesShadertoyTime = (code: string) => /\b(iTime|iTimeDelta|iFrame|iChannelTime|iGlobalTime)\b/.test(stripComments(code));
export const usesShadertoyMouse = (code: string) => /\biMouse\b/.test(stripComments(code));

export function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '');
}

const TIME_PARAMS: ParamSpec[] = [
  param('timeSpeed', 'float', 1, { min: -2, max: 4, header: 'Shadertoy time', label: 'time speed', tooltip: 'How fast iTime runs. Keyframing it changes the speed smoothly (no jumps): iTime is the running total' }),
  param('timeOffset', 'float', 0, { min: -60, max: 60, label: 'time offset', unit: 's', tooltip: 'Added to iTime: start the shader further along' }),
];

const MOUSE_PARAMS: ParamSpec[] = [
  param('mouseMode', 'int', 0, { options: MOUSE_MODES, header: 'Shadertoy mouse', label: 'iMouse', tooltip: 'Live = drag in the viewport (always 0 in exports). Animated = keyframeable position, works in exports' }),
  param('mouse', 'vec2', [0.5, 0.5], { min: 0, max: 1, label: 'position', tooltip: 'Animated mode: 0..1 across the screen (0,0 = bottom left)' }),
  param('mouseDown', 'float', 1, { toggle: true, label: 'button down', tooltip: 'Animated mode: many shaders only follow the mouse while the button is held' }),
];

/** The built-in params for this code (user uniforms with the same name win). */
export function shadertoyParamSpecs(code: string, taken: Set<string>): ParamSpec[] {
  const out: ParamSpec[] = [];
  if (usesShadertoyTime(code)) out.push(...TIME_PARAMS);
  if (usesShadertoyMouse(code)) out.push(...MOUSE_PARAMS);
  return out.filter((p) => !taken.has(p.name));
}

/** iMouse for the animated mode, in Shadertoy's convention (zw > 0 while the button is down). */
export function animatedMouse(pos: number[], down: boolean, w: number, h: number): [number, number, number, number] {
  const x = (pos[0] ?? 0.5) * w;
  const y = (pos[1] ?? 0.5) * h;
  return [x, y, down ? x : -x, down ? y : -y];
}

const STEP = 1 / 120;
const tables = new WeakMap<Curve, number[]>();

/**
 * ∫ curve(τ) dτ from 0 to t (trapezoid at 1/120 s, cached per curve object and extended as needed).
 * Curves are immutable (immer), so a changed curve is a new object with a fresh table.
 */
export function curveIntegral(curve: Curve, t: number): number {
  if (t <= 0) return t * evalCurve(curve, 0); // before the clip: hold the first speed
  let tab = tables.get(curve);
  if (!tab) tables.set(curve, (tab = [0]));
  const n = Math.floor(t / STEP);
  for (let i = tab.length; i <= n + 1; i++) {
    const a = evalCurve(curve, (i - 1) * STEP);
    const b = evalCurve(curve, i * STEP);
    tab.push(tab[i - 1] + ((a + b) / 2) * STEP);
  }
  const f = (t - n * STEP) / STEP;
  return tab[n] + (tab[n + 1] - tab[n]) * f;
}

/**
 * iTime under a (possibly keyframed) speed: offset + ∫ speed. A constant speed gives local*speed;
 * keyframed speed is integrated so changing speed never makes the picture jump.
 * keyT is the time keyframes use (equal to local outside VJ mode); any difference runs at the current speed.
 * baseSpeed is the un-modulated speed (music modulators are accumulated per frame by the engine).
 */
export function warpedTime(local: number, keyT: number, speedCurve: Curve | undefined, baseSpeed: number, offset: number): number {
  if (!speedCurve || !speedCurve.keys.length) return local * baseSpeed + offset;
  return curveIntegral(speedCurve, keyT) + (local - keyT) * baseSpeed + offset;
}
