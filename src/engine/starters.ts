// Starter projects for the start screen: small, built in code (no assets), each with notes on what to try.
import { setKey } from './curves';
import { connect, ensureRender3D, addObject, insertEffect, makeNode } from './graph/ops';
import { masterAudioNode, masterVideoNode, newId, paramPath, SCHEMA_VERSION, type Project, type Scene } from './project';
import { newShaderScene } from './templates';

export interface Starter {
  key: string;
  label: string;
  description: string;
  glyph: string;
  build: () => Project;
}

function project(title: string, notes: string, scenes: Scene[], duration: number): Project {
  return {
    version: SCHEMA_VERSION,
    meta: { title, author: '', notes },
    bpm: 120,
    beatOffset: 0,
    beatsPerBar: 4,
    duration,
    assets: [],
    audioClips: [],
    scenes,
    master: [masterAudioNode(), masterVideoNode()],
    timeline: { clips: scenes.map((s, i) => ({ id: newId('clip'), sceneId: s.id, start: (i * duration) / scenes.length, duration: duration / scenes.length, track: 0 })) },
    automation: {},
  };
}

/** Keys on one param component: [[t, v], ...] */
function keys(p: Project, scene: Scene, nodeId: string, param: string, pts: [number, number][], component = 0) {
  let c = undefined as Project['automation'][string] | undefined;
  for (const [t, v] of pts) c = setKey(c, t, v, 'smooth');
  if (c) p.automation[paramPath(scene.id, nodeId, param, component)] = c;
}

function shader2d(): Project {
  const scene = newShaderScene('Plasma', 'plasma');
  scene.name = 'Plasma';
  const fx = insertEffect(scene, 'vignette');
  fx.name = 'Vignette';
  const p = project(
    'My first shader',
    'A plasma shader with a vignette. Things to try: click the Plasma node and change its controls in the Inspector; ' +
      'the "scale" control is keyframed (◆), so scrub the timeline to see it change; edit the code in the Shader panel ' +
      'and watch it update live; add an effect with "+ Add effect" in the Outliner.',
    [scene],
    20,
  );
  const sh = scene.graph.nodes.find((n) => n.type === 'shader')!;
  keys(p, scene, sh.id, 'scale', [[0, 2], [10, 6], [20, 2]]);
  return p;
}

function scene3d(): Project {
  const scene: Scene = { id: newId('scene'), name: '3D scene', graph: { nodes: [makeNode('output')], edges: [] } };
  const r3d = ensureRender3D(scene);
  const out = scene.graph.nodes.find((n) => n.type === 'output')!;
  connect(scene, r3d.id, 'image', out.id, 'image');
  r3d.params.background = [0.01, 0.01, 0.03];
  r3d.params.environment = [0.35];
  const cam = scene.graph.nodes.find((n) => n.type === 'camera')!;
  cam.params.position = [0, 1.1, 4.2];
  const knot = addObject(scene, 'mesh', {}, 'Knot');
  knot.params.shape = [3];
  knot.params.position = [0, 0.3, 0];
  knot.params.color = [0.95, 0.3, 0.12];
  knot.params.metalness = [0.7];
  knot.params.roughness = [0.25];
  knot.params.rimAmount = [1.2];
  knot.params.rimColor = [0.25, 0.55, 1];
  const floor = addObject(scene, 'mesh', {}, 'Floor');
  floor.params.shape = [5];
  floor.params.rotation = [-90, 0, 0];
  floor.params.position = [0, -1.1, 0];
  floor.params.size = [12];
  floor.params.color = [0.03, 0.03, 0.05];
  floor.params.metalness = [0.2];
  floor.params.roughness = [0.15];
  floor.params.mirror = [0.7];
  floor.data.vertexCode = '';
  insertEffect(scene, 'bloom');
  const p = project(
    'My first 3D scene',
    'A torus knot with a rim light over a mirror floor, with Bloom. Things to try: select the Knot in the Outliner and ' +
      'change its Shading (Flat colour, Toon…); drag it with the gizmo in the Viewport (G / R / S); its rotation is keyframed, ' +
      'so scrub the timeline; open "Vertex deform" in the Inspector for a wobble; add objects with Shift+A in the Viewport.',
    [scene],
    16,
  );
  keys(p, scene, knot.id, 'rotation', [[0, 0], [16, 360]], 1);
  return p;
}

function musicSynced(): Project {
  const scene = newShaderScene('Tiles', 'tiles');
  scene.name = 'Beat tiles';
  const sh = scene.graph.nodes.find((n) => n.type === 'shader')!;
  sh.params.beatFlash = [1];
  sh.params.count = [10];
  const p = project(
    'Music-synced',
    'Load a track with "♫ Load music" in the toolbar: the tempo is detected and the tiles flash on the beat. The tile size ' +
      'is driven by the bass through a modulator (∿ next to the control in the Inspector). Try adding ∿ modulators to other ' +
      'controls: beat pulse, bar pulse, an LFO, or a frequency band.',
    [scene],
    30,
  );
  p.modulators = { [paramPath(scene.id, sh.id, 'count')]: { source: 'bass', amount: -4 } };
  return p;
}

function retro(): Project {
  const scene = newShaderScene('Copper bars', 'copper');
  scene.name = 'Old school';
  const scroller = insertEffect(scene, 'scroller');
  scroller.data.text = 'WELCOME TO DEMOTOOL!   THIS IS A RETRO STARTER: COPPER BARS, A SINE SCROLLER AND AN AMIGA SCREEN...   EDIT THIS TEXT IN THE INSPECTOR!   ';
  insertEffect(scene, 'retro');
  return project(
    'Old-school intro',
    'Copper bars and a sine scroller, shown as an Amiga would show them (Retro machine effect). Things to try: change the ' +
      'scroller text in the Inspector; pick another machine (C64, Spectrum, Atari ST, Game Boy…) on the Retro machine effect; ' +
      'add a Basics > Tiles or Pattern scene behind it.',
    [scene],
    30,
  );
}

export const STARTERS: Starter[] = [
  { key: 'shader2d', label: '2D shader', description: 'A plasma shader with a keyframed control and a vignette', glyph: '{ }', build: shader2d },
  { key: 'scene3d', label: '3D scene', description: 'A knot with rim light over a mirror floor, bloom and a keyframed spin', glyph: '◆', build: scene3d },
  { key: 'music', label: 'Music-synced', description: 'Tiles that flash on the beat and pulse with the bass: load a track', glyph: '♫', build: musicSynced },
  { key: 'retro', label: 'Old-school intro', description: 'Copper bars, a sine scroller and an Amiga screen', glyph: '▦', build: retro },
];
