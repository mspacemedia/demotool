// Param groups of the 2D nodes: transform, fill / stroke style, and each node's own params.
// Positions and sizes are reference pixels of a 1920×1080 frame (origin at the centre, y up).
import { param, type ParamSpec } from '../paramSpec';
import { DISTRIBUTIONS } from './distribute';
import { BEAT_EVERY, EASES, EFFECT_MODES, NOISE_BY, STAGGER_ORDERS, WAVES } from './effectors';
import { BLENDS_2D, CAPS, JOINS } from './types';

const deg = { unit: '°' };
const px = { unit: 'px' };

export const GRADIENTS = ['None (solid)', 'Linear', 'Radial'];
export const SHAPE_PICKS = ['Cycle (1, 2, 3, 1, 2…)', 'Random', 'In blocks (1, 1, 2, 2…)'];

/** Placement of a 2D shape or group: move, turn and scale around the pivot. */
export const transform2d = (pos: number[] = [0, 0]): ParamSpec[] => [
  param('position', 'vec2', pos, { header: 'Transform', min: -1000, max: 1000, ...px }),
  param('rotation', 'float', 0, { min: -360, max: 360, ...deg }),
  param('scale', 'vec2', [1, 1], { min: -4, max: 4 }),
  param('size', 'float', 1, { min: 0, max: 4, tooltip: 'Uniform scale multiplier' }),
  param('pivot', 'vec2', [0, 0], { min: -500, max: 500, ...px, tooltip: 'The point it turns and scales around, in its own space (0, 0 = its centre)' }),
  param('visible', 'float', 1, { toggle: true }),
];

/** Fill, stroke and layer look of a 2D shape. */
export const style2d = (fill = true, stroke = false): ParamSpec[] => [
  param('fill', 'float', fill ? 1 : 0, { toggle: true, header: 'Fill' }),
  param('fillColor', 'vec3', [0.95, 0.36, 0.3], { color: true, label: 'colour' }),
  param('fillOpacity', 'float', 1, { min: 0, max: 1, label: 'opacity' }),
  param('gradient', 'int', 0, { options: GRADIENTS, tooltip: 'Blend from the fill colour to a second colour across the shape' }),
  param('gradientColor', 'vec3', [1, 0.8, 0.3], { color: true, label: 'colour 2' }),
  param('gradientOpacity', 'float', 1, { min: 0, max: 1, label: 'opacity 2' }),
  param('gradientAngle', 'float', 90, { min: -360, max: 360, ...deg, label: 'angle', tooltip: 'Linear: direction from colour 1 to colour 2 (90 = bottom to top)' }),
  param('gradientCenter', 'vec2', [0, 0], { min: -1, max: 1, label: 'centre', tooltip: 'Radial: centre of the gradient, as a part of the shape size (0, 0 = its middle)' }),
  param('gradientScale', 'float', 1, { min: 0.05, max: 4, label: 'spread', tooltip: 'Stretch (above 1) or squeeze the gradient' }),
  param('stroke', 'float', stroke ? 1 : 0, { toggle: true, header: 'Stroke' }),
  param('strokeColor', 'vec3', [1, 1, 1], { color: true, label: 'colour' }),
  param('strokeOpacity', 'float', 1, { min: 0, max: 1, label: 'opacity' }),
  param('strokeWidth', 'float', 6, { min: 0, max: 100, ...px, label: 'width' }),
  param('join', 'int', 0, { options: JOINS, tooltip: 'How corners are drawn' }),
  param('cap', 'int', 0, { options: CAPS, tooltip: 'How the ends of open lines are drawn' }),
  param('dash', 'float', 0, { min: 0, max: 200, ...px, tooltip: 'Dash length (0 = a solid line)' }),
  param('gap', 'float', 12, { min: 0, max: 200, ...px }),
  param('dashOffset', 'float', 0, { min: -1000, max: 1000, ...px, label: 'dash offset', tooltip: 'Slide the dashes along the line (animate it for marching ants)' }),
  param('opacity', 'float', 1, { min: 0, max: 1, header: 'Layer' }),
  param('brightness', 'float', 1, { min: 0, max: 10, tooltip: 'Multiplies the colours. Above 1 glows with a Bloom effect' }),
  param('blend', 'int', 0, { options: BLENDS_2D, tooltip: 'How it mixes with the shapes drawn before it' }),
];

/** Copies of the shapes wired into a Duplicator. */
export const duplicatorParams = (): ParamSpec[] => [
  param('distribution', 'int', 1, { options: DISTRIBUTIONS, header: 'Distribution', tooltip: 'Along path / Inside shape / Shape corners use the shape wired into "path"' }),
  param('count', 'int', 12, { min: 1, max: 500, step: 1, tooltip: 'Number of copies (Grid uses grid counts, Shape corners one per corner)' }),
  param('grid', 'vec2', [5, 5], { min: 1, max: 50, step: 1, label: 'grid counts' }),
  param('spacing', 'vec2', [120, 120], { min: -500, max: 500, ...px, tooltip: 'Linear / Grid: distance between copies' }),
  param('center', 'float', 1, { toggle: true, tooltip: 'Linear / Grid: centre the copies on the position' }),
  param('radius', 'float', 300, { min: 0, max: 1000, ...px, tooltip: 'Radial' }),
  param('arc', 'float', 360, { min: -3600, max: 3600, ...deg, tooltip: 'Radial: angle covered by the copies' }),
  param('startAngle', 'float', 90, { min: -360, max: 360, ...deg, label: 'start angle', tooltip: 'Radial: where the first copy sits (90 = top)' }),
  param('align', 'float', 1, { toggle: true, tooltip: 'Radial / Along path / Shape corners: turn each copy with the circle or the path' }),
  param('pathStart', 'float', 0, { min: 0, max: 1, label: 'path start', tooltip: 'Along path: where the first copy sits' }),
  param('pathEnd', 'float', 1, { min: 0, max: 1, label: 'path end', tooltip: 'Along path: where the last copy sits' }),
  param('pathOffset', 'float', 0, { min: -4, max: 4, label: 'path offset', tooltip: 'Along path: slide every copy along the path (animate it to make them travel)' }),
  param('area', 'vec2', [1400, 800], { min: 0, max: 4000, ...px, tooltip: 'Random: size of the box' }),
  param('minDistance', 'float', 0, { min: 0, max: 400, ...px, label: 'min distance', tooltip: 'Random / Inside shape: keep copies at least this far apart (fewer copies fit)' }),
  param('shapePick', 'int', 0, { options: SHAPE_PICKS, label: 'shape order', tooltip: 'With several shapes wired in: which one each copy uses' }),
  param('stepRotation', 'float', 0, { min: -180, max: 180, ...deg, header: 'Per copy', label: 'step rotation', tooltip: 'Copy n turns n times this' }),
  param('stepScale', 'float', 1, { min: 0.5, max: 1.5, label: 'step scale', tooltip: 'Each copy is this much bigger than the one before' }),
  param('stepOpacity', 'float', 0, { min: -1, max: 1, label: 'fade along', tooltip: 'Opacity change from the first copy to the last (-1 = the last one is invisible)' }),
  param('jitterPos', 'vec2', [0, 0], { min: 0, max: 500, ...px, header: 'Random', label: 'position' }),
  param('jitterRot', 'float', 0, { min: 0, max: 180, ...deg, label: 'rotation' }),
  param('jitterScale', 'float', 0, { min: 0, max: 1, label: 'scale', tooltip: '0 = all the same size, 1 = sizes from 0 to 2×' }),
  param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  param('reveal', 'float', 1, { min: 0, max: 1, header: 'Animation', tooltip: 'Fraction of copies shown; they grow in one after another' }),
  param('revealReverse', 'float', 0, { toggle: true, label: 'reverse order', tooltip: 'Reveal from the last copy to the first' }),
  param('timeOffset', 'float', 0, { min: -2, max: 2, unit: 's', label: 'time offset', tooltip: "Copy n shows the wired shapes' own animation n times this much later (negative: earlier). Effectors with a time shift add to it" }),
];

/** What an effector does with its value, how strongly, and where. Defaults differ per effector. */
export interface EffectorDefaults {
  move?: number[];
  turn?: number;
  scaleBy?: number[];
  fade?: number;
  tintAmount?: number;
  timeShift?: number;
}

export const effectorParams = (d: EffectorDefaults = {}): ParamSpec[] => [
  param('strength', 'float', 1, { min: -2, max: 2, header: 'Effect', tooltip: 'Scales everything below. Key it to fade the effect in and out' }),
  param('mode', 'int', 0, { options: EFFECT_MODES, tooltip: "Add: the values move / turn / scale the copies from where they are. Set: the copies take the values instead (blended by the strength)" }),
  param('move', 'vec2', d.move ?? [0, 0], { min: -1000, max: 1000, ...px, tooltip: 'Move each copy by this times its value' }),
  param('turn', 'float', d.turn ?? 0, { min: -720, max: 720, ...deg }),
  param('scaleBy', 'vec2', d.scaleBy ?? [0, 0], { min: -2, max: 4, label: 'scale', tooltip: 'Add: 1 = twice the size at value 1, -1 = shrink to nothing' }),
  param('fade', 'float', d.fade ?? 0, { min: -1, max: 1, label: 'opacity', tooltip: 'Add to the opacity: -1 = invisible at value 1' }),
  param('tint', 'vec3', [1, 0.3, 0.2], { color: true }),
  param('tintAmount', 'float', d.tintAmount ?? 0, { min: 0, max: 1, label: 'tint amount', tooltip: 'Paint the copies with the tint colour, by how big their value is' }),
  param('timeShift', 'float', d.timeShift ?? 0, { min: -5, max: 5, unit: 's', label: 'time shift', tooltip: "Duplicator: show the copied shapes' own animation this much later at value 1" }),
  param('ramp', 'vec2', [1, 1], { min: -1, max: 2, header: 'Falloff', label: 'first → last', tooltip: 'Weight of the first copy and of the last; copies between blend. (1, 1) = all the same, (0, 1) = grows along the copies' }),
  param('fieldScale', 'float', 100, { min: 1, max: 2000, ...px, label: 'field unit', tooltip: "A Field wired into 'falloff' limits the effect to its shape. Its sizes and positions are in units of this many pixels" }),
];

/** Each effector's own params, by node type. */
export const EFFECTOR_OWN: Record<string, ParamSpec[]> = {
  effNoise: [
    param('noiseSize', 'float', 300, { min: 5, max: 3000, ...px, header: 'Noise', label: 'size', tooltip: 'Size of the noise patches: copies closer than this move alike' }),
    param('noiseSpeed', 'float', 0.5, { min: -10, max: 10, label: 'speed' }),
    param('noiseBy', 'int', 0, { options: NOISE_BY, label: 'by', tooltip: 'Position: neighbours on screen move alike. Copy number: neighbours in order move alike' }),
    param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  ],
  effOscillator: [
    param('wave', 'int', 0, { options: WAVES, header: 'Oscillator' }),
    param('frequency', 'float', 0.5, { min: 0, max: 20, unit: 'Hz', tooltip: 'Waves per second' }),
    param('phaseStep', 'float', 0.08, { min: -1, max: 1, label: 'per copy', tooltip: 'How far behind each copy is (in waves): 0 = all together, small = a wave travels along the copies' }),
    param('phase', 'float', 0, { min: -1, max: 1 }),
    param('circular', 'float', 0, { toggle: true, tooltip: 'Move y a quarter wave behind x: copies go round in circles' }),
  ],
  effRandom: [
    param('seed', 'int', 1, { min: 0, max: 999, step: 1, header: 'Random' }),
    param('changeRate', 'float', 0, { min: 0, max: 20, unit: '/s', label: 'changes', tooltip: 'New random values per second, blended smoothly (0 = fixed)' }),
    param('positive', 'float', 0, { toggle: true, label: 'positive only', tooltip: 'Values from 0 to 1 instead of -1 to 1' }),
  ],
  effStagger: [
    param('start', 'float', 0, { min: 0, max: 60, unit: 's', header: 'Stagger', tooltip: 'Scene time when the first copy starts' }),
    param('duration', 'float', 0.6, { min: 0.01, max: 10, unit: 's', tooltip: 'How long each copy takes to arrive' }),
    param('spread', 'float', 1.5, { min: 0, max: 20, unit: 's', tooltip: 'Time between the first copy starting and the last' }),
    param('order', 'int', 0, { options: STAGGER_ORDERS, tooltip: 'Which copies go first. The point orders go by distance on screen from "origin": a ripple out of (or into) a spot' }),
    param('origin', 'vec2', [0, 0], { min: -1500, max: 1500, ...px, tooltip: 'Out from / in towards a point: the point (Render 2D space)' }),
    param('reach', 'float', 600, { min: 10, max: 3000, ...px, tooltip: 'Out from / in towards a point: copies this far away (or farther) go last' }),
    param('ease', 'int', 4, { options: EASES }),
    param('seed', 'int', 1, { min: 0, max: 999, step: 1, tooltip: 'Random order' }),
    param('outro', 'float', 0, { toggle: true, tooltip: 'Leave again the same way, starting at "outro at"' }),
    param('outroStart', 'float', 4, { min: 0, max: 60, unit: 's', label: 'outro at' }),
  ],
  effStep: [
    param('values', 'vec4', [0, 1, 0.5, -1], { min: -2, max: 2, header: 'Steps', tooltip: 'The values the copies take in turn' }),
    param('steps', 'int', 2, { min: 1, max: 4, step: 1, tooltip: 'How many of the values are used' }),
    param('every', 'int', 1, { min: 1, max: 100, step: 1, tooltip: 'Copies per step (2 = two copies get each value)' }),
    param('stepShift', 'int', 0, { min: -16, max: 16, step: 1, label: 'shift', tooltip: 'Animate it to make the pattern walk along the copies' }),
  ],
  effLookAt: [
    param('target', 'vec2', [0, 0], { min: -1500, max: 1500, ...px, header: 'Look at', tooltip: 'Point every copy turns towards (Render 2D space)' }),
    param('aimOffset', 'float', -90, { min: -360, max: 360, ...deg, label: 'offset', tooltip: "Extra turn: -90 points a shape's top at the target" }),
  ],
  effSpring: [
    param('stiffness', 'float', 12, { min: 0.5, max: 60, header: 'Spring', tooltip: 'Higher = follows faster' }),
    param('damping', 'float', 0.35, { min: 0.05, max: 2, tooltip: 'Below 1 overshoots and wobbles; 1 and above settles without overshoot' }),
  ],
  effSpectrum: [
    param('lowHz', 'float', 40, { min: 20, max: 2000, log: true, unit: 'Hz', header: 'Spectrum', label: 'from', tooltip: 'Frequency of the first copy' }),
    param('highHz', 'float', 8000, { min: 200, max: 20000, log: true, unit: 'Hz', label: 'to', tooltip: 'Frequency of the last copy' }),
    param('gain', 'float', 1.5, { min: 0, max: 10 }),
  ],
  effBeat: [
    param('beatEvery', 'int', 0, { options: BEAT_EVERY, header: 'Beat', label: 'every' }),
    param('decay', 'float', 3, { min: 0.1, max: 20, tooltip: 'Higher = a shorter kick' }),
    param('ripple', 'float', 0.5, { min: -4, max: 4, tooltip: 'Delay from the first copy to the last, as a part of a beat: the pulse runs along the copies' }),
  ],
  effSignal: [
    param('copyDelay', 'float', 0, { min: 0, max: 1, unit: 's', header: 'Signal', label: 'delay per copy', tooltip: "Each copy follows the signal this much later than the one before (an echo along the copies)" }),
  ],
};

/** Default amounts per effector, so a fresh one does something visible. */
export const EFFECTOR_DEFAULTS: Record<string, EffectorDefaults> = {
  effNoise: { move: [60, 60] },
  effOscillator: { move: [0, 80] },
  effRandom: { turn: 180 },
  effStagger: { move: [0, -120], scaleBy: [-1, -1], fade: -1 },
  effStep: { scaleBy: [0.5, 0.5] },
  effLookAt: {},
  effSpring: {},
  effSpectrum: { scaleBy: [0, 3] },
  effBeat: { scaleBy: [0.6, 0.6] },
  effSignal: { scaleBy: [1, 1] },
};

export const ANTIALIAS = ['Off', '4×', '8×'];

/** The Render 2D's look and 2D camera. */
export const render2dParams = (): ParamSpec[] => [
  param('background', 'vec3', [0.05, 0.05, 0.07], { color: true, header: 'Look', tooltip: 'Used when no background image is connected' }),
  param('transparent', 'float', 0, { toggle: true, tooltip: 'No background colour: only the shapes, with see-through around them (to layer it with Merge)' }),
  param('antialias', 'int', 1, { options: ANTIALIAS, tooltip: 'Smooth edges (multisampling)' }),
  param('camPosition', 'vec2', [0, 0], { min: -2000, max: 2000, ...px, header: 'Camera', label: 'pan', tooltip: 'The point in the middle of the picture' }),
  param('camZoom', 'float', 1, { min: 0.05, max: 20, log: true, label: 'zoom' }),
  param('camRotation', 'float', 0, { min: -360, max: 360, ...deg, label: 'roll' }),
];
