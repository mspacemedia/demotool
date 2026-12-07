// Param groups of the 2D nodes: transform, fill / stroke style, and each node's own params.
// Positions and sizes are reference pixels of a 1920×1080 frame (origin at the centre, y up).
import { param, type ParamSpec } from '../paramSpec';
import { DISTRIBUTIONS } from './distribute';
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
];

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
