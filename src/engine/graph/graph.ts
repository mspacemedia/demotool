import { param, type ParamSpec } from '../paramSpec';
import { defaultPathPoint } from '../shape2d/bezier';
import { pointCount } from './points';
import { modelMotions } from '../modelMotion';
import { C64_NAMES, MACHINE_NAMES } from '../render/retroMachines';
import { PIN_MODES } from '../physics/cloth';
import type { Graph, GraphEdge, GraphNode, ParamValues } from '../project';
import { parseUniforms } from '../shaders/glsl';
import { shadertoyParamSpecs } from '../shaders/shadertoy';
import { SIGNAL_LABELS, SIGNAL_PARAMS } from '../signals';
import { FIELD_FALLOFFS, FIELD_SHAPES } from '../fields';
import { body2dParams, connectParams, physics2dParams, pinParams, ropeParams, duplicatorParams, EFFECTOR_DEFAULTS, EFFECTOR_OWN, effectorParams, followParams, MODIFIER_PARAMS, render2dParams, style2d, transform2d } from '../shape2d/params';
import { PATH_ALIGN, PATH_FRONT } from '../render/geometry/nodes';
import { defaultSplinePoint, LATHE_PROFILES, PROFILE_SHAPES, SPLINE_KINDS, SWEEP_LINES, TERRAIN_MODES } from '../render/geometry/spline';

/**
 * Port types:
 *  image  - a texture (shader output, 3D render, effect)
 *  object - a 3D object to place in a Render 3D node (model, mesh, light)
 *  camera - a camera for a Render 3D node
 *  value  - a control signal (1-4 numbers per frame) from a signal node
 *  shape  - 2D shapes (shape2d/) for a Render 2D, Group or Duplicator
 *  effector - per-copy animation for a Duplicator or Group 2D
 */
export type PortType = 'image' | 'object' | 'camera' | 'value' | 'field' | 'spline' | 'shape' | 'effector';

export interface PortDef {
  type: PortType;
  /** accepts several incoming edges */
  multi?: boolean;
}

export type NodeCategory = 'image' | 'effect' | '3d' | '2d' | 'output' | 'audio' | 'signal';

export interface NodeTypeDef {
  type: string;
  label: string;
  category: NodeCategory;
  inputs: Record<string, PortDef>;
  outputs: Record<string, PortType>;
  /** fixed params; shader nodes derive theirs from [expose] uniforms instead */
  params: ParamSpec[];
  /** the input an effect chain flows through */
  primaryInput?: string;
}

const deg = { unit: '°' };
const transform = (pos: number[] = [0, 0, 0]): ParamSpec[] => [
  param('position', 'vec3', pos, { header: 'Transform', min: -10, max: 10 }),
  param('rotation', 'vec3', [0, 0, 0], { min: -180, max: 180, ...deg }),
  param('scale', 'vec3', [1, 1, 1], { min: 0, max: 4 }),
  param('size', 'float', 1, { min: 0, max: 4, tooltip: 'Uniform scale multiplier' }),
  param('visible', 'float', 1, { toggle: true }),
];

export const LIGHT_TYPES = ['Directional', 'Point', 'Spot', 'Ambient', 'Hemisphere'];
export const MESH_SHAPES = ['Box', 'Sphere', 'Torus', 'Torus knot', 'Icosahedron', 'Plane', 'Cylinder'];
/** Render styles for meshes, text and models (index stored in the 'style' param). */
export const STYLES = ['Shaded', 'Wireframe (all triangles)', 'Outlines (see-through)', 'Outlines (hidden lines removed)', 'Shaded + outlines'];

/** The object's number in a Render 3D's "id" output (Object matte effect). */
const matte = (): ParamSpec =>
  param('matteId', 'int', 1, { min: 0, max: 255, step: 1, header: 'Matte', label: 'matte ID', tooltip: 'Its number in the Render 3D "id" output: give objects different IDs to cut them out separately with the Object matte effect (0 = left out)' });

/** Shaded / wireframe / old-school vector outlines. */
const renderStyle = (): ParamSpec[] => [
  param('style', 'int', 0, { options: STYLES, header: 'Render style' }),
  param('edgeAngle', 'float', 20, { min: 1, max: 90, unit: '°', label: 'edge angle', tooltip: 'Outlines: only draw edges where faces meet at more than this angle (hides triangle diagonals)' }),
  param('lineThickness', 'float', 1, { min: 1, max: 16, step: 0.1, unit: 'px', label: 'Line Thickness', tooltip: 'Stroke width in output pixels for all three outline styles' }),
  param('lineColor', 'vec3', [1, 1, 1], { color: true, label: 'line colour' }),
  param('lineIntensity', 'float', 1, { min: 0, max: 10, label: 'line brightness', tooltip: 'Above 1 glows with a Bloom effect' }),
  param('fillColor', 'vec3', [0, 0, 0], { color: true, label: 'fill colour', tooltip: 'Hidden-line style: colour of the faces that hide lines behind them' }),
  param('fillOpacity', 'float', 1, { min: 0, max: 1, label: 'fill opacity', tooltip: 'Hidden-line style: 0 = invisible faces that still hide the lines behind them (background shows through), 1 = solid' }),
];

export const MAP_MODES = ['UV (texture)', 'Screen (window into the image)', 'Refract (glass)', 'Matcap (fake chrome)'];
/** Real planar reflection of the scene (render/mirror.ts). Blur comes from roughness, tint from colour × metalness. */
const mirrorParam = (header?: string): ParamSpec =>
  param('mirror', 'float', 0, {
    min: 0,
    max: 1,
    ...(header ? { header } : {}),
    tooltip:
      'Reflect the rest of the scene. Roughness blurs the reflection; metal tints it with its colour, other surfaces reflect more at glancing angles. Flat objects only (a Plane, or the flattest side of the object). Costs one extra render of the scene',
  });
/** Shading models for 3D objects (index stored in the 'shading' param). */
export const SHADINGS = ['Lit (PBR)', 'Flat colour (unlit)', 'Faceted (flat-shaded)', 'Toon / cel', 'Normals'];
/** How the surface is lit: PBR, flat unlit colour, facets, toon bands or normals, plus a rim light and opacity. */
const shading = (): ParamSpec[] => [
  param('shading', 'int', 0, {
    options: SHADINGS,
    header: 'Shading',
    tooltip: 'Lit: real lights and reflections. Flat colour: the colour you pick, no lighting (exactly that colour when the Render 3D tone mapping is None). Faceted: lit, with every face flat. Toon: light in hard bands, like a cartoon. Normals: the surface direction as colours',
  }),
  param('toonSteps', 'int', 3, { min: 2, max: 8, step: 1, label: 'toon bands', tooltip: 'Toon: how many brightness bands' }),
  param('rimColor', 'vec3', [1, 1, 1], { color: true, label: 'rim colour', tooltip: 'Light along the outline of the object (Fresnel), in any shading' }),
  param('rimAmount', 'float', 0, { min: 0, max: 4, label: 'rim light', tooltip: '0 = off. Above 1 glows with a Bloom effect' }),
  param('rimPower', 'float', 3, { min: 0.5, max: 8, label: 'rim width', tooltip: 'Lower = wider rim, higher = a thin edge' }),
  param('opacity', 'float', 1, { min: 0, max: 1, tooltip: 'Below 1 the object is see-through' }),
];
/** Mapping of the "image" input onto a 3D object's surface. */
const imageMap = (): ParamSpec[] => [
  param('mapMode', 'int', 1, { options: MAP_MODES, header: 'Image map', label: 'mapping', tooltip: 'How the image wired into the "image" port lands on the surface' }),
  param('mapAmount', 'float', 1, { min: 0, max: 1, label: 'amount' }),
  param('mapGlow', 'float', 0.5, { min: 0, max: 1, label: 'glow', tooltip: '0 = image is painted on and lit, 1 = image glows (unlit)' }),
  param('mapRefract', 'float', 0.08, { min: -0.5, max: 0.5, label: 'bend', tooltip: 'Refract / Matcap: how much the surface bends the image' }),
  param('mapScale', 'vec2', [1, 1], { min: -4, max: 4, label: 'scale' }),
  param('mapOffset', 'vec2', [0, 0], { min: -1, max: 1, label: 'offset' }),
  param('mapScroll', 'vec2', [0, 0], { min: -2, max: 2, label: 'scroll', tooltip: 'Offset per second' }),
];

/** Subdivision for vertex deform (text, models). Changing it rebuilds the geometry. */
const subdivision = (): ParamSpec[] => [
  param('detail', 'int', 0, { min: 0, max: 6, step: 1, header: 'Subdivision', tooltip: 'Split triangles so vertex deform shaders have more vertices to move. 0 = original mesh; each step halves the edge length (rebuilds the geometry)' }),
  param('smooth', 'float', 0, { min: 0, max: 1, tooltip: 'Round the subdivided surface like a subdivision surface (needs detail > 0)' }),
];

export const DEFORM_SPACES = ['Each letter / part', 'Whole object'];
/** Text letters and model pieces are separate meshes: deform each one in its own space, or all as one object. */
const deformSpace = (): ParamSpec =>
  param('deformSpace', 'int', 0, {
    options: DEFORM_SPACES,
    header: 'Vertex deform',
    label: 'deform space',
    tooltip: 'Each letter / part: every letter (or model piece) is deformed on its own, around its own centre. Whole object: one deform across the whole text or model, so a wave travels through all the letters',
  });

/** Face culling choices (index stored in the 'faces' param). */
export const FACES = ['Front (cull back faces)', 'Back (cull front faces)', 'Both (no culling)', 'As authored'];
export const TONE_MAPPINGS = ['None', 'ACES', 'AgX', 'Neutral', 'Reinhard'];
export const IMAGE_FITS = ['Cover (fill the screen, crop)', 'Contain (whole image, bars)', 'Stretch to the screen', 'Original pixels (at 1080p)'];
export const IMAGE_TILES = ['None (background colour)', 'Repeat', 'Mirror'];

export const BODY_TYPES = ['None', 'Dynamic (falls and collides)', 'Static (solid, never moves)', 'Kinematic (follows its keyframes, pushes others)'];
export const COLLIDERS = ['Auto', 'Box', 'Sphere', 'Convex hull', 'Exact mesh (best for static)'];
export const BODY = { none: 0, dynamic: 1, static: 2, kinematic: 3 } as const;
export const COLLIDER = { auto: 0, box: 1, sphere: 2, hull: 3, mesh: 4 } as const;

/** Rigid-body physics for a 3D object. The simulation runs from the Render 3D's "start at" time. */
const physics = (letters = false): ParamSpec[] => [
  param('body', 'int', 0, { options: BODY_TYPES, header: 'Physics', tooltip: 'Make this object part of the physics simulation of its Render 3D' }),
  param('collider', 'int', 0, {
    options: COLLIDERS,
    tooltip: 'Collision shape. Auto: box / sphere / cylinder for those meshes, convex hull for moving objects, exact mesh for static ones',
  }),
  ...(letters ? [param('perLetter', 'float', 1, { toggle: true, label: 'per letter', tooltip: 'Dynamic text: every letter is its own body' })] : []),
  param('mass', 'float', 1, { min: 0.01, max: 100, log: true, unit: 'kg' }),
  param('bounce', 'float', 0.3, { min: 0, max: 1.2, tooltip: 'Restitution: 0 = dead stop, 1 = perfectly elastic' }),
  param('friction', 'float', 0.5, { min: 0, max: 2 }),
  param('velocity', 'vec3', [0, 0, 0], { min: -20, max: 20, tooltip: 'Starting velocity (units per second)' }),
  param('spinVelocity', 'vec3', [0, 0, 0], { min: -720, max: 720, unit: '°/s', label: 'spin', tooltip: 'Starting rotation speed' }),
  param('push', 'vec3', [0, 0, 0], { min: -50, max: 50, tooltip: 'Continuous acceleration (units/s²) on top of gravity. Keyframe it for gusts and shoves' }),
  param('damping', 'float', 0.05, { min: 0, max: 5, tooltip: 'Air drag on movement and spin' }),
];

/** Physics world of a Render 3D. */
const physicsWorld = (): ParamSpec[] => [
  param('gravity', 'vec3', [0, -9.81, 0], { min: -30, max: 30, header: 'Physics' }),
  param('simStart', 'float', 0, { min: 0, max: 60, unit: 's', sceneTime: true, label: 'start at', tooltip: 'Scene time when physics starts. Before it, bodies rest at their keyframed pose' }),
  param('simSpeed', 'float', 1, { min: 0, max: 4, label: 'speed', tooltip: 'Below 1 = slow motion, 0 = frozen. Keyframeable' }),
  param('floor', 'float', 1, { toggle: true, tooltip: 'An invisible solid ground for physics bodies' }),
  param('floorHeight', 'float', 0, { min: -10, max: 10, label: 'floor height' }),
  param('floorBounce', 'float', 0.3, { min: 0, max: 1.2, label: 'floor bounce' }),
  param('floorFriction', 'float', 0.6, { min: 0, max: 2, label: 'floor friction' }),
];

export const ARRAY_MODES = ['Line', 'Grid', 'Circle', 'Spiral', 'Scatter (in a box)', 'Sphere surface', 'Object surface'];
export const ARRAY_MODE = { line: 0, grid: 1, circle: 2, spiral: 3, scatter: 4, sphere: 5, surface: 6 } as const;
/** Upper limit of copies an Array node makes (grid counts are clamped to it). */
export const MAX_ARRAY_COPIES = 1000;

export const PARTICLE_COLLIDE = ['Off', 'Physics bodies', 'Every object'];
export const EMIT_SHAPES =['Point', 'Sphere (volume)', 'Box (volume)', 'Disc', 'Ring', 'Line'];
export const EMIT_SHAPE = { point: 0, sphere: 1, box: 2, disc: 3, ring: 4, line: 5 } as const;
export const PARTICLE_SHAPES = ['Sphere', 'Cube', 'Tetrahedron', 'Diamond (octahedron)'];

/** Copies of the object wired into an Array node, laid out as a line, grid, circle, spiral, scatter or sphere. */
const arrayParams = (): ParamSpec[] => [
  param('mode', 'int', 1, { options: ARRAY_MODES, header: 'Array', label: 'layout', tooltip: 'Object surface: copies spread over the object wired into "surface", standing on it (seed picks the spots)' }),
  param('count', 'int', 8, { min: 1, max: 500, step: 1, tooltip: 'Number of copies (Grid uses grid counts instead)' }),
  param('grid', 'vec3', [4, 4, 1], { min: 1, max: 20, step: 1, label: 'grid counts', tooltip: 'Grid: copies along x, y and z' }),
  param('spacing', 'vec3', [1.2, 1.2, 1.2], { min: -10, max: 10, tooltip: 'Line / Grid: distance between copies. Scatter: size of the box' }),
  param('center', 'float', 1, { toggle: true, tooltip: 'Line / Grid: centre the copies on the position. Off: they start at the position and grow along the axes' }),
  param('radius', 'float', 2, { min: 0, max: 20, tooltip: 'Circle / Spiral / Sphere surface' }),
  param('arc', 'float', 360, { min: -3600, max: 3600, ...deg, tooltip: 'Circle / Spiral: angle covered by the copies (more than 360° = several turns)' }),
  param('rise', 'float', 0.2, { min: -5, max: 5, tooltip: 'Spiral: height gained per copy' }),
  param('faceOut', 'float', 1, { toggle: true, label: 'face out', tooltip: 'Circle / Spiral / Sphere: turn each copy so its front faces away from the centre. Object surface: stand each copy up along the surface' }),
  param('stepRotation', 'vec3', [0, 0, 0], { min: -180, max: 180, ...deg, header: 'Per copy', label: 'step rotation', tooltip: 'Extra rotation added for each copy (copy n turns n times this)' }),
  param('stepScale', 'float', 1, { min: 0.5, max: 1.5, label: 'step scale', tooltip: 'Each copy is this much bigger than the one before' }),
  param('spin', 'vec3', [0, 0, 0], { min: -720, max: 720, unit: '°/s', tooltip: 'Every copy spins around its own centre' }),
  param('jitterPos', 'vec3', [0, 0, 0], { min: 0, max: 5, header: 'Random', label: 'position', tooltip: 'Random offset of each copy (deterministic, from the seed)' }),
  param('jitterRot', 'float', 0, { min: 0, max: 180, ...deg, label: 'rotation' }),
  param('jitterScale', 'float', 0, { min: 0, max: 1, label: 'scale', tooltip: '0 = all the same size, 1 = sizes from 0 to 2×' }),
  param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  param('reveal', 'float', 1, { min: 0, max: 1, header: 'Animation', tooltip: 'Fraction of copies shown; they grow in one after another' }),
  param('revealReverse', 'float', 0, { toggle: true, label: 'reverse order', tooltip: 'Reveal from the last copy to the first, so copies are added from the other end' }),
  param('waveAmp', 'float', 0, { min: 0, max: 3, label: 'wave' }),
  param('waveDir', 'vec3', [0, 1, 0], { min: -1, max: 1, label: 'wave direction' }),
  param('waveFreq', 'float', 0.5, { min: 0, max: 4, label: 'wave freq', tooltip: 'Waves per copy index… 0.5 = neighbours move half a wave apart' }),
  param('waveSpeed', 'float', 3, { min: -20, max: 20, label: 'wave speed' }),
  param('beatBounce', 'float', 0, { min: 0, max: 2, label: 'beat bounce', tooltip: 'Copies hop on the beat, one after another' }),
];

/** A field (effector): a shape whose weight scales effects on Array copies, particles and physics bodies. */
const fieldParams = (): ParamSpec[] => [
  param('shape', 'int', 0, { options: FIELD_SHAPES, header: 'Shape', tooltip: 'Where it acts. Linear: a ramp along its y axis. Noise: patches. Radial wave: rings moving out from the centre. Object: the shape of the object wired into the "object" input of the field, carried by the field like a child (size 1.5 = the object as it is)' }),
  param('position', 'vec3', [0, 0, 0], { min: -10, max: 10 }),
  param('rotation', 'vec3', [0, 0, 0], { min: -180, max: 180, ...deg }),
  param('scale', 'vec3', [1.5, 1.5, 1.5], { min: 0, max: 20, label: 'size', tooltip: 'Sphere: radius. Box, Linear: size. Noise: stretches the pattern. Radial wave: how far the rings reach' }),
  param('scaleAll', 'float', 1, { min: 0, max: 10, label: 'size ×', tooltip: 'Uniform size multiplier (animate it to grow the field)' }),
  param('softness', 'float', 0.5, { min: 0, max: 1, tooltip: 'Width of the soft edge, as a part of the size (Noise: lower = more contrast. Object: how far outside the object it still acts, as a part of its radius; 0 = only inside)' }),
  param('falloff', 'int', 0, { options: FIELD_FALLOFFS, tooltip: 'How the weight rises across the soft edge' }),
  param('invert', 'float', 0, { toggle: true, tooltip: 'Act outside the shape instead of inside' }),
  param('strength', 'float', 1, { min: -2, max: 2, tooltip: 'Multiplies every effect (negative = the opposite effect)' }),
  param('noiseScale', 'float', 1, { min: 0.05, max: 10, header: 'Noise / wave', label: 'noise scale' }),
  param('noiseSpeed', 'float', 0.5, { min: -5, max: 5, label: 'noise speed' }),
  param('waveLength', 'float', 0.5, { min: 0.02, max: 5, label: 'wave length', tooltip: 'Distance between rings, as a part of the size' }),
  param('waveSpeed', 'float', 1, { min: -10, max: 10, label: 'wave speed', tooltip: 'Wave lengths… per second, outward' }),
  param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
  param('offset', 'vec3', [0, 1, 0], { min: -10, max: 10, header: 'Effect', tooltip: 'Move things inside the field (Array copies, particles)' }),
  param('rotate', 'vec3', [0, 0, 0], { min: -360, max: 360, ...deg, tooltip: 'Turn Array copies and particles' }),
  param('scaleBy', 'float', 0, { min: -1, max: 4, label: 'scale', tooltip: '0 = unchanged, 1 = twice as big, -1 = shrink away' }),
  param('colour', 'vec3', [1, 0.3, 0.2], { color: true }),
  param('colourAmount', 'float', 0, { min: 0, max: 1, label: 'colour amount', tooltip: 'Paint things inside the field with the colour' }),
  param('brightness', 'float', 0, { min: -1, max: 10, tooltip: 'Brighten (or darken) things inside the field. Above 0 on glowing particles works well with Bloom' }),
  param('push', 'vec3', [0, 0, 0], { min: -50, max: 50, header: 'Forces', tooltip: 'Wind: accelerates particles and physics bodies inside the field (units/s²)' }),
  param('attract', 'float', 0, { min: -50, max: 50, tooltip: 'Pulls particles and physics bodies towards the field\'s centre, so it only needs a strength (push is a direction, so it has x / y / z). Negative pushes them away' }),
];

/** A particle emitter: deterministic, so scrubbing and exports always show the same particles. */
const particleParams = (): ParamSpec[] => [
  param('position', 'vec3', [0, 0.5, 0], { min: -10, max: 10, header: 'Emitter' }),
  param('rotation', 'vec3', [0, 0, 0], { min: -180, max: 180, ...deg, tooltip: 'Particles fly out along the emitter\'s up axis (+Y), turned by this' }),
  param('emitShape', 'int', 0, { options: EMIT_SHAPES, label: 'shape' }),
  param('emitSize', 'vec3', [0.5, 0.5, 0.5], { min: 0, max: 10, label: 'shape size', tooltip: 'Sphere / Disc / Ring: radius = x. Box: size. Line: length = x' }),
  param('rate', 'float', 60, { min: 0, max: 2000, header: 'Emission', unit: '/s', tooltip: 'Particles per second. Keyframe it, or modulate it with the music' }),
  param('burstBeat', 'float', 0, { min: 0, max: 500, label: 'burst on beat', tooltip: 'Extra particles at every beat' }),
  param('burstHit', 'float', 0, { min: 0, max: 500, label: 'burst on hit', tooltip: 'Extra particles at every detected hit (see Hits in the timeline)' }),
  param('visible', 'float', 1, { toggle: true }),
  param('speed', 'float', 3, { min: 0, max: 50, header: 'Motion' }),
  param('speedRandom', 'float', 0.3, { min: 0, max: 1, label: 'speed random' }),
  param('spread', 'float', 25, { min: 0, max: 180, ...deg, tooltip: 'Cone around the emit direction. 180 = every direction' }),
  param('gravity', 'vec3', [0, -2, 0], { min: -30, max: 30 }),
  param('drag', 'float', 0.3, { min: 0, max: 10, tooltip: 'Air resistance: particles slow down and drift' }),
  param('turbulence', 'float', 0, { min: 0, max: 5, tooltip: 'Swirling wander' }),
  param('turbFreq', 'float', 1, { min: 0.1, max: 10, label: 'turb freq' }),
  param('floor', 'float', 0, { toggle: true, tooltip: 'Particles stop at the floor height instead of falling through' }),
  param('floorHeight', 'float', 0, { min: -10, max: 10, label: 'floor height' }),
  param('collide', 'int', 0, {
    options: PARTICLE_COLLIDE,
    header: 'Collisions',
    label: 'hit objects',
    tooltip: 'Particles bounce off other objects of the same Render 3D. Physics bodies: only objects whose Physics body is set (e.g. a Static ground). Spheres collide as spheres, everything else as its own box (a Plane is a thin box)',
  }),
  param('bounce', 'float', 0, { min: 0, max: 1.2, tooltip: 'How much speed a particle keeps when it hits the floor or an object: 0 = stops / slides, 1 = bounces back as fast' }),
  param('friction', 'float', 0.2, { min: 0, max: 1, tooltip: 'Speed along the surface lost on each hit' }),
  param('flock', 'float', 0, { toggle: true, header: 'Flock', label: 'boids', tooltip: 'Particles flock like birds or fish, steering by their neighbours (gravity is ignored; fields push and attract them)' }),
  param('separation', 'float', 1, { min: 0, max: 5, tooltip: 'How strongly they keep apart' }),
  param('alignment', 'float', 1, { min: 0, max: 5, tooltip: 'How strongly they fly the same way as their neighbours' }),
  param('cohesion', 'float', 0.5, { min: 0, max: 5, tooltip: 'How strongly they gather together' }),
  param('flockRadius', 'float', 0.8, { min: 0.05, max: 5, label: 'sight', tooltip: 'How far each one sees its neighbours' }),
  param('flockSpeed', 'float', 3, { min: 0.1, max: 30, label: 'top speed' }),
  param('home', 'float', 1, { min: 0, max: 10, tooltip: 'Pull back towards the emitter (move the emitter to lead the flock)' }),
  param('range', 'float', 4, { min: 0, max: 50, tooltip: 'Beyond this distance from the emitter the pull home grows strongly (0 = no edge)' }),
  param('life', 'float', 2, { min: 0.05, max: 60, unit: 's', header: 'Life' }),
  param('lifeRandom', 'float', 0.3, { min: 0, max: 1, label: 'life random' }),
  param('particle', 'int', 0, { options: PARTICLE_SHAPES, header: 'Look', label: 'shape', tooltip: 'Used when no object is wired into the "object" input (a wired object lends its shape and material)' }),
  param('sizeStart', 'float', 0.08, { min: 0, max: 2, label: 'size start' }),
  param('sizeEnd', 'float', 0, { min: 0, max: 2, label: 'size end' }),
  param('sizeRandom', 'float', 0.3, { min: 0, max: 1, label: 'size random' }),
  param('stretch', 'float', 0, { min: 0, max: 2, tooltip: 'Streaks: stretch each particle along its direction of travel, by its speed' }),
  param('spinRate', 'float', 180, { min: 0, max: 1440, unit: '°/s', label: 'spin' }),
  param('colorStart', 'vec3', [1, 0.8, 0.4], { color: true, label: 'colour start' }),
  param('colorEnd', 'vec3', [1, 0.2, 0.6], { color: true, label: 'colour end' }),
  param('colorRandom', 'float', 0.2, { min: 0, max: 1, label: 'colour random' }),
  param('glow', 'float', 2, { min: 0, max: 20, tooltip: 'Brightness of unlit particles. Above 1 glows with a Bloom effect' }),
  param('lit', 'float', 0, { toggle: true, tooltip: 'Shade the built-in particles with the scene lights instead of glowing' }),
  param('maxCount', 'int', 3000, { min: 100, max: 30000, step: 100, header: 'Limits', label: 'max particles', tooltip: 'At most this many are drawn (the newest win)' }),
  param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
];

export const NODE_TYPES: Record<string, NodeTypeDef> = {
  shader: {
    type: 'shader',
    label: 'Shader',
    category: 'image',
    inputs: { iChannel0: { type: 'image' }, iChannel1: { type: 'image' }, iChannel2: { type: 'image' }, iChannel3: { type: 'image' } },
    outputs: { image: 'image' },
    params: [],
    primaryInput: 'iChannel0',
  },
  sceneRef: {
    type: 'sceneRef',
    label: 'Scene Output',
    category: 'image',
    inputs: {},
    outputs: { image: 'image' },
    params: [],
  },
  image: {
    type: 'image',
    label: 'Image',
    category: 'image',
    inputs: {},
    outputs: { image: 'image' },
    params: [
      param('fit', 'int', 0, { options: IMAGE_FITS, header: 'Placement' }),
      param('zoom', 'float', 1, { min: 0.1, max: 10, log: true }),
      param('offset', 'vec2', [0, 0], { min: -1, max: 1, tooltip: 'Move the image (in screen heights)' }),
      param('angle', 'float', 0, { min: -180, max: 180, ...deg }),
      param('scroll', 'vec2', [0, 0], { min: -2, max: 2, header: 'Motion', tooltip: 'Movement per second (with tiling = endless scrolling). To change speed smoothly, keyframe offset instead' }),
      param('spin', 'float', 0, { min: -360, max: 360, unit: '°/s', tooltip: 'Rotation per second' }),
      param('tile', 'int', 0, { options: IMAGE_TILES, header: 'Sampling', tooltip: 'What fills the screen outside the image' }),
      param('pixelated', 'float', 0, { toggle: true, tooltip: 'Sharp square pixels instead of smooth filtering (pixel art)' }),
      param('tint', 'vec3', [1, 1, 1], { color: true, header: 'Look' }),
      param('brightness', 'float', 1, { min: 0, max: 4, tooltip: 'Also the exposure of HDR / EXR images. Above 1 glows with a Bloom effect' }),
      param('contrast', 'float', 1, { min: 0, max: 3 }),
      param('saturation', 'float', 1, { min: 0, max: 2 }),
      param('opacity', 'float', 1, { min: 0, max: 1, tooltip: 'Also the alpha used by Render 3D backgrounds, Merge and Blend / mask' }),
      param('background', 'vec3', [0, 0, 0], { color: true, tooltip: 'Colour around the image when it does not fill the screen' }),
    ],
  },
  output: { type: 'output', label: 'Output', category: 'output', inputs: { image: { type: 'image' } }, outputs: {}, params: [] },
  render3d: {
    type: 'render3d',
    label: 'Render 3D',
    category: 'image',
    // fields: push / attract the physics bodies
    inputs: { objects: { type: 'object', multi: true }, camera: { type: 'camera' }, background: { type: 'image' }, fields: { type: 'field', multi: true } },
    // extra passes, each drawn only while wired (render/passes3d.ts)
    outputs: { image: 'image', depth: 'image', normal: 'image', id: 'image', emission: 'image', motion: 'image' },
    params: [
      param('background', 'vec3', [0.02, 0.02, 0.03], { color: true, header: 'Look', tooltip: 'Used when no background image is connected' }),
      param('exposure', 'float', 1, { min: 0, max: 4 }),
      param('toneMapping', 'int', 2, { options: TONE_MAPPINGS }),
      param('environment', 'float', 1, { min: 0, max: 3, tooltip: 'Image-based lighting strength (studio room, or the environment image chosen above)' }),
      param('envRotation', 'float', 0, { min: -180, max: 180, ...deg, label: 'env rotation', tooltip: 'Turn the environment image around the vertical axis' }),
      param('sky', 'float', 0, { toggle: true, tooltip: 'Show the environment image behind the objects as a 360° sky (replaces the background)' }),
      param('skyBlur', 'float', 0, { min: 0, max: 1, label: 'sky blur' }),
      param('fogDensity', 'float', 0, { min: 0, max: 0.3, header: 'Fog' }),
      param('fogColor', 'vec3', [0.02, 0.02, 0.03], { color: true }),
      ...physicsWorld(),
    ],
  },
  camera: {
    type: 'camera',
    label: 'Camera',
    category: '3d',
    // path: fly along a spline; targetPath: look at a point running along another spline
    inputs: { path: { type: 'spline' }, targetPath: { type: 'spline' } },
    outputs: { camera: 'camera' },
    params: [
      param('position', 'vec3', [0, 1.2, 5], { min: -20, max: 20, header: 'Placement', tooltip: 'Ignored while a path is wired' }),
      param('target', 'vec3', [0, 0.6, 0], { min: -20, max: 20, tooltip: 'Point the camera looks at' }),
      param('roll', 'float', 0, { min: -180, max: 180, ...deg }),
      param('fov', 'float', 45, { min: 5, max: 140, ...deg, header: 'Lens' }),
      param('shake', 'float', 0, { min: 0, max: 1, header: 'Shake', tooltip: 'Handheld wobble amount (deterministic noise)' }),
      param('shakeSpeed', 'float', 3, { min: 0, max: 30 }),
      param('progress', 'float', 0, { min: 0, max: 1, header: 'Path', tooltip: 'Where along the wired path the camera is (0 = its start, 1 = its end). Keyframe it to fly' }),
      param('lookAhead', 'float', 0.02, { min: 0, max: 0.3, label: 'look ahead', tooltip: "Look at the point this far ahead on the path (0 = look at the target instead). With a target path wired, how far ahead the target runs" }),
      param('pathOffset', 'vec3', [0, 0, 0], { min: -5, max: 5, label: 'path offset', tooltip: 'Fly beside the path: right, up, forward, relative to the direction of travel' }),
    ],
  },
  model: {
    type: 'model',
    label: 'Model',
    category: '3d',
    inputs: { image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      ...transform(),
      param('fit', 'float', 1, { toggle: true, tooltip: 'Normalise to ~2 units, centred, standing on the ground' }),
      ...subdivision(),
      deformSpace(),
      mirrorParam('Material'),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 3, { options: FACES, tooltip: 'Backface culling. "As authored" keeps each material\'s own setting' }),
      ...physics(),
      param('animation', 'int', 0, { options: ['(none)'], header: 'Animation' }),
      param('animSpeed', 'float', 1, { min: -4, max: 4, label: 'speed' }),
      param('animOffset', 'float', 0, { min: -10, max: 10, unit: 's', label: 'offset', tooltip: 'Shifts the animation in time' }),
      param('animLoop', 'float', 1, { toggle: true, label: 'loop' }),
      param('manualTime', 'float', 0, { toggle: true, label: 'manual time', tooltip: 'Drive the animation from the "time" param instead of the clock. Keyframe it to scrub, freeze or reverse.' }),
      param('animTime', 'float', 0, { min: 0, max: 10, unit: 's', label: 'time' }),
    ],
  },
  mesh: {
    type: 'mesh',
    label: 'Mesh',
    category: '3d',
    inputs: { image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('shape', 'int', 2, { options: MESH_SHAPES, header: 'Shape' }),
      param('detail', 'int', 2, { min: 0, max: 6, step: 1, tooltip: 'Vertex resolution for deform shaders: each step doubles the segments (rebuilds the geometry)' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.6, { min: 0, max: 1 }),
      param('roughness', 'float', 0.25, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(),
    ],
  },
  text: {
    type: 'text',
    label: '3D Text',
    category: '3d',
    inputs: { image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      ...transform([0, 0.6, 0]),
      param('depth', 'float', 0.25, { min: 0, max: 2, header: 'Letters' }),
      param('bevel', 'float', 0.02, { min: 0, max: 0.08, tooltip: 'Rebuilds geometry when changed' }),
      param('tracking', 'float', 0.02, { min: -0.2, max: 1, tooltip: 'Letter spacing (em)' }),
      param('lineHeight', 'float', 1.2, { min: 0.5, max: 3 }),
      param('align', 'int', 1, { options: ['Left', 'Center', 'Right'] }),
      ...subdivision(),
      deformSpace(),
      param('reveal', 'float', 1, { min: 0, max: 1, header: 'Animation', tooltip: 'Typewriter: fraction of letters shown' }),
      param('waveAmp', 'float', 0, { min: 0, max: 1, label: 'wave' }),
      param('waveFreq', 'float', 1, { min: 0, max: 4, label: 'wave freq' }),
      param('waveSpeed', 'float', 3, { min: -20, max: 20, label: 'wave speed' }),
      param('beatBounce', 'float', 0, { min: 0, max: 2, label: 'beat bounce' }),
      param('scatter', 'float', 0, { min: 0, max: 3, tooltip: 'Explode letters apart (deterministic random directions)' }),
      param('letterSpin', 'float', 0, { min: -720, max: 720, ...deg, label: 'letter spin' }),
      param('color', 'vec3', [0.9, 0.9, 1], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.8, { min: 0, max: 1 }),
      param('roughness', 'float', 0.2, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [1, 0.3, 0.8], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(true),
    ],
  },
  array: {
    type: 'array',
    label: 'Array',
    category: '3d',
    // surface: Object surface layout scatters the copies over this object
    inputs: { object: { type: 'object' }, fields: { type: 'field', multi: true }, surface: { type: 'object' } },
    outputs: { object: 'object' },
    params: [...transform(), ...arrayParams(), ...physics(), matte()],
  },
  particles: {
    type: 'particles',
    label: 'Particles',
    category: '3d',
    inputs: { object: { type: 'object' }, fields: { type: 'field', multi: true } },
    outputs: { object: 'object' },
    params: [...particleParams(), matte()],
  },
  spline: {
    type: 'spline',
    label: 'Spline',
    category: '3d',
    inputs: {},
    // spline: a path for Sweep, Lathe and the Camera; object: drawn as a line when wired into a Render 3D
    outputs: { spline: 'spline', object: 'object' },
    params: [
      param('kind', 'int', 0, { options: SPLINE_KINDS, header: 'Spline', tooltip: 'Smooth: a curve through the points. Corners: straight lines between them' }),
      param('closed', 'float', 0, { toggle: true, tooltip: 'Join the last point back to the first (a loop)' }),
      param('tension', 'float', 0.5, { min: 0, max: 1, tooltip: 'Smooth: how tightly the curve bends at the points' }),
      ...transform(),
      param('lineColor', 'vec3', [0.3, 0.9, 1], { color: true, header: 'Line', label: 'line colour', tooltip: 'When wired into a Render 3D, the spline is drawn as a line' }),
      param('lineIntensity', 'float', 1, { min: 0, max: 10, label: 'line brightness', tooltip: 'Above 1 glows with Bloom' }),
      param('drawStart', 'float', 0, { min: 0, max: 1, label: 'draw start' }),
      param('drawEnd', 'float', 1, { min: 0, max: 1, label: 'draw end', tooltip: 'Animate from 0 to 1 to draw the line on' }),
    ],
  },
  sweep: {
    type: 'sweep',
    label: 'Sweep',
    category: '3d',
    inputs: { path: { type: 'spline' }, profile: { type: 'spline' }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('profile', 'int', 0, { options: PROFILE_SHAPES, header: 'Profile', tooltip: 'The cross-section. Profile spline: the spline wired into "profile" (drawn in its x / y plane)' }),
      param('radius', 'float', 0.15, { min: 0, max: 3, tooltip: 'Circle / Star' }),
      param('sides', 'int', 16, { min: 3, max: 64, step: 1, tooltip: 'Circle: smoothness (3 = triangle, 4 = square, 6 = hexagon…)' }),
      param('width', 'float', 0.4, { min: 0, max: 5, tooltip: 'Rectangle' }),
      param('height', 'float', 0.1, { min: 0, max: 5, tooltip: 'Rectangle' }),
      param('starPoints', 'int', 5, { min: 2, max: 24, step: 1, label: 'star points' }),
      param('innerRadius', 'float', 0.5, { min: 0, max: 1, label: 'inner radius', tooltip: 'Star: depth of the points' }),
      param('segments', 'int', 128, { min: 4, max: 1024, step: 1, header: 'Along the path', tooltip: 'Steps along the whole path' }),
      param('start', 'float', 0, { min: 0, max: 1, tooltip: 'Where the sweep begins along the path' }),
      param('end', 'float', 1, { min: 0, max: 1, tooltip: 'Where it ends: animate from 0 to 1 to grow it along the path' }),
      param('profileTwist', 'float', 0, { min: -3600, max: 3600, ...deg, label: 'twist', tooltip: 'Turn of the profile from the start of the path to its end' }),
      param('taper', 'float', 1, { min: 0, max: 4, tooltip: 'Size of the profile at the end of the path (1 = no taper, 0 = a point)' }),
      param('caps', 'float', 1, { toggle: true, tooltip: 'Close the ends' }),
      param('lines', 'int', 0, { options: SWEEP_LINES, header: 'Line drawing', label: 'lines', tooltip: "What the outline render styles draw (set Render style to Outlines). Rings: the cross-section once per step, the classic vector tube / worm" }),
      param('ringEvery', 'int', 1, { min: 1, max: 64, step: 1, label: 'ring every', tooltip: 'Draw every n-th ring' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(),
    ],
  },
  extrude2d: {
    type: 'extrude2d',
    label: 'Extrude 2D',
    category: '3d',
    // shapes: 2D shapes (from the 2D nodes) made solid
    inputs: { shapes: { type: 'shape', multi: true }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('depth', 'float', 0.3, { min: 0, max: 5, header: 'Extrude', tooltip: 'How thick the shapes are' }),
      param('bevel', 'float', 0, { min: 0, max: 0.5, tooltip: 'Rounded edges (grows the shape a little)' }),
      param('bevelSegments', 'int', 2, { min: 1, max: 8, step: 1, label: 'bevel steps' }),
      param('unitScale', 'float', 100, { min: 1, max: 2000, unit: 'px', label: 'pixels per unit', tooltip: 'How many 2D reference pixels make one 3D unit (a 1080 px tall frame is 10.8 units at 100)' }),
      param('shapeColours', 'float', 1, { toggle: true, label: 'shape colours', tooltip: "Colour each shape with its own fill (or stroke) colour, times the material colour" }),
      ...transform(),
      param('color', 'vec3', [1, 1, 1], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(),
    ],
  },
  lathe: {
    type: 'lathe',
    label: 'Lathe',
    category: '3d',
    inputs: { profile: { type: 'spline' }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('profile', 'int', 0, { options: LATHE_PROFILES, header: 'Lathe', tooltip: 'The outline turned around the y axis. Profile spline: the spline wired into "profile" (x = radius, y = height)' }),
      param('segments', 'int', 64, { min: 3, max: 256, step: 1, tooltip: 'Steps around (3 = triangular, 4 = square…)' }),
      param('angle', 'float', 360, { min: 1, max: 360, ...deg, tooltip: 'How far around it goes (less than 360 cuts it open)' }),
      param('startAngle', 'float', 0, { min: -360, max: 360, ...deg, label: 'start angle' }),
      param('radiusScale', 'float', 1, { min: 0, max: 4, label: 'radius ×', tooltip: 'Widen or narrow the outline' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 2, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(),
    ],
  },
  terrain: {
    type: 'terrain',
    label: 'Terrain',
    category: '3d',
    // height: any image (a shader, an Image node) as a height map; image: painted on the surface
    inputs: { height: { type: 'image' }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('mode', 'int', 0, { options: TERRAIN_MODES, header: 'Terrain', tooltip: "Height image: the image wired into 'height' (bright = high). Audio waterfall: the music's spectrum, now at the front and the past behind" }),
      param('width', 'float', 20, { min: 1, max: 200 }),
      param('length', 'float', 20, { min: 1, max: 200 }),
      param('resolution', 'int', 96, { min: 4, max: 256, step: 1, tooltip: 'Grid points along each side (cost grows with the square)' }),
      param('heightScale', 'float', 2, { min: -20, max: 20, label: 'height' }),
      param('hillScale', 'float', 0.15, { min: 0.005, max: 2, header: 'Noise', label: 'noise scale', tooltip: 'Smaller = wider hills' }),
      param('octaves', 'int', 5, { min: 1, max: 8, step: 1, tooltip: 'Layers of detail' }),
      param('hillRoughness', 'float', 0.5, { min: 0, max: 1, label: 'roughness', tooltip: 'How strong each finer layer is' }),
      param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
      param('offset', 'vec3', [0, 0, 0], { min: -100, max: 100, tooltip: 'Slide the landscape (x and z)' }),
      param('scroll', 'vec3', [0, 0, 0], { min: -50, max: 50, unit: '/s', tooltip: 'Keep sliding the landscape (x and z, units a second): an endless flight. Height image: wraps around' }),
      param('history', 'float', 4, { min: 0.5, max: 30, unit: 's', header: 'Audio waterfall', tooltip: 'Seconds of music from the front row to the back' }),
      param('freqLow', 'float', 40, { min: 20, max: 20000, unit: 'Hz', label: 'lowest', tooltip: 'Frequency at the left edge' }),
      param('freqHigh', 'float', 8000, { min: 20, max: 20000, unit: 'Hz', label: 'highest', tooltip: 'Frequency at the right edge (spaced like a piano: each octave the same width)' }),
      param('heightColors', 'float', 0, { toggle: true, header: 'Colour by height', label: 'on' }),
      param('lowColor', 'vec3', [0.1, 0.15, 0.4], { color: true, label: 'low' }),
      param('highColor', 'vec3', [1, 0.9, 0.8], { color: true, label: 'high' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(),
    ],
  },
  trail: {
    type: 'trail',
    label: 'Trail',
    category: '3d',
    // object: the object it follows (its own keyframed / modulated position; physics and parents are not followed)
    inputs: { object: { type: 'object' }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('length', 'float', 1, { min: 0.05, max: 10, unit: 's', header: 'Trail', tooltip: 'How many seconds of the path it shows' }),
      param('samples', 'int', 48, { min: 3, max: 256, step: 1, tooltip: 'Points along the trail (more = smoother)' }),
      param('shape', 'int', 0, { options: ['Tube', 'Flat ribbon'] }),
      param('radius', 'float', 0.05, { min: 0, max: 2, tooltip: 'Tube: thickness at the head' }),
      param('sides', 'int', 8, { min: 3, max: 32, step: 1, tooltip: 'Tube: smoothness around' }),
      param('width', 'float', 0.3, { min: 0, max: 5, tooltip: 'Ribbon: width at the head' }),
      param('taper', 'float', 0, { min: 0, max: 2, tooltip: 'Size at the tail (0 = a point, 1 = as thick as the head)' }),
      param('lines', 'int', 0, { options: SWEEP_LINES, header: 'Line drawing', label: 'lines', tooltip: "What the outline render styles draw (set Render style to Outlines). Rings: the cross-section once per step, the classic vector tube / worm" }),
      param('ringEvery', 'int', 1, { min: 1, max: 64, step: 1, label: 'ring every', tooltip: 'Draw every n-th ring' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 2, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 2, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
    ],
  },
  morph: {
    type: 'morph',
    label: 'Morph',
    category: '3d',
    inputs: { from: { type: 'object' }, to: { type: 'object' }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('amount', 'float', 0, { min: 0, max: 1, header: 'Morph', tooltip: '0 = the "from" shape, 1 = the "to" shape. Keyframe it, or put a beat modulator on it' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
      ...physics(),
    ],
  },
  metaballs: {
    type: 'metaballs',
    label: 'Metaballs',
    category: '3d',
    inputs: { image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('count', 'int', 8, { min: 1, max: 32, step: 1, header: 'Metaballs', label: 'balls' }),
      param('strength', 'float', 0.5, { min: 0.05, max: 2, tooltip: 'Size of each ball' }),
      param('isolation', 'float', 80, { min: 10, max: 300, tooltip: 'Surface level: higher = thinner blobs that merge less' }),
      param('spread', 'float', 0.6, { min: 0, max: 1.5, tooltip: 'How far the balls wander from the centre' }),
      param('speed', 'float', 0.5, { min: 0, max: 5 }),
      param('ballBass', 'float', 0.5, { min: 0, max: 3, label: 'bass swell', tooltip: 'Balls swell on the bass' }),
      param('floor', 'float', 0, { min: 0, max: 1, tooltip: 'Above 0: a floor the blobs melt into' }),
      param('resolution', 'int', 40, { min: 12, max: 96, step: 1, tooltip: 'Grid size of the surface (cost grows with the cube)' }),
      param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 0, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
    ],
  },
  followPath: {
    type: 'followPath',
    label: 'Follow path',
    category: '3d',
    // object: what moves (wire it only through here); path: the Spline it moves along
    inputs: { object: { type: 'object' }, path: { type: 'spline' } },
    outputs: { object: 'object' },
    params: [
      param('progress', 'float', 0, { min: 0, max: 1, header: 'Path', tooltip: 'Where along the path the object is (0 = its start, 1 = its end). Keyframe it to move' }),
      param('speed', 'float', 0, { min: -2, max: 2, tooltip: 'Trips along the whole path per second, added to the progress (0 = only the progress moves it)' }),
      param('loop', 'float', 1, { toggle: true, tooltip: 'Past the end, start again from the beginning (otherwise stop at the end). Closed splines always loop' }),
      param('align', 'int', 1, { options: PATH_ALIGN, tooltip: 'Turn the object to face where it is going' }),
      param('front', 'int', 0, { options: PATH_FRONT, tooltip: "Which of the object's own axes is its front (glTF models usually face +Z)" }),
      param('roll', 'float', 0, { min: -180, max: 180, ...deg, tooltip: 'Turn about the direction of travel (bank)' }),
      param('pathOffset', 'vec3', [0, 0, 0], { min: -5, max: 5, label: 'offset', tooltip: 'Move beside the path: right, up, forward, relative to the direction of travel' }),
      param('visible', 'float', 1, { toggle: true }),
    ],
  },
  fracture: {
    type: 'fracture',
    label: 'Fracture',
    category: '3d',
    inputs: { object: { type: 'object' } },
    outputs: { object: 'object' },
    params: [
      param('pieces', 'int', 24, { min: 2, max: 200, step: 1, header: 'Fracture', tooltip: 'Number of Voronoi cells used to cut the source meshes' }),
      param('seed', 'int', 1, { min: 0, max: 999, step: 1 }),
      param('explode', 'float', 0, { min: 0, max: 1, tooltip: 'Fly the pieces apart (without physics). Keyframe it from 0 to 1' }),
      param('distance', 'float', 2, { min: 0, max: 20, tooltip: 'How far the pieces fly at explode 1' }),
      param('tumble', 'float', 180, { min: 0, max: 1440, ...deg, tooltip: 'How far they turn at explode 1' }),
      param('gap', 'float', 0, { min: 0, max: 0.9, tooltip: 'Shrink each piece, showing the cracks' }),
      param('innerColor', 'vec3', [0.9, 0.5, 0.2], { color: true, label: 'inside colour', tooltip: 'Colour of the cut faces' }),
      param('innerGlow', 'float', 0, { min: 0, max: 20, label: 'inside glow', tooltip: 'Glowing cracks (works with Bloom)' }),
      ...transform(),
      param('color', 'vec3', [0.8, 0.8, 0.85], { color: true, header: 'Material' }),
      param('metalness', 'float', 0.3, { min: 0, max: 1 }),
      param('roughness', 'float', 0.4, { min: 0, max: 1 }),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      matte(),
      ...physics(),
    ],
  },
  cloth: {
    type: 'cloth',
    label: 'Cloth',
    category: '3d',
    inputs: { fields: { type: 'field', multi: true }, image: { type: 'image' } },
    outputs: { object: 'object' },
    params: [
      param('clothSize', 'vec2', [2, 2], { min: 0.1, max: 20, header: 'Cloth', label: 'size', tooltip: 'Width and height of the cloth (before the transform)' }),
      param('resolution', 'int', 24, { min: 4, max: 64, step: 1, tooltip: 'Points along each side (more = finer folds, slower)' }),
      param('pin', 'int', 0, { options: PIN_MODES, tooltip: 'Which points hold on. Pinned points follow the transform: keyframe the position to drag the cloth' }),
      param('stiffness', 'float', 1, { min: 0, max: 1, tooltip: 'How much it resists stretching (lower = rubbery)' }),
      param('bend', 'float', 0.2, { min: 0, max: 1, tooltip: 'How much it resists folding (higher = stiffer, like card)' }),
      param('damping', 'float', 0.5, { min: 0, max: 10, tooltip: 'Air resistance: higher calms the motion' }),
      param('gravity', 'vec3', [0, -9.8, 0], { min: -30, max: 30 }),
      param('wind', 'vec3', [0, 0, 0], { min: -30, max: 30, header: 'Wind' }),
      param('turbulence', 'float', 0, { min: 0, max: 3, tooltip: 'Gusts: the wind varies through space and time' }),
      param('floor', 'float', 0, { toggle: true, header: 'Collision' }),
      param('floorY', 'float', -1, { min: -10, max: 10, label: 'floor height' }),
      param('sphere', 'vec3', [0, 0, 0], { min: -10, max: 10, label: 'sphere centre', tooltip: 'A ball the cloth drapes over (world space)' }),
      param('sphereRadius', 'float', 0, { min: 0, max: 10, label: 'sphere radius', tooltip: '0 = no ball' }),
      param('friction', 'float', 0.8, { min: 0, max: 1, tooltip: 'How much the floor and the ball stop it sliding' }),
      param('substeps', 'int', 8, { min: 1, max: 32, step: 1, tooltip: 'Solver steps per frame (more = stiffer and steadier, slower)' }),
      ...transform([0, 1, 0]),
      param('color', 'vec3', [0.8, 0.15, 0.2], { color: true, header: 'Material' }),
      param('metalness', 'float', 0, { min: 0, max: 1 }),
      param('roughness', 'float', 0.8, { min: 0, max: 1 }),
      mirrorParam(),
      param('emissive', 'vec3', [0.4, 0.2, 1], { color: true }),
      param('emissiveIntensity', 'float', 0, { min: 0, max: 20, label: 'glow' }),
      ...shading(),
      ...renderStyle(),
      matte(),
      ...imageMap(),
      param('faces', 'int', 2, { options: FACES, tooltip: 'Backface culling: which sides of each triangle are drawn' }),
    ],
  },
  field: {
    type: 'field',
    label: 'Field',
    category: '3d',
    // object: Object shape takes the shape of this object (it needn't be drawn)
    inputs: { object: { type: 'object' } },
    outputs: { field: 'field' },
    params: fieldParams(),
  },
  light: {
    type: 'light',
    label: 'Light',
    category: '3d',
    inputs: {},
    outputs: { object: 'object' },
    params: [
      param('lightType', 'int', 0, { options: LIGHT_TYPES, label: 'type' }),
      param('color', 'vec3', [1, 0.95, 0.9], { color: true }),
      param('intensity', 'float', 2, { min: 0, max: 50 }),
      param('position', 'vec3', [3, 5, 4], { min: -20, max: 20, header: 'Placement' }),
      param('target', 'vec3', [0, 0, 0], { min: -20, max: 20 }),
      param('distance', 'float', 0, { min: 0, max: 100, tooltip: 'Point/spot range (0 = infinite)' }),
      param('angle', 'float', 30, { min: 1, max: 90, ...deg, tooltip: 'Spot cone angle' }),
      param('groundColor', 'vec3', [0.1, 0.08, 0.15], { color: true, tooltip: 'Hemisphere light ground colour' }),
    ],
  },
  text2d: {
    type: 'text2d',
    label: 'Text',
    category: 'effect',
    inputs: { image: { type: 'image' } },
    outputs: { image: 'image' },
    primaryInput: 'image',
    params: [
      param('position', 'vec2', [0.5, 0.5], { min: 0, max: 1, header: 'Placement', tooltip: 'Where the text sits (0..1 of the screen; 0,0 = bottom left). Align decides which part of the text is there' }),
      param('size', 'float', 0.12, { min: 0.01, max: 1, tooltip: 'Font size as a part of the screen height (capitals are a bit smaller than this)' }),
      param('rotation', 'float', 0, { min: -180, max: 180, ...deg }),
      param('align', 'int', 1, { options: ['Left', 'Centre', 'Right'] }),
      param('tracking', 'float', 0, { min: -0.3, max: 2, header: 'Letters', label: 'letter spacing', tooltip: 'Extra space between letters, in text heights' }),
      param('lineHeight', 'float', 1.2, { min: 0.5, max: 3, label: 'line spacing' }),
      param('crisp', 'float', 0, { toggle: true, label: 'crisp pixels', tooltip: 'Hard pixel edges, no smoothing: for pixel fonts, blown up big' }),
      param('color', 'vec3', [1, 1, 1], { color: true, header: 'Look', label: 'colour', tooltip: 'Colour at the top of each line' }),
      param('colorBottom', 'vec3', [1, 1, 1], { color: true, label: 'bottom colour', tooltip: 'Colour at the bottom of each line (the same as colour = no gradient)' }),
      param('opacity', 'float', 1, { min: 0, max: 1 }),
      param('transparentBackground', 'float', 0, { toggle: true, label: 'Transparent Background', tooltip: 'With no image connected, output only the title, outline and shadow. Use Alpha Over on the clip.' }),
      param('outline', 'float', 0, { min: 0, max: 0.2, tooltip: 'Outline width, in text heights' }),
      param('outlineColor', 'vec3', [0, 0, 0], { color: true, label: 'outline colour' }),
      param('shadow', 'vec2', [0, 0], { min: -0.5, max: 0.5, tooltip: 'Drop shadow offset (x, y), in text heights. 0, 0 = none' }),
      param('shadowColor', 'vec3', [0, 0, 0], { color: true, label: 'shadow colour' }),
      param('reveal', 'float', 1, { min: 0, max: 1, header: 'Animation', tooltip: 'Typewriter: how much of the text shows (keyframe it from 0 to 1)' }),
      param('typeRate', 'float', 0, { min: 0, max: 60, unit: '/s', label: 'type speed', tooltip: 'Above 0: type the text on by itself, this many letters a second (instead of reveal)' }),
      param('typeDelay', 'float', 0, { min: 0, max: 30, unit: 's', sceneTime: true, label: 'type delay', tooltip: 'Seconds into the clip before typing starts' }),
      param('blink', 'float', 0, { min: 0, max: 10, unit: 'Hz', tooltip: 'Flash on and off this many times a second (0 = steady)' }),
    ],
  },
  scroller: {
    type: 'scroller',
    label: 'Scroller',
    category: 'effect',
    inputs: { image: { type: 'image' } },
    outputs: { image: 'image' },
    primaryInput: 'image',
    params: [
      param('speed', 'float', 0.3, { min: -2, max: 2, header: 'Scroll', tooltip: 'Screen widths per second (negative scrolls right)' }),
      param('delay', 'float', 0, { min: 0, max: 30, unit: 's', sceneTime: true, tooltip: 'Seconds into the clip before the text enters' }),
      param('loop', 'float', 1, { toggle: true }),
      param('gap', 'float', 0.5, { min: 0, max: 3, tooltip: 'Space between repeats, in screen widths' }),
      param('fadeIn', 'float', 0, { min: 0, max: 0.5, label: 'fade in', tooltip: 'Fade the letters in where they enter: the screen edge on a line, the end of the arc on a circle (fraction of the path)' }),
      param('fadeOut', 'float', 0, { min: 0, max: 0.5, label: 'fade out', tooltip: 'Fade the letters out where they leave (fraction of the path)' }),
      param('y', 'float', 0.5, { min: 0, max: 1, header: 'Placement', tooltip: 'Vertical position (0 bottom, 1 top). Line path only' }),
      param('size', 'float', 0.14, { min: 0.02, max: 0.6, tooltip: 'Text height as a fraction of the screen' }),
      param('path', 'int', 0, { options: ['Line', 'Circle'], header: 'Path', tooltip: 'Line: the classic scroller across the screen. Circle: the text runs round a ring (or an arc of one)' }),
      param('center', 'vec2', [0.5, 0.5], { min: 0, max: 1, label: 'centre', tooltip: 'Centre of the circle (0..1 of the screen; 0,0 = bottom left)' }),
      param('radius', 'float', 0.3, { min: 0.02, max: 2, tooltip: 'Radius of the circle, as a fraction of the screen height (the middle of the letters sits on it)' }),
      param('arc', 'float', 360, { min: 5, max: 360, ...deg, tooltip: 'How much of the ring shows text: 360 = all round, 180 = a half circle' }),
      param('arcAt', 'float', 90, { min: -360, max: 360, ...deg, label: 'arc position', tooltip: 'Where the middle of the arc is: 90 = top, -90 = bottom, 0 = right. Animate it to swing the arc round' }),
      param('facing', 'int', 0, { options: ['Outward (read on the top)', 'Inward (read on the bottom)'], tooltip: 'Outward: letters stand on the ring and read clockwise. Inward: they hang inside it and read anticlockwise' }),
      param('squash', 'float', 1, { min: 0.1, max: 1, tooltip: 'Flatten the circle into an ellipse, like a ring seen at an angle' }),
      param('waveShape', 'int', 0, { options: ['Sine (per column)', 'Bounce (whole line)'], header: 'Wave' }),
      param('waveAmp', 'float', 0.6, { min: 0, max: 3, label: 'amplitude', tooltip: '0 = straight scroller' }),
      param('waveFreq', 'float', 1.5, { min: 0, max: 10, label: 'frequency', tooltip: 'Waves across the screen' }),
      param('waveSpeed', 'float', 3, { min: -20, max: 20, label: 'wave speed' }),
      param('colorTop', 'vec3', [1, 1, 1], { color: true, header: 'Look', label: 'top colour' }),
      param('colorBottom', 'vec3', [1, 0.45, 0.1], { color: true, label: 'bottom colour' }),
      param('rainbow', 'float', 0, { min: 0, max: 1, tooltip: 'Mix in cycling rainbow colours' }),
      param('outline', 'float', 0.03, { min: 0, max: 0.15 }),
      param('outlineColor', 'vec3', [0, 0, 0], { color: true, label: 'outline colour' }),
      param('shadow', 'float', 0.06, { min: 0, max: 0.3, tooltip: 'Drop shadow offset' }),
      param('shadowColor', 'vec3', [0, 0, 0], { color: true, label: 'shadow colour' }),
      param('mirror', 'float', 0, { min: 0, max: 1, tooltip: 'Water-style reflection under the text' }),
      param('mirrorOffset', 'float', 0.62, { min: -1, max: 4, label: 'mirror offset', tooltip: 'Where the water line is, in text heights below the middle of the text. Raise it when a big wave dips the letters into their reflection' }),
      param('mirrorFade', 'float', 1.2, { min: 0.1, max: 5, label: 'mirror fade', tooltip: 'How far down the reflection reaches before it fades out (text heights)' }),
      param('opacity', 'float', 1, { min: 0, max: 1 }),
    ],
  },
  bloom: {
    type: 'bloom',
    label: 'Bloom',
    category: 'effect',
    // emission: glow only from this image (a Render 3D's emission output) instead of the bright parts of the input
    inputs: { image: { type: 'image' }, emission: { type: 'image' } },
    outputs: { image: 'image' },
    primaryInput: 'image',
    params: [
      param('threshold', 'float', 0.6, { min: 0, max: 1.5 }),
      param('strength', 'float', 0.8, { min: 0, max: 4 }),
      param('radius', 'float', 0.6, { min: 0, max: 1 }),
      param('tint', 'vec3', [1, 1, 1], { color: true }),
    ],
  },
  retro: {
    type: 'retro',
    label: 'Retro machine',
    category: 'effect',
    inputs: { image: { type: 'image' } },
    outputs: { image: 'image' },
    primaryInput: 'image',
    params: [
      param('machine', 'int', 0, { options: MACHINE_NAMES, header: 'Machine', tooltip: "The computer to imitate: its resolution and pixel shape, its colours, and its colour-cell limits (attribute clash)" }),
      param('colours', 'int', 0, { min: 0, max: 256, step: 1, tooltip: 'Machines that pick their colours: use fewer than the machine allows (0 = as many as it allows)' }),
      param('background', 'int', 0, { options: ['Most common colour', ...C64_NAMES], tooltip: 'C64 multicolour: the background colour every cell shares' }),
      param('ditherSize', 'int', 2, { options: ['None', 'Ordered 2×2', 'Ordered 4×4', 'Ordered 8×8'], header: 'Dither', label: 'pattern', tooltip: 'Mix neighbouring colours in a pattern to fake the ones the machine lacks' }),
      param('ditherAmount', 'float', 0.6, { min: 0, max: 2, label: 'amount' }),
      param('brightness', 'float', 0, { min: -1, max: 1, header: 'Picture', tooltip: 'Before the colours are reduced' }),
      param('contrast', 'float', 1, { min: 0, max: 3 }),
      param('saturation', 'float', 1.2, { min: 0, max: 3 }),
      param('fit', 'int', 1, { options: ['Fill the frame', 'Machine screen shape', 'Machine screen with border'], header: 'Screen', tooltip: 'Fill the frame stretches the pixels. The machine shapes keep its 4:3 screen, cropping the picture to fit, pillarboxed' }),
      param('borderColor', 'vec3', [0, 0, 0], { color: true, label: 'border colour' }),
      param('amount', 'float', 1, { min: 0, max: 1, tooltip: 'Mix with the original' }),
      param('customSize', 'vec2', [320, 200], { min: 8, max: 1920, step: 1, header: 'Custom machine', label: 'size' }),
      param('customColours', 'int', 16, { min: 2, max: 256, step: 1, label: 'colours' }),
      param('customBits', 'int', 4, { min: 1, max: 8, step: 1, label: 'bits per channel', tooltip: '1 = 8 colours to choose from, 3 = 512 (Atari ST), 4 = 4096 (Amiga), 8 = all' }),
    ],
  },
  pixelsort: {
    type: 'pixelsort',
    label: 'Pixel sort',
    category: 'effect',
    inputs: { image: { type: 'image' }, mask: { type: 'image' } },
    outputs: { image: 'image' },
    primaryInput: 'image',
    params: [
      param('lo', 'float', 0.25, { min: 0, max: 1, header: 'Which pixels', label: 'low', tooltip: 'Pixels with brightness between low and high are sorted; the rest stay put and split the runs' }),
      param('hi', 'float', 0.85, { min: 0, max: 1, label: 'high' }),
      param('invert', 'float', 0, { toggle: true, tooltip: 'Sort the pixels outside the range instead. A wired mask (white = sort) narrows it further' }),
      param('maxLength', 'float', 400, { min: 0, max: 2000, label: 'max length', tooltip: 'Cut runs longer than this (pixels at 1080p); 0 = no limit' }),
      param('randomness', 'float', 0.5, { min: 0, max: 1, tooltip: 'Vary the cut points and lengths from row to row' }),
      param('sortBy', 'int', 0, { options: ['Brightness', 'Hue', 'Saturation', 'Red', 'Green', 'Blue'], header: 'Sorting', label: 'sort by' }),
      param('direction', 'int', 0, { options: ['Horizontal (rows)', 'Vertical (columns)'] }),
      param('reverse', 'float', 0, { toggle: true, tooltip: 'Bright to dark instead of dark to bright (left to right, or bottom to top)' }),
      param('progress', 'float', 1, { min: 0, max: 1, tooltip: 'Stop the sort part-way: below 1 gives half-sorted, blocky glitches' }),
      param('amount', 'float', 1, { min: 0, max: 1, tooltip: 'Mix with the original' }),
    ],
  },
  video: {
    type: 'video',
    label: 'Video',
    category: 'audio',
    inputs: {},
    outputs: {},
    params: [
      param('fade', 'float', 0, { min: 0, max: 1, header: 'Master fade', tooltip: 'Fade the whole picture to the fade colour (keyframe it for fade in/out, or modulate for strobes)' }),
      param('fadeColor', 'vec3', [0, 0, 0], { color: true, label: 'fade colour' }),
    ],
  },
  audio: {
    type: 'audio',
    label: 'Audio',
    category: 'audio',
    inputs: {},
    outputs: {},
    params: [
      param('volume', 'float', 1, { min: 0, max: 2, header: 'Mix', tooltip: 'Master volume' }),
      param('lowpass', 'float', 20000, { min: 40, max: 20000, log: true, unit: 'Hz', header: 'Filters', tooltip: 'Low-pass cutoff (20 kHz = off)' }),
      param('highpass', 'float', 20, { min: 20, max: 8000, log: true, unit: 'Hz', tooltip: 'High-pass cutoff (20 Hz = off)' }),
      param('resonance', 'float', 0.7, { min: 0.1, max: 18, tooltip: 'Filter Q' }),
    ],
  },
};

// signal nodes: control values, evaluated in TS (signals.ts); they drive params through modulators
for (const [type, params] of Object.entries(SIGNAL_PARAMS)) {
  NODE_TYPES[type] = {
    type,
    label: SIGNAL_LABELS[type],
    category: 'signal',
    inputs: type === 'sigMath' ? { a: { type: 'value' }, b: { type: 'value' } } : {},
    outputs: { value: 'value' },
    params,
  };
}

// ---------- 2D motion graphics (shape2d/): shapes -> Group / Duplicator -> Render 2D ----------
const px = { unit: 'px' };
const shape2dNode = (type: string, label: string, own: ParamSpec[], fill = true, stroke = false): NodeTypeDef => ({
  type,
  label,
  category: '2d',
  inputs: {},
  outputs: { shape: 'shape' },
  params: [...own, ...transform2d(), ...style2d(fill, stroke)],
});
Object.assign(NODE_TYPES, {
  render2d: {
    type: 'render2d',
    label: 'Render 2D',
    category: 'image',
    inputs: { shapes: { type: 'shape', multi: true }, background: { type: 'image' } },
    outputs: { image: 'image' },
    params: render2dParams(),
  },
  rect2d: shape2dNode('rect2d', 'Rectangle', [
    param('rectSize', 'vec2', [200, 200], { min: 0, max: 2000, ...px, header: 'Rectangle', label: 'size' }),
    param('cornerRadius', 'float', 0, { min: 0, max: 500, ...px, label: 'corner radius' }),
  ]),
  ellipse2d: shape2dNode('ellipse2d', 'Ellipse', [
    param('radius2', 'vec2', [100, 100], { min: 0, max: 1000, ...px, header: 'Ellipse', label: 'radius' }),
    param('startAngle', 'float', 0, { min: -360, max: 360, ...deg, label: 'start angle', tooltip: 'Less than a full turn makes a pie slice (or an arc band with a hole)' }),
    param('endAngle', 'float', 360, { min: -360, max: 720, ...deg, label: 'end angle' }),
    param('innerRadius', 'float', 0, { min: 0, max: 0.99, label: 'hole', tooltip: 'Size of the hole: a ring or donut' }),
  ]),
  polygon2d: shape2dNode('polygon2d', 'Polygon', [
    param('sides', 'int', 6, { min: 3, max: 64, step: 1, header: 'Polygon' }),
    param('polyRadius', 'float', 100, { min: 0, max: 1000, ...px, label: 'radius' }),
  ]),
  star2d: shape2dNode('star2d', 'Star', [
    param('points', 'int', 5, { min: 2, max: 64, step: 1, header: 'Star' }),
    param('outerRadius', 'float', 120, { min: 0, max: 1000, ...px, label: 'radius' }),
    param('innerRadius', 'float', 0.45, { min: 0, max: 1, label: 'inner radius', tooltip: 'Depth of the points, as a part of the radius' }),
  ]),
  line2d: shape2dNode('line2d', 'Line', [
    param('from', 'vec2', [-200, 0], { min: -1000, max: 1000, ...px, header: 'Line' }),
    param('to', 'vec2', [200, 0], { min: -1000, max: 1000, ...px }),
  ], false, true),
  path2d: {
    ...shape2dNode('path2d', 'Path', [
      param('closed', 'float', 0, { toggle: true, header: 'Path', tooltip: 'Join the last point back to the first. Closed paths can be filled' }),
      param('detail', 'float', 1.5, { min: 0.2, max: 6, tooltip: 'How finely the curves are drawn' }),
      param('unitScale', 'float', 100, { min: 1, max: 1000, ...px, header: 'Wired spline', label: 'pixels per unit', tooltip: "When a Spline is wired in (instead of drawing points): its x / y in reference pixels (its z is ignored)" }),
      param('samples', 'int', 128, { min: 2, max: 1024, step: 1, tooltip: 'Points along a wired spline' }),
    ], false, true),
    inputs: { spline: { type: 'spline' } },
  },
  textShape: shape2dNode('textShape', 'Text shape', [
    param('fontSize', 'float', 120, { min: 4, max: 1000, ...px, header: 'Text', label: 'font size' }),
    param('tracking', 'float', 0, { min: -0.2, max: 1, tooltip: 'Letter spacing (em)' }),
    param('lineHeight', 'float', 1.2, { min: 0.5, max: 3, label: 'line height' }),
    param('align', 'int', 1, { options: ['Left', 'Center', 'Right'] }),
    param('perLetter', 'float', 0, { toggle: true, label: 'per letter', tooltip: 'Every letter is its own shape around its own centre: wire it into a Group 2D with effectors to animate letters one by one' }),
  ]),
  group2d: {
    type: 'group2d',
    label: 'Group 2D',
    category: '2d',
    // effectors: act on each wired shape (or letter) around its own centre
    inputs: { shapes: { type: 'shape', multi: true }, effectors: { type: 'effector', multi: true } },
    outputs: { shape: 'shape' },
    params: [...transform2d(), param('opacity', 'float', 1, { min: 0, max: 1, header: 'Layer' })],
  },
  duplicator: {
    type: 'duplicator',
    label: 'Duplicator',
    category: '2d',
    // shapes: what is copied (several = picked per copy); path: for Along path / Inside shape / Shape corners
    inputs: { shapes: { type: 'shape', multi: true }, path: { type: 'shape', multi: true }, effectors: { type: 'effector', multi: true } },
    outputs: { shape: 'shape' },
    params: [...duplicatorParams(), ...transform2d(), param('opacity', 'float', 1, { min: 0, max: 1, header: 'Layer' })],
  },
} satisfies Record<string, NodeTypeDef>);

// shape modifiers (shape2d/modifiers.ts): shapes in, changed shapes out
const MODIFIER_LABELS: Record<string, string> = {
  trimPath: 'Trim path', roundCorners: 'Round corners', offsetPath: 'Offset path', outlineStroke: 'Outline stroke', boolean2d: 'Boolean', resample2d: 'Resample', warp2d: 'Warp',
};
for (const [type, params] of Object.entries(MODIFIER_PARAMS)) {
  const inputs: Record<string, PortDef> = { shapes: { type: 'shape', multi: true } };
  // a Boolean's result is one new shape in Render 2D space, placed by its own transform
  const own = type === 'boolean2d' ? [...transform2d(), param('opacity', 'float', 1, { min: 0, max: 1, header: 'Layer' })] : [];
  if (type === 'boolean2d') inputs.b = { type: 'shape', multi: true };
  NODE_TYPES[type] = { type, label: MODIFIER_LABELS[type], category: '2d', inputs, outputs: { shape: 'shape' }, params: [...params, ...own] };
}
// chains (shape2d/chains.ts)
NODE_TYPES.follow2d = {
  type: 'follow2d',
  label: 'Follow (chain)',
  category: '2d',
  // shapes: the links (several = taken in turn); leader: the shape they trail behind
  inputs: { shapes: { type: 'shape', multi: true }, leader: { type: 'shape' } },
  outputs: { shape: 'shape' },
  params: [...followParams(), ...transform2d(), param('opacity', 'float', 1, { min: 0, max: 1, header: 'Layer' })],
};
NODE_TYPES.connect2d = {
  type: 'connect2d',
  label: 'Connect',
  category: '2d',
  inputs: { shapes: { type: 'shape', multi: true } },
  outputs: { shape: 'shape' },
  params: [...connectParams(), ...transform2d(), ...style2d(false, true)],
};

// 2D physics (physics/sim2d.ts, shape2d/physicsNodes.ts)
NODE_TYPES.physics2d = {
  type: 'physics2d',
  label: 'Physics 2D',
  category: '2d',
  // shapes: the bodies; colliders: fixed (or animated) obstacles; fields push and pull
  inputs: { shapes: { type: 'shape', multi: true }, colliders: { type: 'shape', multi: true }, fields: { type: 'field', multi: true } },
  outputs: { shape: 'shape' },
  params: physics2dParams(),
};
NODE_TYPES.rope2d = {
  type: 'rope2d',
  label: 'Rope 2D',
  category: '2d',
  inputs: { shapes: { type: 'shape', multi: true } },
  outputs: { shape: 'shape' },
  params: [...ropeParams(), ...style2d(true, true).filter((s) => s.name !== 'visible')],
};
NODE_TYPES.pin2d = {
  type: 'pin2d',
  label: 'Pin 2D',
  category: '2d',
  inputs: { shapes: { type: 'shape', multi: true }, to: { type: 'shape' } },
  outputs: { shape: 'shape' },
  params: pinParams(),
};
NODE_TYPES.body2d = {
  type: 'body2d',
  label: 'Body 2D',
  category: '2d',
  inputs: { shapes: { type: 'shape', multi: true } },
  outputs: { shape: 'shape' },
  params: body2dParams(),
};

// effectors: per-copy animation wired into a Duplicator or Group 2D (shape2d/effectors.ts)
const EFFECTOR_LABELS: Record<string, string> = {
  effNoise: 'Noise effector', effOscillator: 'Oscillator', effRandom: 'Random effector', effStagger: 'Stagger', effStep: 'Steps',
  effLookAt: 'Look at', effSpring: 'Spring', effSpectrum: 'Spectrum effector', effBeat: 'Beat effector', effSignal: 'Signal effector',
};
for (const [type, own] of Object.entries(EFFECTOR_OWN)) {
  const inputs: Record<string, PortDef> = { falloff: { type: 'field' } };
  if (type === 'effSpring') inputs.effector = { type: 'effector' };
  if (type === 'effSignal') inputs.signal = { type: 'value' };
  NODE_TYPES[type] = { type, label: EFFECTOR_LABELS[type], category: '2d', inputs, outputs: { effector: 'effector' }, params: [...own, ...(type === 'effSpring' ? [] : effectorParams(EFFECTOR_DEFAULTS[type]))] };
}

/** Node types whose vertices can be deformed with GLSL (data.vertexCode). */
export const DEFORMABLE = new Set(['mesh', 'text', 'model', 'sweep', 'extrude2d', 'lathe', 'terrain', 'trail', 'morph', 'metaballs', 'cloth']);

/** The code a node exposes to the shader editor: fragment GLSL for shaders, vertex deform for 3D objects. */
export function nodeCode(node: GraphNode): { field: 'code' | 'vertexCode'; code: string } | null {
  if (node.type === 'shader') return { field: 'code', code: String(node.data.code ?? '') };
  if (DEFORMABLE.has(node.type)) return { field: 'vertexCode', code: String(node.data.vertexCode ?? '') };
  return null;
}

/** The animatable params of any node. */
export function paramSpecs(node: GraphNode): ParamSpec[] {
  if (node.type === 'shader') return shaderParamSpecs(String(node.data.code ?? ''));
  let base = NODE_TYPES[node.type]?.params ?? [];
  if (node.type === 'model') {
    // animation choices come from the loaded file
    const clips = Array.isArray(node.data.clipNames) ? node.data.clipNames : [];
    const motions = modelMotions(clips);
    const options = ['(none)', ...motions.map((motion) => motion.label)];
    base = base.map((p) => (p.name === 'animation' ? { ...p, options, max: options.length - 1 } : p));
    base = [...base, ...motions.flatMap(({ label, drive, progress }, i) => [
      param(drive, 'float', 0, {
        label: `Drive ${label}`, toggle: true, header: i === 0 ? 'Motion controls' : undefined,
        tooltip: 'Sample this clip at its progress value. Enabled motions take over from clock or manual-time playback.',
      }),
      param(progress, 'float', 0, {
        label, min: 0, max: 1, step: 0.01,
        tooltip: 'Clip progress. 0 is the first pose and 1 is the last pose. Keyframe or modulate this value to drive the motion.',
      }),
    ])];
  }
  if (node.type === 'path2d') {
    // anchor and in / out handles per point (data.pointCount), drawn with the pen tool in the viewport
    const n = pointCount(node);
    const pts: ParamSpec[] = [];
    for (let i = 0; i < n; i++) {
      const d = defaultPathPoint(i, n);
      pts.push(
        param(`pt${i + 1}`, 'vec2', d.a, { min: -1000, max: 1000, unit: 'px', label: `point ${i + 1}`, ...(i === 0 ? { header: 'Points' } : {}) }),
        param(`hin${i + 1}`, 'vec2', d.hin, { min: -500, max: 500, unit: 'px', label: 'in', tooltip: 'Handle towards the previous point, relative to the point' }),
        param(`hout${i + 1}`, 'vec2', d.hout, { min: -500, max: 500, unit: 'px', label: 'out', tooltip: 'Handle towards the next point, relative to the point' }),
      );
    }
    const at = base.findIndex((p) => p.name === 'unitScale');
    base = [...base.slice(0, at), ...pts, ...base.slice(at)];
  }
  if (node.type === 'spline') {
    // one point param per control point (data.pointCount), so every point can be keyframed
    const n = pointCount(node);
    const pts: ParamSpec[] = [];
    for (let i = 0; i < n; i++) pts.push(param(`p${i + 1}`, 'vec3', defaultSplinePoint(i, n), { min: -20, max: 20, label: `point ${i + 1}`, ...(i === 0 ? { header: 'Points' } : {}) }));
    base = [...pts, ...base];
  }
  if (DEFORMABLE.has(node.type)) {
    // exposed uniforms of the vertex deform code are params too
    const names = new Set(base.map((p) => p.name));
    // deform space sits right above the deform's own controls
    const space = base.filter((p) => p.name === 'deformSpace');
    base = [...base.filter((p) => p.name !== 'deformSpace'), ...space, ...parseUniforms(String(node.data.vertexCode ?? '')).filter((u) => !names.has(u.name))];
  }
  return base;
}

/** Make a node's stored values match its param specs, keeping existing values. */
export function syncParams(specs: ParamSpec[], params: ParamValues): ParamValues {
  const next: ParamValues = {};
  for (const u of specs) {
    const prev = params[u.name];
    next[u.name] = prev && prev.length === u.size ? prev : u.default.slice();
  }
  return next;
}

/** Make a shader node's params match the uniforms exposed in its code, keeping existing values. */
export function syncShaderParams(code: string, params: ParamValues): ParamValues {
  return syncParams(shaderParamSpecs(code), params);
}

/** A shader's params: its [expose] uniforms, plus time/mouse controls when it uses Shadertoy's iTime/iMouse. */
export function shaderParamSpecs(code: string): ParamSpec[] {
  const exposed = parseUniforms(code);
  return [...exposed, ...shadertoyParamSpecs(code, new Set(exposed.map((u) => u.name)))];
}

/** Default param values for a node type. */
export function defaultParams(type: string): ParamValues {
  return syncParams(NODE_TYPES[type]?.params ?? [], {});
}

/** Kahn topological sort; throws on cycles. */
export function topoSort(graph: Graph): GraphNode[] {
  const indeg = new Map<string, number>();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const n of graph.nodes) indeg.set(n.id, 0);
  for (const e of graph.edges) if (byId.has(e.from) && byId.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const queue = graph.nodes.filter((n) => indeg.get(n.id) === 0);
  const out: GraphNode[] = [];
  while (queue.length) {
    const n = queue.shift()!;
    out.push(n);
    for (const e of graph.edges) {
      if (e.from !== n.id || !byId.has(e.to)) continue;
      const d = indeg.get(e.to)! - 1;
      indeg.set(e.to, d);
      if (d === 0) queue.push(byId.get(e.to)!);
    }
  }
  if (out.length !== graph.nodes.length) throw new Error('Graph contains a cycle');
  return out;
}

export function inputEdges(graph: Graph, nodeId: string, port?: string): GraphEdge[] {
  return graph.edges.filter((e) => e.to === nodeId && (port === undefined || e.toPort === port));
}

export function nodeById(graph: Graph, id: string): GraphNode | undefined {
  return graph.nodes.find((n) => n.id === id);
}

/** The node whose image feeds the scene's Output node (falls back to the first shader node). */
/** Every node that contributes to the Output (walking all inputs upstream), sources first, Output excluded. */
export function liveNodes(graph: Graph): GraphNode[] {
  const out = graph.nodes.find((n) => n.type === 'output');
  if (!out) return [];
  const order: GraphNode[] = [];
  const seen = new Set<string>([out.id]);
  let frontier = [out.id];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const e of graph.edges) {
        if (e.to !== id || seen.has(e.from)) continue;
        const n = nodeById(graph, e.from);
        if (!n) continue;
        seen.add(n.id);
        order.push(n);
        next.push(n.id);
      }
    }
    frontier = next;
  }
  return order.reverse();
}

export function outputSource(graph: Graph): GraphNode | undefined {
  const out = graph.nodes.find((n) => n.type === 'output');
  if (out) {
    const edge = graph.edges.find((e) => e.to === out.id && e.toPort === 'image');
    const src = edge && nodeById(graph, edge.from);
    if (src) return src;
  }
  return graph.nodes.find((n) => n.type === 'shader');
}

/** Effects flow through this node (bloom, or a shader marked as an effect). */
export function isEffect(node: GraphNode): boolean {
  return NODE_TYPES[node.type]?.category === 'effect' || (node.type === 'shader' && typeof node.data.fx === 'string');
}

export function primaryInput(node: GraphNode): string | undefined {
  return NODE_TYPES[node.type]?.primaryInput;
}
