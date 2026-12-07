// Param groups of the 2D nodes: transform, fill / stroke style, and each node's own params.
// Positions and sizes are reference pixels of a 1920×1080 frame (origin at the centre, y up).
import { param, type ParamSpec } from '../paramSpec';
import { DISTRIBUTIONS } from './distribute';
import { BEAT_EVERY, EASES, EFFECT_MODES, NOISE_BY, STAGGER_ORDERS, WAVES } from './effectors';
import { BLENDS_2D, CAPS, JOINS } from './types';
import { BOOLEAN_OPS, OFFSET_JOINS, TRIM_MODES, WARP_MODES } from './modifiers';
import { CONNECT_MODES } from './chains';
import { ROPE_DRAW, ROPE_JOINTS } from './physicsNodes';
import { JOINTS } from './types';
import { BEAT_KICK_EVERY, BODY_KINDS_2D, COLLIDERS_2D } from '../physics/sim2d';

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
    param('start', 'float', 0, { min: 0, max: 60, unit: 's', sceneTime: true, header: 'Stagger', tooltip: 'Scene time when the first copy starts' }),
    param('duration', 'float', 0.6, { min: 0.01, max: 10, unit: 's', timeFrom: 'start', tooltip: 'How long each copy takes to arrive' }),
    param('spread', 'float', 1.5, { min: 0, max: 20, unit: 's', tooltip: 'Time between the first copy starting and the last' }),
    param('order', 'int', 0, { options: STAGGER_ORDERS, tooltip: 'Which copies go first. The point orders go by distance on screen from "origin": a ripple out of (or into) a spot' }),
    param('origin', 'vec2', [0, 0], { min: -1500, max: 1500, ...px, tooltip: 'Out from / in towards a point: the point (Render 2D space)' }),
    param('reach', 'float', 600, { min: 10, max: 3000, ...px, tooltip: 'Out from / in towards a point: copies this far away (or farther) go last' }),
    param('ease', 'int', 4, { options: EASES }),
    param('seed', 'int', 1, { min: 0, max: 999, step: 1, tooltip: 'Random order' }),
    param('outro', 'float', 0, { toggle: true, tooltip: 'Leave again the same way, starting at "outro at"' }),
    param('outroStart', 'float', 4, { min: 0, max: 60, unit: 's', sceneTime: true, label: 'outro at' }),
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

/** Each shape modifier's own params (all have an on/off switch to compare with and without). */
const enabled = () => param('enabled', 'float', 1, { toggle: true, label: 'on', tooltip: 'Off passes the shapes through unchanged' });
export const MODIFIER_PARAMS: Record<string, ParamSpec[]> = {
  trimPath: [
    enabled(),
    param('trimStart', 'float', 0, { min: 0, max: 1, header: 'Trim', label: 'start' }),
    param('trimEnd', 'float', 1, { min: 0, max: 1, label: 'end', tooltip: 'Animate from 0 to 1 to draw the outline on' }),
    param('trimOffset', 'float', 0, { min: -4, max: 4, label: 'offset', tooltip: 'Slide the visible part round (closed outlines wrap): animate it for a running line' }),
    param('trimMode', 'int', 0, { options: TRIM_MODES, label: 'paths', tooltip: 'All paths as one: letters are drawn on one after another' }),
  ],
  roundCorners: [enabled(), param('radius', 'float', 20, { min: 0, max: 500, ...px, header: 'Round corners' })],
  offsetPath: [
    enabled(),
    param('amount', 'float', 10, { min: -200, max: 200, ...px, header: 'Offset', tooltip: 'Grow the outline (negative: shrink it)' }),
    param('join', 'int', 1, { options: OFFSET_JOINS, tooltip: 'Shape of the grown corners' }),
  ],
  outlineStroke: [enabled()],
  boolean2d: [enabled(), param('op', 'int', 0, { options: BOOLEAN_OPS, header: 'Boolean', label: 'operation', tooltip: "Combines everything in 'shapes' (A) with everything in 'b' (B). The result has A's first shape's look" })],
  resample2d: [enabled(), param('spacing', 'float', 10, { min: 1, max: 200, ...px, header: 'Resample', tooltip: 'Distance between the new points (big = a low-poly look)' })],
  warp2d: [
    enabled(),
    param('warpMode', 'int', 0, { options: WARP_MODES, header: 'Warp', label: 'mode' }),
    param('amount', 'float', 20, { min: -500, max: 500, tooltip: 'Wave / Noise: how far points move (px). Twist: degrees at the radius. Bulge: % at the centre' }),
    param('wavelength', 'float', 150, { min: 2, max: 2000, ...px, tooltip: 'Wave: length of a wave. Noise: size of the patches' }),
    param('speed', 'float', 1, { min: -10, max: 10, tooltip: 'Waves (or noise changes) per second' }),
    param('phase', 'float', 0, { min: -4, max: 4 }),
    param('direction', 'float', 0, { min: -360, max: 360, ...deg, tooltip: 'Wave: the direction it travels' }),
    param('warpRadius', 'float', 300, { min: 1, max: 2000, ...px, label: 'radius', tooltip: 'Twist / Bulge: how far from the centre it reaches' }),
    param('detail', 'float', 8, { min: 2, max: 100, ...px, tooltip: 'Straight edges are split into pieces this long so they can bend' }),
    param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  ],
};

/** Follow: copies trail behind a leader shape through time. */
export const followParams = (): ParamSpec[] => [
  param('count', 'int', 20, { min: 1, max: 500, step: 1, header: 'Follow', tooltip: 'Number of links' }),
  param('delay', 'float', 0.05, { min: 0, max: 1, unit: 's', tooltip: "Each link is where the leader was this much earlier than the link before" }),
  param('smoothing', 'float', 0, { min: 0, max: 2, unit: 's', tooltip: 'Average the path over this long: rounder, lazier motion' }),
  param('alignMotion', 'float', 1, { toggle: true, label: 'align to motion', tooltip: 'Turn each link along its direction of travel' }),
  param('followTurn', 'float', 0, { toggle: true, label: 'turn with leader', tooltip: "Add the leader's own rotation" }),
  param('taper', 'float', 0.3, { min: 0, max: 2, tooltip: 'Size of the last link (1 = all the same)' }),
  param('fadeTail', 'float', 0.5, { min: 0, max: 1, label: 'tail opacity', tooltip: 'Opacity of the last link' }),
];

/** Connect: lines through the wired shapes. */
export const connectParams = (): ParamSpec[] => [
  param('connectMode', 'int', 0, { options: CONNECT_MODES, header: 'Connect', label: 'mode', tooltip: "Line: one line through the shapes in order. Plexus: lines between neighbours closer than the max distance. Lines to a point: a ray from every shape to the target" }),
  param('closed', 'float', 0, { toggle: true, tooltip: 'Line: join the last shape back to the first' }),
  param('smooth', 'float', 0, { toggle: true, tooltip: 'Line: a smooth curve instead of straight segments' }),
  param('tension', 'float', 0.5, { min: 0, max: 1, tooltip: 'Smooth line: how tightly it bends at the shapes' }),
  param('maxDistance', 'float', 160, { min: 1, max: 2000, ...px, label: 'max distance', tooltip: 'Plexus: only neighbours this close are joined. Lines to a point: farther shapes get no ray (with fade by distance)' }),
  param('maxLinks', 'int', 4, { min: 1, max: 20, step: 1, label: 'max links', tooltip: 'Plexus: lines per shape at most (the nearest win)' }),
  param('fadeDistance', 'float', 1, { toggle: true, label: 'fade by distance', tooltip: 'Plexus / rays: longer lines are fainter' }),
  param('target', 'vec2', [0, 0], { min: -1500, max: 1500, ...px, tooltip: 'Lines to a point: where the rays meet' }),
];

/** Physics 2D: the world, and the bodies made from the shapes wired into it. */
export const physics2dParams = (): ParamSpec[] => [
  param('enabled', 'float', 1, { toggle: true, label: 'on', tooltip: 'Off passes the shapes through where they are' }),
  param('simStart', 'float', 0, { min: 0, max: 600, unit: 's', sceneTime: true, header: 'Simulation', label: 'start at', tooltip: 'Scene time the simulation starts from (the shapes stay where they are before it)' }),
  param('simSpeed', 'float', 1, { min: 0, max: 4, label: 'speed', tooltip: 'Slow motion below 1' }),
  param('gravity', 'vec2', [0, -980], { min: -5000, max: 5000, unit: 'px/s²' }),
  param('iterations', 'int', 4, { min: 1, max: 32, step: 1, tooltip: 'Solver iterations: more makes stacks and long chains stiffer (slower)' }),
  param('bodyKind', 'int', 0, { options: BODY_KINDS_2D, header: 'Bodies', label: 'shapes are', tooltip: "What the shapes wired into 'shapes' become (ropes and pinned shapes are always dynamic)" }),
  param('collider', 'int', 0, { options: COLLIDERS_2D, tooltip: 'Auto: circles and upright rectangles exactly, other shapes as their convex hull (static ones follow the outline)' }),
  param('density', 'float', 1, { min: 0.01, max: 100, tooltip: 'Mass per area: heavier shapes push lighter ones around' }),
  param('bounce', 'float', 0.3, { min: 0, max: 1.5 }),
  param('friction', 'float', 0.5, { min: 0, max: 2 }),
  param('damping', 'float', 0.05, { min: 0, max: 10, tooltip: 'Air drag: slows moving and spinning bodies' }),
  param('velocity', 'vec2', [0, 0], { min: -5000, max: 5000, unit: 'px/s', label: 'start velocity' }),
  param('jitterVelocity', 'vec2', [0, 0], { min: 0, max: 5000, unit: 'px/s', label: 'random velocity', tooltip: 'Each body gets up to this much more or less' }),
  param('spin', 'float', 0, { min: -3600, max: 3600, unit: '°/s', label: 'start spin' }),
  param('jitterSpin', 'float', 0, { min: 0, max: 3600, unit: '°/s', label: 'random spin' }),
  param('lockRotation', 'float', 0, { toggle: true, label: 'no rotation' }),
  param('liveOutlines', 'float', 0, { toggle: true, label: 'live outlines', tooltip: "Colliders follow the shapes' animated outline and size (warps, trims, scaling), 30 times a second. Off: each keeps the outline it had at the start (faster)" }),
  param('floor', 'float', 1, { toggle: true, header: 'Walls' }),
  param('sides', 'float', 1, { toggle: true }),
  param('ceiling', 'float', 0, { toggle: true }),
  param('bounds', 'vec2', [1920, 1080], { min: 10, max: 20000, ...px, tooltip: 'Size of the box the walls make, centred on the origin (1920 × 1080 = the frame)' }),
  param('wallBounce', 'float', 0.2, { min: 0, max: 1.5, label: 'bounce', tooltip: 'Walls and colliders' }),
  param('wallFriction', 'float', 0.6, { min: 0, max: 2, label: 'friction', tooltip: 'Walls and colliders' }),
  param('fieldScale', 'float', 100, { min: 1, max: 2000, ...px, header: 'Forces', label: 'field unit', tooltip: 'Pixels per field unit: fields wired in push and pull the bodies' }),
  param('beatKick', 'vec2', [0, 0], { min: -5000, max: 5000, unit: 'px/s', label: 'beat kick', tooltip: 'Velocity every body gets on each beat (0 = off)' }),
  param('beatEvery', 'int', 0, { options: BEAT_KICK_EVERY, label: 'kick every' }),
  param('kickRandom', 'float', 0.5, { min: 0, max: 1, label: 'kick random', tooltip: 'How much each body’s kick varies' }),
];

/** Body 2D: the shapes passing through get their own physics settings (the Physics 2D body params, same names). */
export const body2dParams = (): ParamSpec[] => {
  const own = new Set(['bodyKind', 'collider', 'density', 'bounce', 'friction', 'damping', 'velocity', 'jitterVelocity', 'spin', 'jitterSpin', 'lockRotation']);
  const specs = physics2dParams()
    .filter((s) => own.has(s.name))
    .map((s) => ({ ...s, header: s.name === 'bodyKind' ? 'Body' : undefined }));
  specs[0].tooltip = 'What these shapes become in the Physics 2D node they are wired into';
  return [
    ...specs,
    param('kickScale', 'float', 1, { min: 0, max: 4, label: 'beat kick ×', tooltip: "Multiplies the Physics 2D node's beat kick for these shapes (0 = not kicked)" }),
  ];
};

/** Rope 2D: a chain of linked bodies. */
export const ropeParams = (): ParamSpec[] => [
  param('count', 'int', 20, { min: 1, max: 300, step: 1, header: 'Rope', label: 'links' }),
  param('from', 'vec2', [-400, 300], { min: -3000, max: 3000, ...px, tooltip: 'Where the first link starts (pinned there with pin start)' }),
  param('to', 'vec2', [400, 300], { min: -3000, max: 3000, ...px, tooltip: 'Where the last link ends (pinned there with pin end)' }),
  param('slack', 'float', 1.2, { min: 0.2, max: 4, tooltip: 'Rope length as a multiple of the distance from start to end: above 1 it sags' }),
  param('pinStart', 'float', 1, { toggle: true, label: 'pin start' }),
  param('pinEnd', 'float', 1, { toggle: true, label: 'pin end' }),
  param('jointKind', 'int', 0, { options: ROPE_JOINTS, label: 'joints' }),
  param('stiffness', 'float', 200, { min: 0, max: 5000, tooltip: 'Springs: how hard they pull back' }),
  param('damping', 'float', 5, { min: 0, max: 200, tooltip: 'Springs: how quickly the stretching settles' }),
  param('linksCollide', 'float', 0, { toggle: true, label: 'links collide', tooltip: 'Links of ropes bump into each other (off: they pass through, smoother)' }),
  param('drawAs', 'int', 0, { options: ROPE_DRAW, label: 'draw as' }),
  param('linkWidth', 'float', 14, { min: 1, max: 200, ...px, label: 'link width', tooltip: 'Thickness of the default links (when no shape is wired in)' }),
  param('lineWidth', 'float', 6, { min: 0.5, max: 200, ...px, label: 'line width' }),
  param('visible', 'float', 1, { toggle: true }),
];

/** Pin 2D: joins shapes to the world or to another shape. */
export const pinParams = (): ParamSpec[] => [
  param('jointKind', 'int', 0, { options: JOINTS, header: 'Pin', label: 'joint', tooltip: 'Pin: it swings round the point. Spring: pulled back towards it. Rope: can’t get farther than the length' }),
  param('which', 'int', 0, { options: ['First shape', 'Every shape'], label: 'pins' }),
  param('anchor', 'vec2', [0, 50], { min: -2000, max: 2000, ...px, tooltip: 'The point on the shape (its own space: 0, 50 is 50 px above its centre)' }),
  param('inPlace', 'float', 1, { toggle: true, label: 'pin in place', tooltip: "Fixed where the anchor is when the simulation starts (else at 'target')" }),
  param('target', 'vec2', [0, 300], { min: -3000, max: 3000, ...px, tooltip: "The world point it is joined to (with pin in place off and nothing wired into 'to')" }),
  param('toAnchor', 'vec2', [0, 0], { min: -2000, max: 2000, ...px, label: 'to anchor', tooltip: "The point on the shape wired into 'to' (its own space)" }),
  param('keepDistance', 'float', 1, { toggle: true, label: 'start length', tooltip: 'Spring / rope length = the distance when the simulation starts' }),
  param('length', 'float', 100, { min: 0, max: 3000, ...px }),
  param('stiffness', 'float', 50, { min: 0, max: 5000, tooltip: 'Spring: how hard it pulls' }),
  param('damping', 'float', 2, { min: 0, max: 200, tooltip: 'Spring: how quickly it settles' }),
];

/** Params that only change how shapes look (editing them never restarts a 2D simulation). */
export const LOOK_PARAMS_2D = new Set(style2d(true, true).map((s) => s.name).filter((n) => n !== 'strokeWidth' && n !== 'visible'));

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
