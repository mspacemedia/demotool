// Everything the library modal offers: scene presets, effects, node types, vertex deforms, plus the
// project's own scenes / images / models. Item ids use the same "kind:arg" form the old dropdowns used.
import type { ChannelBinding } from '../../engine/channels';
import { DEFORM_PRESETS } from '../../engine/deformPresets';
import { FX } from '../../engine/fx';
import type { Project } from '../../engine/project';
import { SHADER_PRESETS } from '../../engine/shaderLibrary';

export type LibTab = 'scenes' | 'effects' | 'nodes' | 'deform';

export const TAB_LABELS: Record<LibTab, string> = {
  scenes: 'Scenes & generators',
  effects: 'Effects',
  nodes: 'Nodes, 2D & 3D',
  deform: 'Vertex deform',
};

export type PreviewSpec =
  | { kind: 'shader'; code: string; channels?: ChannelBinding[] }
  | { kind: 'fx'; code: string }
  | { kind: 'deform'; code: string }
  | { kind: 'icon'; glyph: string; color: string };

export interface LibItem {
  /** "preset:plasma", "fx:blur", "type:mesh", "deform:wave", "scene:<id>", "image:<id>", "model:<id>" */
  id: string;
  tab: LibTab;
  group: string;
  label: string;
  description: string;
  preview: PreviewSpec;
}

/** Effect groups (same as the manual's list). */
const FX_GROUP: Record<string, string> = {
  bloom: 'Look', vignette: 'Look', grain: 'Look', outerglow: 'Look', film: 'Look', anamorphic: 'Look',
  grade: 'Colour', lut: 'Colour', duotone: 'Colour', levels: 'Colour', curves: 'Colour', invert: 'Colour', huesat: 'Colour', colourbalance: 'Colour',
  channelmixer: 'Colour', gradientmap: 'Colour', posterise: 'Colour', threshold: 'Colour', brightcontrast: 'Colour',
  kuwahara: 'Stylise', riso: 'Stylise',
  retro: 'Retro', crt: 'Retro', vhs: 'Retro', dither: 'Retro', halftone: 'Retro', ascii: 'Retro', pixelate: 'Retro',
  blur: 'Blur & sharpen', sharpen: 'Blur & sharpen', zoomblur: 'Blur & sharpen',
  glitch: 'Glitch & motion', rgbsplit: 'Glitch & motion', displace: 'Glitch & motion', trails: 'Glitch & motion', strobe: 'Glitch & motion', heathaze: 'Glitch & motion', pixelsort: 'Glitch & motion',
  slitscan: 'Time', timedisplace: 'Time', echo: 'Time', opticalflow: 'Time', datamosh: 'Time',
  kaleido: 'Geometry', mirror: 'Geometry', transform2d: 'Geometry', lens: 'Geometry', swirl: 'Geometry', polar: 'Geometry', godrays: 'Look', emboss: 'Stylise', sketch: 'Stylise',
  edges: 'Edges', morphology: 'Edges',
  scroller: 'Text', text2d: 'Text',
  merge: 'Compositing', transition: 'Compositing', lumakey: 'Compositing', blendmask: 'Compositing', silhouette: 'Compositing', displacemap: 'Compositing', chromakey: 'Compositing',
  dof: '3D passes', ssao: '3D passes', depthfog: '3D passes', velocityblur: '3D passes', objectmatte: '3D passes', bloomEmission: '3D passes',
};
/** Section order (groups not listed come last). */
export const GROUP_ORDER: string[] = ['Recent', 'Start', 'Basics', '2D', '2D modifiers', '2D chains', '2D physics', '2D effectors', '3D', 'Classic', 'Backdrop', 'Audio', 'Simulation', 'Look', 'Colour', 'Blur & sharpen', 'Glitch & motion', 'Time', '3D passes', 'Retro', 'Stylise', 'Geometry', 'Edges', 'Compositing', 'Text', 'Image', 'Signals', 'Other scenes'];

const FX_DESC: Record<string, string> = {
  scroller: 'Classic demo text scroller: sine waves, mirror, outline, circular path',
  text2d: 'Plain text over the picture: titles, credits, greetings. Pixel fonts built in, typewriter, outline, shadow',
  bloom: 'Glow around bright parts (multi-pass)',
  dof: 'Focus on a distance; nearer and farther blur into bokeh (needs a Render 3D)',
  ssao: 'Soft contact shadows in corners and creases (needs a Render 3D)',
  depthfog: 'Fog that thickens with distance and thins with height (needs a Render 3D)',
  velocityblur: 'Motion blur from how each object and the camera move (needs a Render 3D)',
  objectmatte: 'Cut out, mask or highlight 3D objects by their matte ID (needs a Render 3D)',
  bloomEmission: 'Glow only from emissive materials, particles and lines (needs a Render 3D)',
  sharpen: 'Crisper detail, or local contrast (clarity), without halos',
  kuwahara: 'Flat areas become brush strokes; edges stay sharp',
  pixelsort: 'Sorts runs of pixels by brightness or hue, the classic glitch-art streaks',
  retro: 'The picture as an Amiga, Atari ST, C64, Spectrum, CPC, MSX, PC or Game Boy would show it: resolution, palette, colour cells, dither',
  lut: 'Colour grade from a .cube or PNG lookup table (import it in Assets)',
  chromakey: 'Remove a green or blue screen, with spill removal',
  transition: 'Switch between two pictures (iChannel0 to iChannel1): wipe, iris, blinds, dissolve, pixelate, slide. Key the progress',
  lumakey: 'Dark (or bright) parts become see-through, for merging over other layers',
};
const FX_ICON: Record<string, [string, string]> = {
  dof: ['◎', '#7fd0ff'], ssao: ['◐', '#9aa7b8'], depthfog: ['≋', '#a9c3d6'], velocityblur: ['➠', '#ffb36a'], objectmatte: ['◧', '#8be0a8'], bloomEmission: ['✺', '#ffd36a'],
  bloom: ['✺', '#ffd27a'],
  scroller: ['〜', '#7ad7ff'],
  text2d: ['Aa', '#ffffff'],
  lut: ['▦', '#ff9f6a'],
  pixelsort: ['▤', '#ff6ad5'],
  retro: ['▦', '#8bac0f'],
  slitscan: ['⧗', '#7affc8'],
  timedisplace: ['⧗', '#7affc8'],
  echo: ['≋', '#7affc8'],
  opticalflow: ['⇶', '#7affc8'],
  datamosh: ['▚', '#ff6ad5'],
};
/** Simulation presets need many steps from black, so a still preview can't show them: icons instead. */
const SIM_ICON: Record<string, [string, string]> = {
  reactiondiffusion: ['❋', '#6ad0ff'],
  lenia: ['✺', '#ffd27a'],
  fluid: ['≈', '#a86aff'],
};
/** Effects that read past frames or keep state get an icon (the previews draw one frame without history). */
const needsIcon = (code: string) => /(uHistory|historyAt)|#pragmas+simulate/.test(code);

/** First descriptive comment line of a shader, without boilerplate. */
export function describeCode(code: string): string {
  for (const raw of code.split('\n')) {
    const m = /^\s*\/\/\s*(.+)$/.exec(raw);
    if (!m) continue;
    let s = m[1].trim();
    if (/^Effect: input image on iChannel0/.test(s) || /^Available:/.test(s) || /^\[expose/.test(s)) continue;
    const dm = /^Vertex deform: (.+?)\. p = /.exec(s);
    if (dm) s = dm[1];
    else if (/^Vertex deform: p = /.test(s)) continue;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return '';
}

/** "Merge layers (stack up to 4 images)" -> label + description */
function splitLabel(label: string): [string, string] {
  const m = /^(.*?)\s*\((.+)\)$/.exec(label);
  return m ? [m[1], m[2].charAt(0).toUpperCase() + m[2].slice(1)] : [label, ''];
}

const NODE_ICON = { image: '#6aa8ff', d3: '#ffb35c', d2: '#f08a4b', signal: '#e0c341' };

export function buildCatalog(project: Project, currentSceneId: string | null): LibItem[] {
  const items: LibItem[] = [];
  // scenes / generators
  items.push({ id: 'preset:', tab: 'scenes', group: 'Start', label: 'Blank shader', description: 'An empty Shadertoy-style shader to write your own', preview: { kind: 'icon', glyph: '{ }', color: '#9aa0b4' } });
  for (const p of SHADER_PRESETS)
    items.push({
      id: `preset:${p.key}`,
      tab: 'scenes',
      group: p.category,
      label: p.label,
      description: describeCode(p.code),
      preview: needsIcon(p.code) ? { kind: 'icon', glyph: (SIM_ICON[p.key] ?? ['∿'])[0], color: (SIM_ICON[p.key] ?? ['', '#6ad0ff'])[1] } : { kind: 'shader', code: p.code, channels: p.channels },
    });
  // effects
  for (const f of FX) {
    const [label, paren] = splitLabel(f.label);
    const icon = FX_ICON[f.key] ?? ['✦', '#c9b8ff'];
    items.push({
      id: `fx:${f.key}`,
      tab: 'effects',
      group: FX_GROUP[f.key] ?? 'Other',
      label,
      description: FX_DESC[f.key] ?? (paren || (f.code ? describeCode(f.code) : '')),
      preview: f.code && !FX_ICON[f.key] && !needsIcon(f.code) ? { kind: 'fx', code: f.code } : { kind: 'icon', glyph: icon[0], color: icon[1] },
    });
  }
  // node types
  const node = (id: string, group: string, label: string, description: string, glyph: string, color: string) =>
    items.push({ id, tab: 'nodes', group, label, description, preview: { kind: 'icon', glyph, color } });
  node('type:shader', 'Image', 'Shader', 'Fragment shader (Shadertoy-compatible), blank', '{ }', NODE_ICON.image);
  node('type:render3d', 'Image', 'Render 3D', 'Renders the 3D objects and camera wired into it', '◆', NODE_ICON.image);
  node('image:', 'Image', 'Image', 'A picture from the Assets panel (pick it in the Inspector)', '▣', NODE_ICON.image);
  for (const a of project.assets.filter((x) => x.kind === 'image')) node(`image:${a.id}`, 'Image', a.name.replace(/\.[^.]+$/, ''), 'Image asset', '▣', NODE_ICON.image);
  node('type:render2d', 'Image', 'Render 2D', 'Draws the 2D shapes wired into it (motion graphics): pan, zoom, background', '◇', NODE_ICON.image);
  node('type:rect2d', '2D', 'Rectangle', 'A box with rounded corners; fill, gradient, stroke and dashes', '▭', NODE_ICON.d2);
  node('type:ellipse2d', '2D', 'Ellipse', 'Circle, ellipse, ring, pie slice or arc band', '◯', NODE_ICON.d2);
  node('type:polygon2d', '2D', 'Polygon', 'Triangle, square, hexagon… any number of sides', '⬡', NODE_ICON.d2);
  node('type:star2d', '2D', 'Star', 'A star with any number of points', '★', NODE_ICON.d2);
  node('type:line2d', '2D', 'Line', 'A straight line between two points', '╱', NODE_ICON.d2);
  node('type:path2d', '2D', 'Path', 'A Bezier path you draw with the pen tool (P in the viewport), or a wired Spline, as a line or filled shape', '✒', NODE_ICON.d2);
  node('type:textShape', '2D', 'Text shape', 'Text as vector outlines: fill, gradient, stroke; copy it with a Duplicator', 'A', NODE_ICON.d2);
  node('type:group2d', '2D', 'Group 2D', 'Move, turn, scale and fade several shapes together', '⧉', NODE_ICON.d2);
  node('type:duplicator', '2D', 'Duplicator', 'Copies of shapes on a grid, line, circle, path, random or inside a shape, with steps, jitter and a reveal', '⁂', NODE_ICON.d2);
  node('type:trimPath', '2D modifiers', 'Trim path', 'Draw an outline on (or off), run a line round it; letters one after another', '✂', NODE_ICON.d2);
  node('type:roundCorners', '2D modifiers', 'Round corners', 'Round every corner of the wired shapes', '◜', NODE_ICON.d2);
  node('type:offsetPath', '2D modifiers', 'Offset path', 'Grow or shrink outlines (bold text, inner shapes)', '◎', NODE_ICON.d2);
  node('type:outlineStroke', '2D modifiers', 'Outline stroke', 'The stroke as a filled shape (to cut, combine or offset it)', '▢', NODE_ICON.d2);
  node('type:boolean2d', '2D modifiers', 'Boolean', 'Union, subtract, intersect or exclude two sets of shapes', '◑', NODE_ICON.d2);
  node('type:resample2d', '2D modifiers', 'Resample', 'Evenly spaced points along outlines (low-poly look, or before a warp)', '⁘', NODE_ICON.d2);
  node('type:warp2d', '2D modifiers', 'Warp', 'Bend outlines with a travelling wave, noise, a twist or a bulge', '≋', NODE_ICON.d2);
  node('type:follow2d', '2D chains', 'Follow', 'Links that trail behind an animated leader shape: snakes, tentacles, comet tails', '⋯', NODE_ICON.d2);
  node('type:connect2d', '2D chains', 'Connect', 'Lines through shapes: one line in order, a plexus between neighbours, or rays to a point', '⋰', NODE_ICON.d2);
  node('type:physics2d', '2D physics', 'Physics 2D', 'Shapes wired in fall, bounce and collide; walls, gravity, fields and beat kicks', '⤓', NODE_ICON.d2);
  node('type:rope2d', '2D physics', 'Rope 2D', 'A chain of linked bodies pinned at its ends: ropes, chains, bridges, garlands', '⛓', NODE_ICON.d2);
  node('type:body2d', '2D physics', 'Body 2D', 'Give the shapes wired through it their own bounce, friction, weight and start motion in a Physics 2D node', '⚖', NODE_ICON.d2);
  node('type:pin2d', '2D physics', 'Pin 2D', 'Pin shapes to the world or to each other with a pin, spring or rope', '📌', NODE_ICON.d2);
  node('type:effStagger', '2D effectors', 'Stagger', 'Copies arrive one after another: fly in, grow, fade in (and out again), in any order, with overshoot or bounce', '⋰', NODE_ICON.d2);
  node('type:effNoise', '2D effectors', 'Noise', 'Smooth random wander of position, turn, scale or colour, by position or copy number', '≈', NODE_ICON.d2);
  node('type:effOscillator', '2D effectors', 'Oscillator', 'A wave running along the copies: sine, triangle, saw or square, or circles', '∿', NODE_ICON.d2);
  node('type:effRandom', '2D effectors', 'Random', 'A random value per copy, fixed or changing smoothly over time', '⚄', NODE_ICON.d2);
  node('type:effStep', '2D effectors', 'Steps', 'Up to four values taken in turn by the copies (every other one bigger, a pattern that walks)', '▚', NODE_ICON.d2);
  node('type:effLookAt', '2D effectors', 'Look at', 'Every copy turns towards a point', '➹', NODE_ICON.d2);
  node('type:effSpring', '2D effectors', 'Spring', 'Wrap another effector: its motion lags, overshoots and wobbles like a spring', '⌇', NODE_ICON.d2);
  node('type:effSpectrum', '2D effectors', 'Spectrum', 'Each copy follows a frequency band of the music: an equaliser from any shape', '▁▃▇', NODE_ICON.d2);
  node('type:effBeat', '2D effectors', 'Beat', 'A kick on every beat or bar that ripples along the copies', '♩', NODE_ICON.d2);
  node('type:effSignal', '2D effectors', 'Signal', 'Any signal node (LFO, envelope, MIDI…) drives the copies, with an echo along them', '⇢', NODE_ICON.d2);
  node('type:camera', '3D', 'Camera', 'Position, target, lens and handheld shake', '⌖', NODE_ICON.d3);
  node('type:mesh', '3D', 'Mesh', 'Box, sphere, torus, torus knot and other shapes', '⬢', NODE_ICON.d3);
  node('type:text', '3D', '3D Text', 'Extruded letters with bevel, typewriter and wave', 'T', NODE_ICON.d3);
  node('type:light', '3D', 'Light', 'Directional, point, spot, ambient or hemisphere', '☀', NODE_ICON.d3);
  node('type:array', '3D', 'Array', 'Copies of an object: line, grid, circle, spiral…', '⁂', NODE_ICON.d3);
  node('type:particles', '3D', 'Particles', 'Emitter with gravity, turbulence and beat bursts', '✶', NODE_ICON.d3);
  node('type:spline', '3D', 'Spline', 'A path through points: for Sweep, Lathe, camera flights and Follow path, or drawn as a glowing line. Select it to edit its points in the viewport', '∿', NODE_ICON.d3);
  node('type:extrude2d', '3D', 'Extrude 2D', 'Makes 2D shapes (Path, Text shape, Duplicator…) solid 3D objects: wire a 2D node into it', '⬓', NODE_ICON.d3);
  node('type:followPath', '3D', 'Follow path', 'Moves an object along a Spline, facing where it goes: wraps the selected object', '⤳', NODE_ICON.d3);
  node('type:sweep', '3D', 'Sweep', 'A tube, ribbon or bar along a spline: twist, taper, grow it along the path', '⌇', NODE_ICON.d3);
  node('type:lathe', '3D', 'Lathe', 'Vases, bowls and goblets: an outline turned around an axis', '⚱', NODE_ICON.d3);
  node('type:terrain', '3D', 'Terrain', 'Landscape from noise, a height image or the music (audio waterfall); scrolls for endless flights', '⛰', NODE_ICON.d3);
  node('type:trail', '3D', 'Trail', "A tube or ribbon following an object's path through the last seconds", '〰', NODE_ICON.d3);
  node('type:morph', '3D', 'Morph', "Blend one object's shape into another's", '⇋', NODE_ICON.d3);
  node('type:metaballs', '3D', 'Metaballs', 'Blobs that melt into each other and swell on the bass', '◍', NODE_ICON.d3);
  node('type:fracture', '3D', 'Fracture', 'Cut an object into pieces that fly apart or shatter with physics', '✸', NODE_ICON.d3);
  node('type:cloth', '3D', 'Cloth', 'A sheet that hangs, blows in the wind and drapes over a ball or the floor', '⚑', NODE_ICON.d3);
  node('type:field', '3D', 'Field', 'A shape that moves, turns, scales or colours Array copies and particles inside it, or pushes them (wire it into their fields input)', '◌', NODE_ICON.d3);
  // signals: control values that drive params (pick them in a param's ∿ modulator: Signal node)
  node('type:sigBand', 'Signals', 'Frequency band', 'Level of any Hz range of the music, with release', '▁▃▇', NODE_ICON.signal);
  node('type:sigEnvelope', 'Signals', 'Envelope', 'Attack, hold and decay on beats, bars, hits or a band threshold', '⋀', NODE_ICON.signal);
  node('type:sigSampleHold', 'Signals', 'Sample & hold', 'A new random value on every beat, bar or hit', '⊓⊔', NODE_ICON.signal);
  node('type:sigSequencer', 'Signals', 'Step sequencer', '16 steps, 4 lanes, locked to the beat grid', '▦', NODE_ICON.signal);
  node('type:sigEuclid', 'Signals', 'Euclidean rhythm', 'N pulses spread evenly over M steps, with rotation', '◔', NODE_ICON.signal);
  node('type:sigLfo', 'Signals', 'LFO', 'Sine, triangle, square, saw or random, in beats', '∿', NODE_ICON.signal);
  node('type:sigMath', 'Signals', 'Combine (math)', 'Add, multiply, max, mix… two signals', '±', NODE_ICON.signal);
  node('type:sigMidi', 'Signals', 'MIDI input', 'A knob, fader or key of a MIDI controller; record it to keys', '🎛', NODE_ICON.signal);
  node('type:sigOsc', 'Signals', 'OSC input', 'A value from TouchOSC, Max, Ableton… (needs the OSC bridge)', '⇄', NODE_ICON.signal);
  for (const a of project.assets.filter((x) => x.kind === 'model')) node(`model:${a.id}`, '3D', a.name.replace(/\.[^.]+$/, ''), 'Model asset', '⬟', NODE_ICON.d3);
  for (const s of project.scenes.filter((x) => x.id !== currentSceneId)) node(`scene:${s.id}`, 'Other scenes', s.name, "This scene's final picture, as an image input", '◐', NODE_ICON.image);
  // vertex deforms
  for (const d of DEFORM_PRESETS) items.push({ id: `deform:${d.key}`, tab: 'deform', group: 'Deform', label: d.label, description: describeCode(d.code), preview: { kind: 'deform', code: d.code } });
  return items;
}

export function matches(item: LibItem, query: string): boolean {
  if (!query) return true;
  const hay = `${item.label} ${item.description} ${item.group}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

const RECENT_KEY = 'demotool.libraryRecent';
export function recentIds(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}
export function pushRecent(id: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 16)));
  } catch {
    /* private mode */
  }
}
