// Starter projects for the start screen: small, built in code (no assets), each with notes on what to try.
import { setKey } from './curves';
import { connect, ensureRender2D, ensureRender3D, addObject, insertEffect, makeNode } from './graph/ops';
import { masterAudioNode, masterVideoNode, newId, paramPath, SCHEMA_VERSION, type GraphNode, type Project, type Scene } from './project';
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

/** An empty scene with a Render 2D as its picture, and a helper that adds a node with some params. */
function scene2d(name: string, background: number[]) {
  const scene: Scene = { id: newId('scene'), name, graph: { nodes: [makeNode('output')], edges: [] } };
  const r2d = ensureRender2D(scene);
  connect(scene, r2d.id, 'image', scene.graph.nodes.find((n) => n.type === 'output')!.id, 'image');
  r2d.params.background = background;
  const add = (type: string, params: Record<string, number[]> = {}, opts: { name?: string; data?: Record<string, unknown> } = {}): GraphNode => {
    const n = makeNode(type, opts);
    Object.assign(n.params, params);
    scene.graph.nodes.push(n);
    return n;
  };
  const wire = (from: GraphNode, fromPort: string, to: GraphNode, toPort: string) => connect(scene, from.id, fromPort, to.id, toPort);
  return { scene, r2d, add, wire };
}

function kineticType(): Project {
  const { scene, r2d, add, wire } = scene2d('Kinetic type', [0.03, 0.03, 0.06]);
  // a grid of dots, breathing in a wave that runs along them
  const dot = add('rect2d', { rectSize: [34, 34], cornerRadius: [17], fillColor: [0.18, 0.22, 0.45] }, { name: 'Dot' });
  const grid = add('duplicator', { distribution: [1], grid: [17, 10], spacing: [115, 115] }, { name: 'Dot grid' });
  const wave = add('effOscillator', { frequency: [0.35], phaseStep: [0.035], move: [0, 0], scaleBy: [0.9, 0.9], tintAmount: [0.6], tint: [0.4, 0.3, 1] }, { name: 'Wave' });
  wire(dot, 'shape', grid, 'shapes');
  wire(wave, 'effector', grid, 'effectors');
  wire(grid, 'shape', r2d, 'shapes');
  // a line drawn on along a path
  const path = add('path2d', { stroke: [1], strokeColor: [0.3, 0.9, 1], strokeWidth: [10], cap: [1], position: [0, -300], scale: [1.6, 1] }, { name: 'Swoosh' });
  const trim = add('trimPath', {}, { name: 'Draw on' });
  wire(path, 'shape', trim, 'shapes');
  wire(trim, 'shape', r2d, 'shapes');
  // the word, letter by letter: staggered in, then drifting
  const word = add('textShape', { fontSize: [240], perLetter: [1], fillColor: [1, 0.42, 0.25], gradient: [1], gradientColor: [1, 0.85, 0.3], position: [0, 40] }, { name: 'Word', data: { text: 'MOTION' } });
  const letters = add('group2d', {}, { name: 'Letters' });
  const stagger = add('effStagger', { start: [0.3], duration: [0.8], spread: [0.9], order: [2] }, { name: 'Stagger in' });
  const drift = add('effNoise', { noiseSize: [400], noiseSpeed: [0.4], move: [0, 25], turn: [8], strength: [1] }, { name: 'Drift' });
  wire(word, 'shape', letters, 'shapes');
  wire(stagger, 'effector', letters, 'effectors');
  wire(drift, 'effector', letters, 'effectors');
  wire(letters, 'shape', r2d, 'shapes');
  const bloom = insertEffect(scene, 'bloom');
  bloom.name = 'Bloom';
  const p = project(
    'Kinetic type',
    'Cavalry-style 2D motion graphics. The letters come in one by one (a Stagger effector on a Group 2D), a grid of dots ' +
      'breathes in a wave (a Duplicator with an Oscillator) and a line draws itself on (a Trim path over a Path). Things to try: ' +
      'select the Word and change its text in the Inspector; change the Stagger order or ease; select the Swoosh path and drag its ' +
      'points and handles in the Viewport, or press P and draw your own path; click the dots and drag them, Ctrl+click one to pick the dot itself.',
    [scene],
    12,
  );
  keys(p, scene, trim.id, 'trimEnd', [[0.5, 0], [2.5, 1]]);
  keys(p, scene, trim.id, 'trimStart', [[8, 0], [10, 1]]);
  return p;
}

function physicsChains(): Project {
  const { scene, r2d, add, wire } = scene2d('Physics & chains', [0.02, 0.02, 0.04]);
  const world = add('physics2d', { simStart: [0.5], bounce: [0.35], beatKick: [0, 420], beatEvery: [2], kickRandom: [0.8] }, { name: 'Physics' });
  // balls, dropped from above
  const ball = add('ellipse2d', { radius2: [24, 24], fillColor: [1, 0.55, 0.2], gradient: [2], gradientColor: [1, 0.2, 0.5] }, { name: 'Ball' });
  const balls = add('duplicator', { distribution: [4], count: [36], area: [1300, 300], position: [0, 380], minDistance: [55], jitterScale: [0.5] }, { name: 'Balls' });
  wire(ball, 'shape', balls, 'shapes');
  wire(balls, 'shape', world, 'shapes');
  // a rope pinned at both ends, sagging, that catches them
  const rope = add('rope2d', { from: [-620, 60], to: [620, 60], slack: [1.25], count: [28], drawAs: [2], strokeColor: [0.6, 0.85, 1], fillColor: [0.25, 0.4, 0.7] }, { name: 'Rope' });
  wire(rope, 'shape', world, 'shapes');
  // a turning star below: an animated obstacle that pushes them about
  const star = add('star2d', { outerRadius: [150], fillColor: [0.35, 0.9, 0.7], position: [0, -330] }, { name: 'Spinner' });
  wire(star, 'shape', world, 'colliders');
  // lines between near neighbours, drawn under everything
  const plexus = add('connect2d', { connectMode: [1], maxDistance: [150], maxLinks: [3], strokeColor: [0.5, 0.6, 1], strokeWidth: [2] }, { name: 'Plexus' });
  wire(world, 'shape', plexus, 'shapes');
  wire(plexus, 'shape', r2d, 'shapes');
  wire(world, 'shape', r2d, 'shapes');
  const p = project(
    'Physics & chains',
    '2D physics: balls drop onto a rope pinned at both ends and get kicked up on every other beat, a turning star pushes them ' +
      'about, and a Connect node draws plexus lines between neighbours. Everything is exact when you scrub or export. Things to ' +
      'try: change the Physics gravity, bounce or beat kick; select the Rope and change its slack or link count; drag the Spinner in ' +
      'the Viewport; turn the Ball into a Rectangle (or draw a Path with P and wire it into the Balls Duplicator).',
    [scene],
    16,
  );
  keys(p, scene, star.id, 'rotation', [[0, 0], [16, -720]]);
  return p;
}

export const STARTERS: Starter[] = [
  { key: 'shader2d', label: '2D shader', description: 'A plasma shader with a keyframed control and a vignette', glyph: '{ }', build: shader2d },
  { key: 'scene3d', label: '3D scene', description: 'A knot with rim light over a mirror floor, bloom and a keyframed spin', glyph: '◆', build: scene3d },
  { key: 'music', label: 'Music-synced', description: 'Tiles that flash on the beat and pulse with the bass: load a track', glyph: '♫', build: musicSynced },
  { key: 'kinetic', label: 'Kinetic type', description: 'Letters staggering in, a breathing dot grid and a line drawing itself on (2D motion)', glyph: 'Aa', build: kineticType },
  { key: 'physics2d', label: 'Physics & chains', description: 'Balls bouncing on a pinned rope, a spinning obstacle and plexus lines (2D physics)', glyph: '⛓', build: physicsChains },
  { key: 'retro', label: 'Old-school intro', description: 'Copper bars, a sine scroller and an Amiga screen', glyph: '▦', build: retro },
];
