import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AUDIO_TEX_WIDTH, fftBands, shadertoyAudio, stereoWave, type AnalysisSource } from './audio';
import { channelBindings, type ChannelBinding } from './channels';
import { inputEdges, nodeById, nodeCode, NODE_TYPES, outputSource } from './graph/graph';
import { resolveParams } from './params';
import { FIELD_SHAPE, fieldForce, makeField, setFieldObject, type Field } from './fields';
import { ObjectSdf, sdfKey } from './fieldShape';
import { MirrorRenderer } from './render/mirror';
import { isSurfaceMesh } from './render/outline';
import { ParticleColliders } from './render/particleColliders';
import { Extrude2DRuntime, FollowPathRuntime, LatheRuntime, SplineRuntime, SweepRuntime, TerrainRuntime, type SplineRef } from './render/geometry/nodes';
import { ClothRuntime, FractureRuntime, MetaballRuntime, MorphRuntime, TrailRuntime } from './render/geometry/nodes2';
import { rangeLevelAt, SPECTRUM_RATE } from './audio';
import type { ModContext } from './modulation';
import { evalSignal, isSignalType, type SignalEnv } from './signals';
import { activeClips, CLIP_BLEND_MODES, clipLocalTime, type Clip, MASTER_SCOPE, paramPath, referenceClip, type GraphEdge, type GraphNode, type ParamValues, type Project, type Scene } from './project';
import { CLIP_BLEND_CODES, clipTransition, createCompositeMaterial, TRANSITION_CODES } from './render/composite';
import { CameraRuntime, LightRuntime, MeshRuntime, ModelRuntime, TextRuntime, updateDeformUniforms, type FrameCtx, type ModelSource, type ObjectRuntime } from './render/objects';
import { PixelSort } from './render/pixelsort';
import { RetroMachine } from './render/retro';
import { FrameHistory, SimState } from './render/simulation';
import { AUX_PORTS, Render3DPasses, type AuxPort } from './render/passes3d';
import { deformOfMaterial } from './render/shaderProgram';
import { shaderPragmas, type ShaderPragmas } from './shaders/glsl';
import { Bloom, createTonemapMaterial, FullscreenPass, fullscreenMaterial, makeTarget, MipCopy, PingPong } from './render/passes';
import { ImageNodeRuntime } from './render/image';
import { ArrayRuntime } from './render/array';
import { emitSignature, ParticleRuntime, type EmitHost } from './render/particles';
import { loadRapier, rapier } from './physics/rapier';
import { PhysicsSim, usesPhysics, type PhysicsHost, type PhysicsObject } from './physics/sim';
import { ScrollerRuntime } from './render/scroller';
import { Text2DRuntime } from './render/text2d';
import { Render2DRuntime } from './render/render2d';
import { evalShapeNode, SHAPE_TYPES } from './shape2d/nodes';
import { EFFECTOR_TYPES, makeEffector, type Effector } from './shape2d/effectors';
import { textPaths } from './shape2d/text';
import { LOOK_PARAMS_2D } from './shape2d/params';
import { loadRapier2D, rapier2d } from './physics/rapier2d';
import { PhysicsSim2D, throughLines, type Sim2DFlags, type Sim2DHost } from './physics/sim2d';
import type { Affine, Path2, Shape2 } from './shape2d/types';
import { ShaderProgram, type CompileResult } from './render/shaderProgram';
import { DEFAULT_FONT, loadFont, onFontLoaded, registerFont } from './render/text';
import { beatAt } from './transport';
import { animatedMouse, warpedTime } from './shaders/shadertoy';
import { evalCurve } from './curves';
import { hitAge as ageOf, hitPulse } from './hits';
import type { SyncFilter, TrackerSync } from './tracker';
import type { TransitionType } from './project';

/** A scene on air in VJ mode: its running time, and the (looped) time its keyframes use. */
export interface LiveScene {
  sceneId: string;
  local: number;
  keyT: number;
}
/** One live frame: scene b over scene a (mix 0..1 with a transition), plus live audio and a fade. */
export interface LiveFrame {
  t: number;
  beat: number;
  fft: [number, number, number, number];
  /** Shadertoy audio texture bytes (512 spectrum + 512 waveform) or null for silence */
  audioTex: Uint8Array | null;
  /** seconds since the last live hit (Infinity = none) */
  hitAge: number;
  a: LiveScene | null;
  b: LiveScene | null;
  mix: number;
  type: TransitionType;
  fade: number;
  fadeColor: [number, number, number];
}

export interface FrameInfo {
  t: number;
  beat: number;
  fft: [number, number, number, number];
  sceneId: string | null;
  /** The editor is showing one covered scene by itself. */
  isolatedScene?: boolean;
  /** seconds since the last detected hit (Infinity = none) */
  hitAge: number;
  /** tracker sync at this frame (when the music includes a module) */
  trackerAge?: (f: SyncFilter) => number;
}

interface ShaderRuntime {
  kind: 'shader';
  prog: ShaderProgram;
  pp: PingPong;
  lastT: number;
  /** iTime gained from a music modulator on the time speed (accumulated while playing forward) */
  modTime: number;
  /** mipmapped copies of wired inputs, made when the code reads channels with textureLod */
  mips: (MipCopy | undefined)[];
  /** last output (a simulation without mainDisplay outputs its state) */
  out?: THREE.Texture;
  pragmaCode?: string;
  pragmas?: ShaderPragmas;
  sim?: SimState;
  simSig?: string;
  simSigNode?: GraphNode;
  simSigAuto?: unknown;
  simSigMods?: unknown;
  simSigGraph?: unknown;
  simSigStems?: unknown;
  hist?: FrameHistory;
  histHead?: number;
  histG?: number;
  histProject?: Project | null;
}
interface Render3DRuntime {
  kind: 'render3d';
  scene: THREE.Scene;
  msaa: THREE.WebGLRenderTarget;
  pp: PingPong;
  tonemap: THREE.RawShaderMaterial;
  physics?: PhysicsSim;
  /** extra outputs (depth, normal, id, emission, motion), made on first use */
  passes?: Render3DPasses;
  /** the camera of the last render, and each wired object's root with its matte ID */
  camera?: THREE.Camera;
  roots?: Map<THREE.Object3D, number>;
}
interface BloomRuntime {
  kind: 'bloom';
  bloom: Bloom;
  pp: PingPong;
}
interface Text2DImageRuntime {
  kind: 'text2d';
  text: Text2DRuntime;
  pp: PingPong;
}

interface RetroRuntime {
  kind: 'retro';
  retro: RetroMachine;
  pp: PingPong;
}

interface PixelSortRuntime {
  kind: 'pixelsort';
  sort: PixelSort;
  pp: PingPong;
}
interface ScrollerImageRuntime {
  kind: 'scroller';
  scroller: ScrollerRuntime;
  pp: PingPong;
}
interface ImageNodeImageRuntime {
  kind: 'image';
  image: ImageNodeRuntime;
  pp: PingPong;
}
interface Render2DImageRuntime {
  kind: 'render2d';
  r2d: Render2DRuntime;
  pp: PingPong;
}
type ImageRuntime = ShaderRuntime | Render3DRuntime | BloomRuntime | PixelSortRuntime | RetroRuntime | Text2DImageRuntime | ScrollerImageRuntime | ImageNodeImageRuntime | Render2DImageRuntime;

/** Width of a parked clip engine's render targets (it keeps everything else it built, small). */
const PARK_WIDTH = 64;

/** A timeline with blend modes draws each clip with an engine of its own. */
function isLayered(project: Project | null): boolean {
  return !!project?.timeline.clips.some((clip) => clip.blendMode && CLIP_BLEND_MODES.indexOf(clip.blendMode) > 0);
}

/** The prefiltered room environment, shared by every engine drawing with a renderer. */
const roomEnvs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();

/**
 * The renderer shared by the editor, the standalone player and the video exporter.
 * Each frame, the active clip's scene graph is evaluated from its Output node: image nodes render on demand
 * (memoised per frame), 3D objects are updated from their params, and a node reached again while it is being
 * evaluated returns its previous output, which is how feedback loops work.
 */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  private readonly ownsRenderer: boolean;
  // Separate graph runtimes give simultaneous copies of a scene independent feedback and physics.
  private clipEngines = new Map<string, Engine>();
  private timelineLayers: PingPong | null = null;
  private gl: WebGL2RenderingContext;
  private readonly stopFontListener: () => void;
  private project: Project | null = null;
  private audio: AnalysisSource | null = null;
  private images = new Map<string, THREE.Texture>();
  private imageVariants = new Map<string, THREE.Texture>();
  private models = new Map<string, ModelSource>();
  private imageRuntimes = new Map<string, ImageRuntime>();
  private objectRuntimes = new Map<string, ObjectRuntime>();
  private cameraRuntimes = new Map<string, CameraRuntime>();
  private defaultCamera = new CameraRuntime();
  private pass = new FullscreenPass();
  private mirrors = new MirrorRenderer();
  private particleColliders = new Map<string, ParticleColliders>();
  private composite = createCompositeMaterial();
  private black: THREE.DataTexture;
  private audioData = new Uint8Array(AUDIO_TEX_WIDTH * 2);
  private audioTex: THREE.DataTexture;
  private stereoData = new Uint8Array(AUDIO_TEX_WIDTH * 2).fill(128);
  private stereoTex: THREE.DataTexture;
  private stereoFrameT = Number.NaN;
  private envMap: THREE.Texture | null = null;
  private physicsLoading: Promise<void> | null = null;
  private emitSigs = new Map<string, { project: Project; songOffset: number; sync: number; value: string }>();
  private fieldSigs = new Map<string, { project: Project; songOffset: number; sync: number; value: string }>();
  /** called when the physics engine finished loading (the host should redraw) */
  onPhysicsReady: (() => void) | null = null;
  /** prefiltered environment maps and sky textures made from image assets */
  private assetEnvs = new Map<string, { env: THREE.Texture; sky: THREE.Texture }>();
  private width = 1;
  private height = 1;
  private mouse = [0, 0, 0, 0];
  // per-frame evaluation state
  private memo = new Map<string, THREE.Texture | null>();
  /** 2D shape lists of this frame, per node */
  private shapeMemo = new Map<string, Shape2[]>();
  /** 2D physics simulations by Physics 2D node id */
  private physics2d = new Map<string, PhysicsSim2D>();
  private physics2dLoading: Promise<void> | null = null;
  private physics2dSigs = new Map<string, { project: Project; songOffset: number; sync: number; value: string; flags: Sim2DFlags }>();
  private evaluatingShapes = new Set<string>();
  private effectorMemo = new Map<string, Effector | null>();
  private evaluating = new Set<string>();
  /** object nodes being evaluated (guards Array / Particles source loops) */
  private evaluatingObjects = new Set<string>();
  private audioFrameT = Number.NaN;
  /** called whenever a node's GLSL (fragment or vertex deform) is (re)compiled */
  onCompile: ((nodeId: string, result: CompileResult) => void) | null = null;
  lastFrame: FrameInfo = { t: 0, beat: 0, fft: [0, 0, 0, 0], sceneId: null, hitAge: Infinity };
  /** detected hit times of the soundtrack (seconds), for uHit and the Hits modulator */
  private hits: number[] | null = null;
  /** rendering VJ mode (live time and audio) rather than the timeline */
  private live = false;
  setHits(times: number[] | null): void {
    if (times !== this.hits) this.syncGen++;
    this.hits = times;
  }
  /** bumped when hits or tracker events change, so simulations driven by them start over */
  private syncGen = 0;
  /** note / pattern events of the tracker modules in the music, for the tracker modulators */
  private tracker: TrackerSync | null = null;
  setTracker(sync: TrackerSync | null): void {
    const next = sync && !sync.empty ? sync : null;
    if (next !== this.tracker) this.syncGen++;
    this.tracker = next;
  }
  private trackerAt(song: number): ((f: SyncFilter) => number) | undefined {
    const tr = this.tracker;
    return tr ? (f) => tr.age(f, song) : undefined;
  }

  // ---------- editor-only hooks (players and exports never set these) ----------
  /** Free-view camera that replaces scene cameras in 3D renders, plus helpers (grid) drawn inside the 3D pass. */
  editorView: { camera: THREE.PerspectiveCamera; underlay?: THREE.Object3D } | null = null;
  /** Temporary param values merged over the resolved ones (live preview while dragging a gizmo). */
  readonly paramOverrides = new Map<string, ParamValues>();
  /** Resolved params of every node evaluated in the last frame. */
  readonly frameParams = new Map<string, ParamValues>();
  /** 3D objects rendered in the last frame, by node id. */
  readonly frameObjects = new Map<string, THREE.Object3D>();
  /** Camera nodes used in the last frame (scene camera, even while the editor view replaces it). */
  readonly frameCameras = new Map<string, THREE.PerspectiveCamera>();
  /** Field nodes used in the last frame (the viewport draws and moves them). */
  readonly frameFields = new Set<string>();
  /** Object-shaped fields drawn this frame: the object and where the field puts it (for the Viewport wireframe) */
  readonly frameFieldShapes = new Map<string, { root: THREE.Object3D; world: THREE.Matrix4 }>();
  /** 2D: where the first shape of each 2D node ended up in the last Render 2D (shape space -> Render 2D space), and that render's camera (Render 2D space -> clip space), for the viewport's path and shape tools */
  readonly frameShapeXf = new Map<string, Affine>();
  frame2DView: THREE.Matrix4 | null = null;
  /** the shapes of the last Render 2D in drawing order, each with the node wired into the Render 2D it came through */
  frameShapes2D: { shape: Shape2; layer: string }[] = [];
  /** The camera the last 3D render actually used, and the scene camera it would have used. */
  lastCamera: THREE.PerspectiveCamera | null = null;
  lastSceneCamera: THREE.PerspectiveCamera | null = null;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas | THREE.WebGLRenderer, opts: { preserveDrawingBuffer?: boolean } = {}) {
    this.ownsRenderer = !(canvas instanceof THREE.WebGLRenderer);
    this.renderer = canvas instanceof THREE.WebGLRenderer ? canvas : new THREE.WebGLRenderer({
      canvas: canvas as HTMLCanvasElement,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // passes write display values directly
    this.gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;
    this.audioTex = new THREE.DataTexture(this.audioData, AUDIO_TEX_WIDTH, 2, THREE.RedFormat, THREE.UnsignedByteType);
    this.audioTex.minFilter = this.audioTex.magFilter = THREE.LinearFilter;
    this.audioTex.needsUpdate = true;
    this.stereoTex = new THREE.DataTexture(this.stereoData, AUDIO_TEX_WIDTH, 2, THREE.RedFormat, THREE.UnsignedByteType);
    this.stereoTex.minFilter = this.stereoTex.magFilter = THREE.LinearFilter;
    this.stereoTex.needsUpdate = true;
    this.stopFontListener = onFontLoaded(() => {
      for (const rt of this.objectRuntimes.values()) if (rt instanceof TextRuntime) rt.invalidate();
      for (const rt of this.imageRuntimes.values()) {
        if (rt.kind === 'scroller') rt.scroller.invalidate();
        if (rt.kind === 'text2d') rt.text.invalidate();
      }
      // 2D text shapes were empty while the font loaded: make them again, and start 2D physics over so they become bodies
      this.shapeMemo.clear();
      this.physics2dSigs.clear();
      for (const sim of this.physics2d.values()) sim.dispose();
      this.physics2d.clear();
      // scenes warmed while the font loaded had no letters: warm them again
      this.warmed.clear();
    });
  }

  // ---------- inputs ----------

  setProject(project: Project, compile = true): void {
    this.project = project;
    // compile changed GLSL eagerly so errors surface immediately; drop runtimes of removed nodes
    const alive = new Set<string>();
    for (const scene of project.scenes) {
      for (const node of scene.graph.nodes) {
        alive.add(node.id);
        if (!compile) continue;
        const code = nodeCode(node);
        if (!code) continue;
        if (code.field === 'code') this.compileShader(node);
        else this.compileDeform(node);
      }
    }
    for (const [id, rt] of this.imageRuntimes) if (!alive.has(id)) (this.disposeImageRuntime(rt), this.imageRuntimes.delete(id));
    for (const [id, rt] of this.objectRuntimes) if (!alive.has(id)) (rt.dispose(), this.objectRuntimes.delete(id));
    for (const id of this.cameraRuntimes.keys()) if (!alive.has(id)) this.cameraRuntimes.delete(id);
    for (const [id, sim] of this.physics2d) if (!alive.has(id)) (sim.dispose(), this.physics2d.delete(id));
  }

  /** Bring a separate graph preview up to date without sharing its render targets or playback state. */
  syncPreviewInputs(source: Engine): void {
    if (source.project && source.project !== this.project) this.setProject(source.project, false);
    if (this.audio !== source.audio) this.setAudio(source.audio);
    if (this.stems !== source.stems) this.setStems(source.stems);
    this.setHits(source.hits);
    this.setTracker(source.tracker);
    this.liveSignal = source.liveSignal;

    const scaleX = this.width / source.width;
    const scaleY = this.height / source.height;
    const [x, y, clickX, clickY] = source.mouse;
    this.setMouse([x * scaleX, y * scaleY, clickX * scaleX, clickY * scaleY]);
    this.paramOverrides.clear();
    for (const [id, values] of source.paramOverrides) this.paramOverrides.set(id, values);
    for (const [id, texture] of source.images) {
      if (this.images.get(id)?.source !== texture.source) this.setImage(id, texture.clone());
    }
    for (const id of this.images.keys()) if (!source.images.has(id)) this.setImage(id, null);
    this.models = source.models;
  }

  /** Analysis-only stems by timeline track (see renderStems). */
  private stems = new Map<number, AnalysisSource>();
  setStems(stems: Map<number, AnalysisSource>): void {
    this.stems = stems;
    this.sigMemo.clear();
  }

  setAudio(audio: AnalysisSource | null): void {
    this.audio = audio;
    this.audioFrameT = Number.NaN;
    this.stereoFrameT = Number.NaN;
  }

  /** Provide a decoded image asset: a bitmap, or a float texture for HDR / EXR (null removes it). */
  setImage(assetId: string, source: TexImageSource | THREE.Texture | null): void {
    this.images.get(assetId)?.dispose();
    this.images.delete(assetId);
    for (const [k, v] of this.imageVariants) if (k.startsWith(`${assetId}|`)) (v.dispose(), this.imageVariants.delete(k));
    const env = this.assetEnvs.get(assetId);
    if (env) (env.env.dispose(), env.sky.dispose(), this.assetEnvs.delete(assetId));
    this.inputsGen++;
    if (!source) return;
    const tex = source instanceof THREE.Texture ? source : new THREE.Texture(source as THREE.Texture['image']);
    tex.needsUpdate = true;
    this.images.set(assetId, tex);
  }

  setModel(assetId: string, source: ModelSource | null): void {
    this.inputsGen++;
    if (source) this.models.set(assetId, source);
    else this.models.delete(assetId);
  }

  setFont(assetId: string, buffer: ArrayBuffer): void {
    registerFont(assetId, buffer);
    this.inputsGen++;
  }

  /** Shadertoy iMouse convention: xy = position while pressed, zw = click position (negative when released). */
  setMouse(v: [number, number, number, number]): void {
    this.mouse = v;
  }

  compileResult(nodeId: string): CompileResult | undefined {
    const rt = this.imageRuntimes.get(nodeId);
    if (rt?.kind === 'shader') return rt.prog.lastResult;
    return this.objectRuntimes.get(nodeId)?.deform?.lastResult;
  }

  setSize(width: number, height: number, pixelRatio = 1): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.resizeTargets(Math.max(1, Math.floor(width * pixelRatio)), Math.max(1, Math.floor(height * pixelRatio)));
  }

  private resizeTargets(w: number, h: number): void {
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.timelineLayers?.setSize(w, h);
    for (const rt of this.imageRuntimes.values()) {
      rt.pp.setSize(w, h);
      if (rt.kind === 'render3d') (rt.msaa.setSize(w, h), rt.passes?.setSize(w, h));
      if (rt.kind === 'bloom') rt.bloom.setSize(w, h);
      if (rt.kind === 'scroller') rt.scroller.setSize(w, h);
      if (rt.kind === 'render2d') rt.r2d.setSize(w, h);
    }
  }

  get usesFreeView(): boolean {
    const camera = this.editorView?.camera;
    return !!camera && (this.lastCamera === camera || [...this.clipEngines.values()].some((clip) => clip.lastCamera === camera));
  }

  get size(): [number, number] {
    return [this.width, this.height];
  }

  // ---------- runtimes ----------

  private shaderRuntime(node: GraphNode): ShaderRuntime {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'shader') {
      if (rt) this.disposeImageRuntime(rt);
      rt = { kind: 'shader', prog: new ShaderProgram(), pp: new PingPong(this.width, this.height), lastT: Number.NaN, modTime: 0, mips: [] };
      this.imageRuntimes.set(node.id, rt);
    }
    return rt;
  }

  private compileShader(node: GraphNode): ShaderRuntime {
    const rt = this.shaderRuntime(node);
    const res = rt.prog.update(this.gl, String(node.data.code ?? ''));
    if (res) this.onCompile?.(node.id, res);
    return rt;
  }

  /** A note a 3D node left for the Inspector (e.g. why a morph is approximate), or empty. */
  nodeNote(nodeId: string): string {
    return (this.objectRuntimes.get(nodeId) as { note?: string } | undefined)?.note ?? '';
  }

  private objectRuntime(node: GraphNode): ObjectRuntime | null {
    let rt = this.objectRuntimes.get(node.id);
    if (!rt) {
      if (node.type === 'mesh') rt = new MeshRuntime();
      else if (node.type === 'text') rt = new TextRuntime();
      else if (node.type === 'model') rt = new ModelRuntime();
      else if (node.type === 'light') rt = new LightRuntime();
      else if (node.type === 'array') rt = new ArrayRuntime();
      else if (node.type === 'particles') rt = new ParticleRuntime();
      else if (node.type === 'spline') rt = new SplineRuntime();
      else if (node.type === 'sweep') rt = new SweepRuntime();
      else if (node.type === 'extrude2d') rt = new Extrude2DRuntime();
      else if (node.type === 'lathe') rt = new LatheRuntime();
      else if (node.type === 'terrain') rt = new TerrainRuntime();
      else if (node.type === 'trail') rt = new TrailRuntime();
      else if (node.type === 'morph') rt = new MorphRuntime();
      else if (node.type === 'metaballs') rt = new MetaballRuntime();
      else if (node.type === 'fracture') rt = new FractureRuntime();
      else if (node.type === 'cloth') rt = new ClothRuntime();
      else if (node.type === 'followPath') rt = new FollowPathRuntime();
      else return null;
      this.objectRuntimes.set(node.id, rt);
    }
    return rt;
  }

  private compileDeform(node: GraphNode): void {
    const rt = this.objectRuntime(node);
    const res = rt?.deform?.update(this.gl, String(node.data.vertexCode ?? ''));
    if (res) this.onCompile?.(node.id, res);
  }

  private disposeImageRuntime(rt: ImageRuntime): void {
    rt.pp.dispose();
    if (rt.kind === 'shader') {
      rt.prog.dispose();
      rt.mips.forEach((m) => m?.dispose());
      rt.sim?.dispose();
      rt.hist?.dispose();
    }
    if (rt.kind === 'render3d') {
      rt.msaa.depthTexture?.dispose();
      rt.msaa.dispose();
      rt.passes?.dispose();
      rt.tonemap.dispose();
      rt.physics?.dispose();
    }
    if (rt.kind === 'bloom') rt.bloom.dispose();
    if (rt.kind === 'pixelsort') rt.sort.dispose();
    if (rt.kind === 'retro') rt.retro.dispose();
    if (rt.kind === 'text2d') rt.text.dispose();
    if (rt.kind === 'scroller') rt.scroller.dispose();
    if (rt.kind === 'image') rt.image.dispose();
    if (rt.kind === 'render2d') rt.r2d.dispose();
  }

  /** Live value of a MIDI / OSC signal node (set by the editor; the player leaves it unset and uses the keys). */
  liveSignal?: (node: GraphNode) => number | undefined;
  /** The latest value of each signal node (for meters in the editor). */
  readonly lastSignals = new Map<string, number[]>();
  private sigMemo = new Map<string, number[]>();

  /** Evaluator for the signal nodes of a scene at this frame (memoised; a loop of wires gives 0). */
  private signalFn(scene: Scene, ctx: FrameCtx): (nodeId: string, lane: number) => number {
    const project = this.project!;
    const env: SignalEnv = { audio: this.audio, stems: this.stems, hits: this.hits, bpm: project.bpm, beatsPerBar: project.beatsPerBar, live: this.liveSignal };
    const keyT = ctx.keyT ?? ctx.local;
    const stack = new Set<string>();
    const evalNode = (id: string): number[] => {
      const key = `${scene.id}:${id}:${ctx.t}:${keyT}`;
      const memo = this.sigMemo.get(key);
      if (memo) return memo;
      const node = nodeById(scene.graph, id);
      if (!node || !isSignalType(node.type) || stack.has(id)) return [0];
      stack.add(id);
      const mod: ModContext = { fft: ctx.fft, beat: ctx.beat, beatsPerBar: project.beatsPerBar, hitAge: ctx.hitAge, trackerAge: ctx.trackerAge, signal: (n, lane) => pick(evalNode(n), lane) };
      const p = resolveParams(project, scene.id, node, keyT, mod);
      const input = (port: string) => {
        const e = scene.graph.edges.find((x) => x.to === id && x.toPort === port);
        return e ? evalNode(e.from) : null;
      };
      const v = evalSignal(node, p, env, { t: ctx.t, beat: ctx.beat }, input);
      stack.delete(id);
      if (this.sigMemo.size > 2000) this.sigMemo.clear();
      this.sigMemo.set(key, v);
      this.lastSignals.set(id, v);
      return v;
    };
    const pick = (v: number[], lane: number) => v[Math.min(Math.max(0, lane), v.length - 1)] ?? 0;
    return (nodeId, lane) => pick(evalNode(nodeId), lane);
  }

  /** A signal node's value at the last drawn frame (for meters), with keyT = the scene's key time then. */
  peekSignal(sceneId: string, nodeId: string, keyT: number): number[] {
    const scene = this.project?.scenes.find((s) => s.id === sceneId);
    if (!scene) return [0];
    const f = this.lastFrame;
    const fn = this.signalFn(scene, { t: f.t, local: keyT, keyT, beat: f.beat, fft: f.fft, hitAge: f.hitAge, trackerAge: f.trackerAge });
    fn(nodeId, 0);
    return this.lastSignals.get(nodeId) ?? [0];
  }

  /** Resolved params incl. keyframes and music/beat modulators. */
  private params(scene: Scene, node: GraphNode, ctx: FrameCtx) {
    // keyframes of scene params live in scene-local time (they move with the clip)
    let p = resolveParams(this.project!, scene.id, node, ctx.keyT ?? ctx.local, { fft: ctx.fft, beat: ctx.beat, beatsPerBar: this.project!.beatsPerBar, hitAge: ctx.hitAge, trackerAge: ctx.trackerAge, signal: this.signalFn(scene, ctx) });
    const o = this.paramOverrides.get(node.id);
    if (o) p = { ...p, ...o };
    this.frameParams.set(node.id, p);
    return p;
  }

  private lastOutput(nodeId: string): THREE.Texture | null {
    const rt = this.imageRuntimes.get(nodeId);
    return (rt?.kind === 'shader' ? rt.out : undefined) ?? rt?.pp.read.texture ?? null;
  }

  // ---------- textures for channels ----------

  private stereoTexture(t: number): THREE.DataTexture {
    if (t !== this.stereoFrameT) {
      stereoWave(this.audio, t, this.stereoData);
      this.stereoTex.needsUpdate = true;
      this.stereoFrameT = t;
    }
    return this.stereoTex;
  }

  private audioTexture(t: number): THREE.DataTexture {
    if (t !== this.audioFrameT) {
      shadertoyAudio(this.audio, t, this.audioData);
      this.audioTex.needsUpdate = true;
      this.audioFrameT = t;
    }
    return this.audioTex;
  }

  private imageTexture(b: Extract<ChannelBinding, { kind: 'image' }>): THREE.Texture | null {
    const base = this.images.get(b.assetId);
    if (!base) return null;
    const filter = b.filter ?? 'mipmap';
    const wrap = b.wrap ?? 'repeat';
    const key = `${b.assetId}|${filter}|${wrap}`;
    let tex = this.imageVariants.get(key);
    if (!tex) {
      tex = base.clone();
      const w = wrap === 'clamp' ? THREE.ClampToEdgeWrapping : wrap === 'mirror' ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
      tex.wrapS = tex.wrapT = w;
      tex.generateMipmaps = filter === 'mipmap';
      tex.minFilter = filter === 'nearest' ? THREE.NearestFilter : filter === 'mipmap' ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      tex.magFilter = filter === 'nearest' ? THREE.NearestFilter : THREE.LinearFilter;
      tex.needsUpdate = true;
      this.imageVariants.set(key, tex);
    }
    return tex;
  }

  private environment(): THREE.Texture {
    if (!this.envMap) {
      // one per renderer: clip engines of a layered timeline come and go, and the warm-up makes it ahead of time
      let env = roomEnvs.get(this.renderer);
      if (!env) {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        pmrem.dispose();
        roomEnvs.set(this.renderer, env);
      }
      this.envMap = env;
    }
    return this.envMap;
  }

  // ---------- graph evaluation ----------

  private inputImage(scene: Scene, nodeId: string, port: string, ctx: FrameCtx): THREE.Texture | null {
    const e = inputEdges(scene.graph, nodeId, port)[0];
    const from = e && nodeById(scene.graph, e.from);
    return from ? this.evalImage(scene, from, ctx, e.fromPort) : null;
  }

  private evalSceneOutput(sceneId: string, ctx: FrameCtx): THREE.Texture | null {
    const scene = this.project?.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const src = outputSource(scene.graph);
    if (!src) return null;
    // the wire's port: a Render 3D's depth / normal / ... can go straight to the output
    const out = scene.graph.nodes.find((n) => n.type === 'output');
    const edge = out && inputEdges(scene.graph, out.id, 'image')[0];
    return this.evalImage(scene, src, ctx, edge?.from === src.id ? edge.fromPort : 'image');
  }

  private evalImage(scene: Scene, node: GraphNode, ctx: FrameCtx, port = 'image', needsDepth = false): THREE.Texture | null {
    // a Render 3D's extra outputs: after its main render, from the same frame
    if (node.type === 'render3d' && (AUX_PORTS as string[]).includes(port)) {
      const key = `${node.id}:${port}`;
      if (this.memo.has(key)) return this.memo.get(key)!;
      this.evalImage(scene, node, ctx, 'image', port === 'depth' || port === 'normal');
      const tex = this.render3DPass(node, port as AuxPort, ctx);
      this.memo.set(key, tex);
      return tex;
    }
    if (this.memo.has(node.id)) return this.memo.get(node.id)!;
    if (this.evaluating.has(node.id)) return this.lastOutput(node.id); // feedback loop: previous frame
    this.evaluating.add(node.id);
    let tex: THREE.Texture | null = null;
    try {
      if (node.type === 'shader') tex = this.renderShader(scene, node, ctx);
      else if (node.type === 'render3d') tex = this.render3D(scene, node, ctx, needsDepth);
      else if (node.type === 'render2d') tex = this.render2D(scene, node, ctx);
      else if (node.type === 'bloom') tex = this.renderBloom(scene, node, ctx);
      else if (node.type === 'pixelsort') tex = this.renderPixelSort(scene, node, ctx);
      else if (node.type === 'retro') tex = this.renderRetro(scene, node, ctx);
      else if (node.type === 'scroller') tex = this.renderScroller(scene, node, ctx);
      else if (node.type === 'text2d') tex = this.renderText2D(scene, node, ctx);
      else if (node.type === 'image') tex = this.renderImageNode(scene, node, ctx);
      else if (node.type === 'output') tex = this.inputImage(scene, node.id, 'image', ctx);
      else if (node.type === 'sceneRef') tex = node.data.sceneId === scene.id ? null : this.evalSceneOutput(String(node.data.sceneId ?? ''), ctx);
    } finally {
      this.evaluating.delete(node.id);
    }
    this.memo.set(node.id, tex);
    return tex;
  }

  private renderShader(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    const rt = this.compileShader(node);
    const mat = rt.prog.material;
    if (!mat) return null;
    // resolve channels first: they may render other nodes
    const bindings = channelBindings(node);
    const usesLod = /\btextureLod\s*\(\s*iChannel/.test(String(node.data.code ?? ''));
    const chTex: (THREE.Texture | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const wired = inputEdges(scene.graph, node.id, `iChannel${i}`)[0];
      if (wired) {
        const tex = this.inputImage(scene, node.id, `iChannel${i}`, ctx);
        // wide blurs/glows read low mip levels: far cheaper than scattered full-res taps
        chTex.push(tex && usesLod ? (rt.mips[i] ??= new MipCopy()).update(this.renderer, this.pass, tex) : tex);
        continue;
      }
      const b = bindings[i];
      chTex.push(
        b.kind === 'prev' ? (rt.sim?.read ?? rt.pp.read).texture : b.kind === 'audio' ? this.audioTexture(ctx.t) : b.kind === 'image' ? this.imageTexture(b) : b.kind === 'scene' ? this.evalSceneOutput(b.sceneId, ctx) : null,
      );
    }
    const u = mat.uniforms;
    const res = u.iChannelResolution.value as THREE.Vector3[];
    chTex.forEach((tex, i) => {
      u[`iChannel${i}`].value = tex ?? this.black;
      const img = tex?.image as { width?: number; height?: number } | undefined;
      res[i].set(img?.width ?? this.width, img?.height ?? this.height, 1);
    });
    const pr = this.pragmasOf(rt, node);
    if (pr.history) this.bindHistory(rt, pr.history, ctx, chTex[0], !!inputEdges(scene.graph, node.id, 'iChannel0')[0]);
    if (pr.simulate) return this.runSimulation(rt, scene, node, ctx, pr.simulate, pr.display);
    this.setFrameUniforms(rt, scene, node, ctx);
    this.pass.render(this.renderer, mat, rt.pp.write);
    rt.pp.swap();
    rt.out = rt.pp.read.texture;
    return rt.out;
  }

  private pragmasOf(rt: ShaderRuntime, node: GraphNode): ShaderPragmas {
    const code = String(node.data.code ?? '');
    if (rt.pragmaCode !== code) {
      rt.pragmaCode = code;
      rt.pragmas = shaderPragmas(code);
    }
    return rt.pragmas!;
  }

  /** Clip-relative frame context at another local time (simulation steps, history frames). */
  private ctxAtLocal(ctx: FrameCtx, local: number): FrameCtx {
    const t = ctx.t - ctx.local + local;
    const keyT = ctx.keyT !== undefined ? ctx.keyT - ctx.local + local : undefined;
    // live (VJ): there is no song to look ahead or back in
    if (this.live || !this.project) return { ...ctx, t, local, keyT };
    const p = this.project;
    return { t, local, keyT, beat: beatAt(t, p.bpm, p.beatOffset), fft: fftBands(this.audio, t), hitAge: this.hits ? ageOf(this.hits, t) : Infinity, trackerAge: this.trackerAt(t) };
  }

  private historyFor(rt: ShaderRuntime, cfg: { frames: number; scale: number }): FrameHistory {
    const w = Math.max(1, Math.round(this.width * cfg.scale));
    const h = Math.max(1, Math.round(this.height * cfg.scale));
    if (!rt.hist || rt.hist.width !== w || rt.hist.height !== h || rt.hist.count !== cfg.frames) {
      rt.hist?.dispose();
      rt.hist = new FrameHistory(w, h, cfg.frames);
    }
    return rt.hist;
  }

  /** The frame on the history grid that the current moment counts as (60 a second, clip time). */
  private historyFrame(local: number): number {
    return Math.max(0, Math.round(local * FrameHistory.FPS));
  }

  private bindHistory(rt: ShaderRuntime, cfg: { frames: number; scale: number }, ctx: FrameCtx, input: THREE.Texture | null, wired: boolean): void {
    const hist = this.historyFor(rt, cfg);
    const g = this.historyFrame(ctx.local);
    // this frame stands for its grid frame; anything still missing (a scene shown through another one, VJ mode)
    // gets this frame too rather than staying empty
    for (let f = Math.max(0, g - hist.count + 1); f <= g; f++) if (!hist.has(f)) hist.record(this.renderer, wired ? input : null, f);
    rt.histHead = hist.layer(g);
    const u = rt.prog.material!.uniforms;
    u.uHistory.value = hist.target.texture;
    u.uHistoryCount.value = hist.count;
    u.uHistoryHead.value = rt.histHead;
  }

  /**
   * Before a frame: render the past frames that history shaders need and don't have yet (after a jump, or every
   * other frame when exporting at 30 fps), each at its exact time, so history looks the same however frames are
   * drawn. Runs outside the frame's own evaluation, so nothing cached for this frame is disturbed.
   */
  private prefillHistories(scene: Scene, ctx: FrameCtx): void {
    let did = false;
    for (const node of scene.graph.nodes) {
      if (node.type !== 'shader' || !/\b(uHistory|historyAt)\b/.test(String(node.data.code ?? ''))) continue;
      const rt = this.compileShader(node);
      const pr = this.pragmasOf(rt, node);
      if (!pr.history || !inputEdges(scene.graph, node.id, 'iChannel0')[0]) continue;
      const hist = this.historyFor(rt, pr.history);
      const g = this.historyFrame(ctx.local);
      // an edit while paused changes what the past frames look like: draw them again
      if (this.project !== rt.histProject && g === rt.histG) hist.forget();
      rt.histProject = this.project;
      rt.histG = g;
      for (let f = Math.max(0, g - hist.count + 1); f < g; f++) {
        if (hist.has(f)) continue;
        this.memo.clear();
    this.shapeMemo.clear();
    this.effectorMemo.clear();
        this.evaluating.clear();
        // a loop back into this node returns its last output
        this.evaluating.add(node.id);
        const tex = this.inputImage(scene, node.id, 'iChannel0', this.ctxAtLocal(ctx, f / FrameHistory.FPS));
        hist.record(this.renderer, tex, f);
        did = true;
      }
    }
    if (did) {
      this.memo.clear();
    this.shapeMemo.clear();
    this.effectorMemo.clear();
      this.evaluating.clear();
      this.frameParams.clear();
      this.frameObjects.clear();
      this.frameCameras.clear();
      this.frameFields.clear();
    this.frameFieldShapes.clear();
      this.frameShapeXf.clear();
      this.frame2DView = null;
      this.frameShapes2D = [];
      this.lastCamera = this.lastSceneCamera = null;
    }
  }

  private simSignature(rt: ShaderRuntime, scene: Scene, node: GraphNode): string {
    const p = this.project!;
    if (rt.simSigNode === node && rt.simSigGraph === scene.graph && rt.simSigAuto === p.automation && rt.simSigMods === p.modulators && rt.simSigStems === this.stems && rt.simSig) return rt.simSig;
    const parts: unknown[] = [node.data.code ?? '', node.data.channels ?? null, p.bpm, p.beatOffset];
    // the node, and every signal node that drives it (through modulators or wires), with their keys and modulators
    const seen = new Set<string>();
    const add = (n: GraphNode) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (n !== node) parts.push(n.id, n.type, n.data);
      for (const name of Object.keys(n.params).sort()) {
        const v = n.params[name];
        parts.push(name, v);
        v.forEach((_, c) => {
          const path = paramPath(scene.id, n.id, name, c);
          const m = p.modulators?.[path];
          parts.push(p.automation[path] ?? null, m ?? null);
          const src = m?.source === 'signal' && m.node ? nodeById(scene.graph, m.node) : undefined;
          if (src) add(src);
        });
      }
      for (const e of scene.graph.edges) if (e.to === n.id && isSignalType(n.type)) {
        const src = nodeById(scene.graph, e.from);
        if (src) add(src);
      }
    };
    add(node);
    rt.simSig = JSON.stringify(parts);
    rt.simSigNode = node;
    rt.simSigGraph = scene.graph;
    rt.simSigStems = this.stems;
    rt.simSigAuto = p.automation;
    rt.simSigMods = p.modulators;
    return rt.simSig;
  }

  /**
   * A `#pragma simulate` shader: mainImage() is one step of a simulation that starts from black at the clip start
   * and runs at a fixed rate, reading its previous state from uPrev. Jumps restore a snapshot and step on, so the
   * state depends only on the time. Inputs wired into its channels are this frame's (also during catch-up steps).
   */
  private runSimulation(rt: ShaderRuntime, scene: Scene, node: GraphNode, ctx: FrameCtx, cfg: { rate: number; scale: number }, display: boolean): THREE.Texture {
    const r = this.renderer;
    const mat = rt.prog.material!;
    const u = mat.uniforms;
    // fixed rows (a fraction of 1080) whatever the output size: the preview and a 4K export simulate the same thing
    const sh = Math.max(8, Math.round(1080 * cfg.scale));
    const sw = Math.max(8, Math.round((sh * this.width) / Math.max(1, this.height)));
    if (!rt.sim || rt.sim.width !== sw || rt.sim.height !== sh || rt.sim.rate !== cfg.rate) {
      rt.sim?.dispose();
      rt.sim = new SimState(sw, sh, cfg.rate);
      rt.sim.reset(r);
    }
    const sim = rt.sim;
    const sig = this.simSignature(rt, scene, node);
    if (sig !== sim.signature) {
      sim.reset(r);
      sim.signature = sig;
    }
    const target = Math.max(0, Math.floor(ctx.local * cfg.rate + 1e-6));
    if (this.live) {
      if (target < sim.step) sim.reset(r);
      // live: never stall catching up; carry on from where it is
      else if (target - sim.step > cfg.rate) sim.step = target - cfg.rate;
    } else {
      const st = sim.plan.start(sim.step, target);
      if (st.from !== sim.step) {
        if (st.restore) sim.restore(r, this.pass, st.from);
        else sim.reset(r);
      }
    }
    u.uSimDisplay.value = 0;
    for (let s = sim.step + 1; s <= target; s++) {
      const local = s / cfg.rate;
      const sc = this.ctxAtLocal(ctx, local);
      const params = this.params(scene, node, sc);
      u.uTime.value = sc.t;
      u.uLocalTime.value = local;
      u.uBeat.value = sc.beat;
      (u.uResolution.value as THREE.Vector2).set(sw, sh);
      (u.uFFT.value as THREE.Vector4).fromArray(sc.fft);
      u.uPrev.value = sim.read.texture;
      if (rt.prog.usesStereo) u.uStereo.value = this.stereoTexture(sc.t);
      u.uTimeDelta.value = 1 / cfg.rate;
      u.uShaderTime.value = local * (params.timeSpeed?.[0] ?? 1) + (params.timeOffset?.[0] ?? 0);
      u.uFrame.value = s;
      const mouseMode = Math.round(params.mouseMode?.[0] ?? 0);
      (u.uMouse.value as THREE.Vector4).fromArray(mouseMode === 1 ? animatedMouse(params.mouse ?? [0.5, 0.5], (params.mouseDown?.[0] ?? 1) > 0.5, sw, sh) : mouseMode === 2 ? [0, 0, 0, 0] : this.mouse);
      u.uHit.value = hitPulse(sc.hitAge ?? Infinity);
      // history follows the steps: frame 0 of the history is the step's own moment, when it is still kept
      if (rt.hist) {
        const f = this.historyFrame(local);
        u.uHistoryHead.value = rt.hist.has(f) ? rt.hist.layer(f) : rt.histHead;
      }
      for (const decl of rt.prog.decls) rt.prog.setParam(decl.name, params[decl.name] ?? decl.default);
      this.pass.render(r, mat, sim.write);
      sim.swap();
      sim.step = s;
      sim.afterStep(r, this.pass);
    }
    if (rt.hist) u.uHistoryHead.value = rt.histHead;
    if (!display) {
      this.params(scene, node, ctx); // the Inspector shows this moment's values
      rt.out = sim.read.texture;
      return rt.out;
    }
    this.setFrameUniforms(rt, scene, node, ctx);
    u.uPrev.value = sim.read.texture;
    u.uFrame.value = sim.step;
    u.uSimDisplay.value = 1;
    this.pass.render(r, mat, rt.pp.write);
    u.uSimDisplay.value = 0;
    rt.pp.swap();
    rt.out = rt.pp.read.texture;
    return rt.out;
  }

  /** Uniforms of a shader for one frame (time, music, mouse, params). */
  private setFrameUniforms(rt: ShaderRuntime, scene: Scene, node: GraphNode, ctx: FrameCtx): void {
    const u = rt.prog.material!.uniforms;
    const params = this.params(scene, node, ctx);
    u.uTime.value = ctx.t;
    u.uLocalTime.value = ctx.local;
    u.uBeat.value = ctx.beat;
    (u.uResolution.value as THREE.Vector2).set(this.width, this.height);
    (u.uFFT.value as THREE.Vector4).fromArray(ctx.fft);
    u.uPrev.value = rt.pp.read.texture;
    u.uStereo.value = rt.prog.usesStereo ? this.stereoTexture(ctx.t) : this.stereoTex;
    const dt = ctx.t - rt.lastT;
    const stepped = dt > 0 && dt < 0.25;
    rt.lastT = ctx.t;
    // iTime = offset + ∫ speed (keyframed speed is integrated; a music modulator on it accumulates while playing)
    const keyT = ctx.keyT ?? ctx.local;
    const speedCurve = this.project!.automation[paramPath(scene.id, node.id, 'timeSpeed', 0)];
    const baseSpeed = speedCurve?.keys.length ? evalCurve(speedCurve, keyT) : (node.params.timeSpeed?.[0] ?? 1);
    const speed = params.timeSpeed?.[0] ?? 1;
    rt.modTime = stepped ? rt.modTime + (speed - baseSpeed) * dt : 0;
    const shaderTime = warpedTime(ctx.local, keyT, speedCurve, baseSpeed, params.timeOffset?.[0] ?? 0) + rt.modTime;
    u.uTimeDelta.value = (stepped ? dt : 1 / 60) * speed;
    u.uShaderTime.value = shaderTime;
    u.uFrame.value = Math.max(0, Math.floor(shaderTime * 60));
    const d = new Date();
    (u.uDate.value as THREE.Vector4).set(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000);
    const mouseMode = Math.round(params.mouseMode?.[0] ?? 0);
    const mouse = mouseMode === 1 ? animatedMouse(params.mouse ?? [0.5, 0.5], (params.mouseDown?.[0] ?? 1) > 0.5, this.width, this.height) : mouseMode === 2 ? [0, 0, 0, 0] : this.mouse;
    (u.uMouse.value as THREE.Vector4).fromArray(mouse);
    u.uSampleRate.value = this.audio?.sampleRate ?? 44100;
    u.uHit.value = hitPulse(ctx.hitAge ?? Infinity);
    for (const decl of rt.prog.decls) rt.prog.setParam(decl.name, params[decl.name] ?? decl.default);
  }

  private evalObject(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Object3D | null {
    const rt = this.objectRuntime(node);
    if (!rt) return null;
    if (rt instanceof ModelRuntime) rt.setSource(this.models.get(String(node.data.assetId ?? '')) ?? null);
    if (rt.deform) this.compileDeform(node);
    if (rt instanceof ArrayRuntime || rt instanceof ParticleRuntime) {
      // the object wired into the "object" input: copied by an Array, lends its shape to Particles
      const e = inputEdges(scene.graph, node.id, 'object')[0];
      const src = e && !this.evaluatingObjects.has(e.from) ? nodeById(scene.graph, e.from) : undefined;
      let srcObj: THREE.Object3D | null = null;
      if (src) {
        this.evaluatingObjects.add(node.id);
        try {
          srcObj = this.evalObject(scene, src, ctx);
        } finally {
          this.evaluatingObjects.delete(node.id);
        }
      }
      if (rt instanceof ArrayRuntime) {
        rt.setSource(srcObj, src?.type === 'mesh' ? Math.round(this.frameParams.get(src.id)?.shape?.[0] ?? 2) : null);
        // Object surface layout: the object to spread the copies over
        const se = inputEdges(scene.graph, node.id, 'surface')[0];
        const sn = se && !this.evaluatingObjects.has(se.from) ? nodeById(scene.graph, se.from) : undefined;
        let surf: THREE.Object3D | null = null;
        if (sn) {
          this.evaluatingObjects.add(node.id);
          try {
            surf = this.evalObject(scene, sn, ctx);
          } finally {
            this.evaluatingObjects.delete(node.id);
          }
        }
        rt.surface = surf;
      }
      else rt.setSource(srcObj);
    }
    const params = this.params(scene, node, ctx);
    if (rt instanceof ArrayRuntime || rt instanceof ParticleRuntime) {
      const fieldNodes = this.fieldNodes(scene, node.id);
      rt.fields = fieldNodes.map((n) => this.shapeField(scene, n, makeField(this.params(scene, n, ctx), ctx.local), ctx));
      if (rt instanceof ParticleRuntime) {
        const flocking = (params.flock?.[0] ?? 0) >= 0.5;
        rt.fieldsAt = rt.fields.some((f) => f.forces) || flocking ? this.fieldsAtFn(scene, fieldNodes, ctx) : null;
        // stepped flight (fields, flocking, bounces, hitting objects): edits to it recompute the flights
        const bouncing = (params.collide?.[0] ?? 0) > 0 || ((params.floor?.[0] ?? 0) >= 0.5 && (params.bounce?.[0] ?? 0) > 0);
        if (rt.fieldsAt || bouncing) rt.setFlightSignature(this.fieldSignature(scene, node, fieldNodes, ctx));
      }
    }
    if (rt instanceof ParticleRuntime) this.emitParticles(scene, node, rt, params, ctx);
    if (rt instanceof SweepRuntime || rt instanceof LatheRuntime) {
      for (const port of ['path', 'profile']) rt.splines[port] = this.splineInput(scene, node.id, port, ctx);
    }
    if (rt instanceof TerrainRuntime) this.feedTerrain(scene, node, rt, params, ctx);
    if (rt instanceof MorphRuntime) (rt.from = this.objectInput(scene, node.id, 'from', ctx)), (rt.to = this.objectInput(scene, node.id, 'to', ctx));
    if (rt instanceof FractureRuntime) rt.source = this.objectInput(scene, node.id, 'object', ctx);
    if (rt instanceof Extrude2DRuntime) rt.shapes = this.shapeInputs(scene, node.id, 'shapes', ctx).flat().filter((s) => !s.body?.hidden);
    if (rt instanceof FollowPathRuntime) (rt.source = this.objectInput(scene, node.id, 'object', ctx)), (rt.path = this.splineInput(scene, node.id, 'path', ctx));
    if (rt instanceof TrailRuntime) rt.leaderAt = this.leaderFn(scene, node.id, ctx);
    if (rt instanceof ClothRuntime) {
      const fieldNodes = this.fieldNodes(scene, node.id);
      rt.setSignature(this.fieldSignature(scene, node, fieldNodes, ctx));
      rt.paramsAt = this.paramsAtFn(scene, node, ctx);
      const fieldsAt = fieldNodes.length ? this.fieldsAtFn(scene, fieldNodes, ctx) : null;
      rt.forceAt = fieldsAt
        ? (t) => {
            const fs = fieldsAt(t).filter((f) => f.forces);
            return fs.length ? (x, y, z, out) => void fieldForce(fs, x, y, z, out) : null;
          }
        : null;
    }
    if (rt.deform) {
      updateDeformUniforms(rt.deform, ctx, params);
      // image input: another node's output mapped onto the surface (a loop back to this Render 3D = previous frame)
      rt.deform.setImage(this.inputImage(scene, node.id, 'image', ctx), params, [this.width, this.height], ctx.local);
      rt.deform.setShading(params);
    }
    rt.update(params, ctx, node.data);
    rt.deform?.setRoot(rt.object);
    this.frameObjects.set(node.id, rt.object);
    return rt.object;
  }

  private render3D(scene: Scene, node: GraphNode, ctx: FrameCtx, needsDepth: boolean): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'render3d') {
      if (rt) this.disposeImageRuntime(rt);
      rt = { kind: 'render3d', scene: new THREE.Scene(), msaa: makeTarget(this.width, this.height, { depth: true, samples: 4 }), pp: new PingPong(this.width, this.height), tonemap: createTonemapMaterial() };
      this.imageRuntimes.set(node.id, rt);
    }
    const r3d = rt;
    const p = this.params(scene, node, ctx);
    const background = this.inputImage(scene, node.id, 'background', ctx);

    // objects: keep the three.js scene's children in sync with the wired nodes
    const wanted = new Set<THREE.Object3D>();
    const physical: PhysicsObject[] = [];
    // particles go last, after physics has posed the bodies they may bounce off
    const objectEdges = inputEdges(scene.graph, node.id, 'objects');
    const isParticles = (id: string) => nodeById(scene.graph, id)?.type === 'particles';
    for (const e of objectEdges) {
      if (isParticles(e.from)) continue;
      const from = nodeById(scene.graph, e.from);
      const obj = from && this.evalObject(scene, from, ctx);
      if (!obj) continue;
      wanted.add(obj);
      const objRt = this.objectRuntimes.get(from.id);
      if (objRt && usesPhysics(from)) physical.push({ node: from, rt: objRt, deps: upstreamObjects(scene, from) });
    }
    for (const obj of wanted) if (obj.parent !== r3d.scene) r3d.scene.add(obj);
    this.simulate(scene, node, r3d, physical, ctx);
    // physics may have moved whole objects: whole-object deforms follow them
    for (const o of physical) o.rt.deform?.setRoot(o.rt.object);
    for (const e of objectEdges) {
      if (!isParticles(e.from)) continue;
      const from = nodeById(scene.graph, e.from)!;
      const prt = this.objectRuntime(from);
      if (prt instanceof ParticleRuntime) {
        // "hit objects": the other objects of this Render 3D, as posed now
        const mode = Math.round(this.params(scene, from, ctx).collide?.[0] ?? 0);
        let set: ParticleColliders | null = null;
        if (mode > 0) {
          const roots: THREE.Object3D[] = [];
          for (const oe of objectEdges) {
            const on = nodeById(scene.graph, oe.from);
            const oo = this.frameObjects.get(oe.from);
            if (!on || !oo || on.type === 'particles' || (mode === 1 && !usesPhysics(on))) continue;
            oo.updateMatrixWorld(true);
            roots.push(oo);
          }
          set = this.particleColliders.get(from.id) ?? new ParticleColliders();
          this.particleColliders.set(from.id, set);
          set.build(roots);
        }
        prt.setColliders(set, ctx.local);
      }
      const obj = this.evalObject(scene, from, ctx);
      if (obj) wanted.add(obj);
    }
    for (const child of [...r3d.scene.children]) if (!wanted.has(child)) r3d.scene.remove(child);
    for (const obj of wanted) if (obj.parent !== r3d.scene) r3d.scene.add(obj);

    const camEdge = inputEdges(scene.graph, node.id, 'camera')[0];
    const camNode = camEdge && nodeById(scene.graph, camEdge.from);
    let camRt = this.defaultCamera;
    let camParams = {};
    if (camNode) {
      camRt = this.cameraRuntimes.get(camNode.id) ?? new CameraRuntime();
      this.cameraRuntimes.set(camNode.id, camRt);
      camParams = this.params(scene, camNode, ctx);
    }
    const sceneCamera = camRt.update(camParams, ctx, this.width / this.height, camNode ? { path: this.splineInput(scene, camNode.id, 'path', ctx), target: this.splineInput(scene, camNode.id, 'targetPath', ctx) } : undefined);
    if (camNode) this.frameCameras.set(camNode.id, sceneCamera);
    const view = this.editorView;
    let camera = sceneCamera;
    if (view) {
      camera = view.camera;
      if (camera.aspect !== this.width / this.height) {
        camera.aspect = this.width / this.height;
        camera.updateProjectionMatrix();
      }
    }
    this.lastCamera = camera;
    this.lastSceneCamera = sceneCamera;
    if (view?.underlay) r3d.scene.add(view.underlay);

    const env = p.environment?.[0] ?? 1;
    const assetEnv = node.data.envAssetId ? this.assetEnvironment(String(node.data.envAssetId)) : null;
    r3d.scene.environment = env > 0 ? (assetEnv?.env ?? this.environment()) : null;
    r3d.scene.environmentIntensity = env;
    r3d.scene.environmentRotation.set(0, ((p.envRotation?.[0] ?? 0) * Math.PI) / 180, 0);
    const sky = assetEnv && (p.sky?.[0] ?? 0) > 0.5 ? assetEnv.sky : null;
    r3d.scene.background = sky;
    r3d.scene.backgroundRotation.copy(r3d.scene.environmentRotation);
    r3d.scene.backgroundIntensity = env > 0 ? env : 1;
    r3d.scene.backgroundBlurriness = p.skyBlur?.[0] ?? 0;
    const fog = p.fogDensity?.[0] ?? 0;
    if (fog > 0) {
      if (!(r3d.scene.fog instanceof THREE.FogExp2)) r3d.scene.fog = new THREE.FogExp2(0x000000, fog);
      (r3d.scene.fog as THREE.FogExp2).density = fog;
      r3d.scene.fog.color.fromArray(p.fogColor ?? [0, 0, 0]);
    } else r3d.scene.fog = null;

    // depth / normal outputs read the render's own depth buffer
    const wired = new Set(scene.graph.edges.filter((e) => e.from === node.id).map((e) => e.fromPort));
    if ((needsDepth || wired.has('depth') || wired.has('normal')) && !r3d.msaa.depthTexture) {
      const old = r3d.msaa;
      r3d.msaa = makeTarget(this.width, this.height, { depth: true, samples: 4 });
      r3d.msaa.depthTexture = new THREE.DepthTexture(this.width, this.height);
      old.dispose();
    }
    r3d.camera = camera;
    r3d.roots = new Map();
    for (const e of inputEdges(scene.graph, node.id, 'objects')) {
      const obj = this.frameObjects.get(e.from);
      if (obj) r3d.roots.set(obj, Math.round(this.frameParams.get(e.from)?.matteId?.[0] ?? 1));
    }

    const r = this.renderer;
    // planar mirrors (Material "mirror"): one mirrored render each, before the main render (not of the editor grid)
    if (view?.underlay) view.underlay.visible = false;
    this.mirrors.render(r, r3d.scene, camera, this.width, this.height);
    if (view?.underlay) view.underlay.visible = true;
    r.setRenderTarget(r3d.msaa);
    r.setClearColor(0x000000, 0);
    r.clear();
    // warming up: compile every material in the scene, also of objects out of view or hidden now (three only
    // compiles what it draws, so pieces flying in later would stall their first frame)
    if (this.warming) r.compile(r3d.scene, camera);
    r.render(r3d.scene, camera);
    if (view?.underlay) r3d.scene.remove(view.underlay);
    r.setClearColor(0x000000, 1);

    const u = r3d.tonemap.uniforms;
    u.tScene.value = r3d.msaa.texture;
    u.tBg.value = background ?? this.black;
    u.useBg.value = !!background;
    (u.bgColor.value as THREE.Vector3).fromArray(p.background ?? [0, 0, 0]);
    u.exposure.value = p.exposure?.[0] ?? 1;
    u.mode.value = Math.round(p.toneMapping?.[0] ?? 2);
    this.pass.render(r, r3d.tonemap, r3d.pp.write);
    r3d.pp.swap();
    return r3d.pp.read.texture;
  }

  // ---------- 2D shapes ----------

  /** Params without recording them as this frame's (for evaluating a node at another time). */
  private paramsAway(scene: Scene, node: GraphNode, ctx: FrameCtx): ParamValues {
    const p = resolveParams(this.project!, scene.id, node, ctx.keyT ?? ctx.local, { fft: ctx.fft, beat: ctx.beat, beatsPerBar: this.project!.beatsPerBar, hitAge: ctx.hitAge, trackerAge: ctx.trackerAge, signal: this.signalFn(scene, ctx) });
    const o = this.paramOverrides.get(node.id);
    return o ? { ...p, ...o } : p;
  }

  /**
   * The shapes of a 2D node (memoised per frame and time; a loop of wires gives nothing). `away`: evaluated at
   * another time than the frame's (a Duplicator's time offset), so its params aren't shown as the live ones.
   */
  private evalShape(scene: Scene, node: GraphNode, ctx: FrameCtx, away = false): Shape2[] {
    if (!SHAPE_TYPES.has(node.type)) return [];
    const key = away ? `${node.id}@${ctx.local}` : node.id;
    const memo = this.shapeMemo.get(key);
    if (memo) return memo;
    if (this.evaluatingShapes.has(node.id)) return [];
    this.evaluatingShapes.add(node.id);
    let out: Shape2[] = [];
    try {
      const p = away ? this.paramsAway(scene, node, ctx) : this.params(scene, node, ctx);
      if (node.type === 'physics2d') out = this.physics2D(scene, node, p, ctx, away);
      else out = evalShapeNode(node, p, {
        shapes: (port) => this.shapeInputs(scene, node.id, port, ctx, away),
        shapesAt: (port, dt) => this.shapeInputs(scene, node.id, port, this.ctxAtLocal(ctx, ctx.local - dt), true),
        effectors: (port) => this.effectorInputs(scene, node.id, port, ctx, away),
        splinePath: (port, unitScale, samples) => {
          const ref = this.splineInput(scene, node.id, port, ctx);
          if (!ref) return null;
          const pts: number[] = [];
          const n = ref.closed ? samples : samples - 1;
          for (let i = 0; i < samples; i++) {
            const v = ref.curve.getPointAt(Math.min(1, i / n));
            pts.push(v.x * unitScale, v.y * unitScale);
          }
          return { pts, closed: ref.closed } satisfies Path2;
        },
      }, { text: textPaths, t: ctx.keyT ?? ctx.local });
    } finally {
      this.evaluatingShapes.delete(node.id);
    }
    // remember which node made each shape (the viewport finds a selected shape's place in the picture by it)
    if (out.some((s) => !s.src)) out = out.map((s) => (s.src ? s : { ...s, src: node.id }));
    if (this.shapeMemo.size > 4000) this.shapeMemo.clear();
    this.shapeMemo.set(key, out);
    return out;
  }

  /** Physics 2D: the wired shapes moved by the simulation at this frame's time (obstacles come out as they are). */
  private physics2D(scene: Scene, node: GraphNode, p: ParamValues, ctx: FrameCtx, away: boolean): Shape2[] {
    const bodies = this.shapeInputs(scene, node.id, 'shapes', ctx, away).flat();
    const obstacles = this.shapeInputs(scene, node.id, 'colliders', ctx, away).flat();
    const RAP = rapier2d();
    if ((p.enabled?.[0] ?? 1) < 0.5 || !RAP) {
      // first use: load the engine in the background; until then the shapes stay where they are
      if (!RAP && !this.physics2dLoading) this.physics2dLoading = loadRapier2D().then(() => this.onPhysicsReady?.(), () => undefined);
      return throughLines([...bodies, ...obstacles]);
    }
    let sim = this.physics2d.get(node.id);
    if (!sim) this.physics2d.set(node.id, (sim = new PhysicsSim2D(RAP)));
    const project = this.project!;
    const songOffset = ctx.t - ctx.local;
    const sig = this.physics2DSignature(scene, node, songOffset);
    const fieldNodes = this.fieldNodes(scene, node.id);
    const hasMods = !!project.modulators && Object.keys(project.modulators).some((k) => k.startsWith(`${scene.id}/${node.id}/`));
    const host: Sim2DHost = {
      paramsAt: (t) => resolveParams(project, scene.id, node, t, hasMods ? this.modsAt(scene, t + songOffset, t) : undefined),
      bodiesAt: (t) => this.shapeInputs(scene, node.id, 'shapes', this.ctxAtLocal(ctx, t), true).flat(),
      obstaclesAt: (t) => this.shapeInputs(scene, node.id, 'colliders', this.ctxAtLocal(ctx, t), true).flat(),
      fieldsAt: fieldNodes.length ? this.fieldsAtFn(scene, fieldNodes, ctx) : undefined,
      beatAt: (t) => beatAt(t + songOffset, project.bpm, project.beatOffset),
      beatsPerBar: project.beatsPerBar,
    };
    const poses = sim.posesAt(ctx.local, sig.value, sig.flags, host);
    return [...sim.apply(bodies, poses), ...obstacles];
  }

  /**
   * Everything a 2D simulation depends on: the params (not the looks), keys and modulators of every node feeding
   * the Physics 2D node, and the music sync. A change starts the simulation over.
   */
  private physics2DSignature(scene: Scene, node: GraphNode, songOffset: number): { value: string; flags: Sim2DFlags } {
    const project = this.project!;
    const cached = this.physics2dSigs.get(node.id);
    if (cached && cached.project === project && cached.songOffset === songOffset && cached.sync === this.syncGen) return cached;
    const keyed = (n: GraphNode) => {
      const prefix = `${scene.id}/${n.id}/`;
      const motion = ([k]: [string, unknown]) => k.startsWith(prefix) && !LOOK_PARAMS_2D.has(k.slice(prefix.length).split('/')[0]);
      return [Object.entries(project.automation).filter(motion), Object.entries(project.modulators ?? {}).filter(motion)];
    };
    // nodes upstream of a port (and their own inputs, all the way)
    const upstream = (ports: string[] | null): GraphNode[] => {
      const seen = new Set<string>();
      const out: GraphNode[] = [];
      const visit = (id: string, only: string[] | null) => {
        for (const e of scene.graph.edges) {
          if (e.to !== id || (only && !only.includes(e.toPort)) || seen.has(e.from)) continue;
          seen.add(e.from);
          const n = nodeById(scene.graph, e.from);
          if (n) (out.push(n), visit(n.id, null));
        }
      };
      visit(node.id, ports);
      return out;
    };
    const part = (n: GraphNode) => {
      const params = Object.keys(n.params).sort().filter((k) => !LOOK_PARAMS_2D.has(k)).map((k) => [k, n.params[k]]);
      return [n.id, n.type, n.data.text ?? null, n.data.fontAssetId ?? null, params, keyed(n)];
    };
    const moving = (n: GraphNode) => keyed(n).some((list) => list.length > 0) || EFFECTOR_TYPES.has(n.type) || n.type === 'warp2d' || n.type === 'follow2d';
    const all = upstream(null);
    const flags: Sim2DFlags = { animated: keyed(node).some((list) => list.length > 0), obstaclesMove: upstream(['colliders']).some(moving) };
    const value = JSON.stringify([part(node), all.map(part), Math.round(songOffset * 1000), this.syncGen, project.bpm, project.beatOffset, project.beatsPerBar]);
    const sig = { project, songOffset, sync: this.syncGen, value, flags };
    this.physics2dSigs.set(node.id, sig);
    return sig;
  }

  /** The shape lists wired into a port, one per wire, in wire order. */
  private shapeInputs(scene: Scene, nodeId: string, port: string, ctx: FrameCtx, away = false): Shape2[][] {
    const lists: Shape2[][] = [];
    for (const e of inputEdges(scene.graph, nodeId, port)) {
      const n = nodeById(scene.graph, e.from);
      if (n) lists.push(this.evalShape(scene, n, ctx, away));
    }
    return lists;
  }

  /** The effectors wired into a port, in wire order. */
  private effectorInputs(scene: Scene, nodeId: string, port: string, ctx: FrameCtx, away = false): Effector[] {
    const out: Effector[] = [];
    for (const e of inputEdges(scene.graph, nodeId, port)) {
      const n = nodeById(scene.graph, e.from);
      const eff = n && this.evalEffector(scene, n, ctx, away);
      if (eff) out.push(eff);
    }
    return out;
  }

  /** An effector node at a frame (memoised per time; a Spring reads the effector wired into it at past times). */
  private evalEffector(scene: Scene, node: GraphNode, ctx: FrameCtx, away = false): Effector | null {
    if (!EFFECTOR_TYPES.has(node.type)) return null;
    const key = `${node.id}@${ctx.local}@${away ? 1 : 0}`;
    if (this.effectorMemo.has(key)) return this.effectorMemo.get(key)!;
    if (this.evaluatingShapes.has(node.id)) return null;
    this.evaluatingShapes.add(node.id);
    let eff: Effector | null = null;
    try {
      const p = away ? this.paramsAway(scene, node, ctx) : this.params(scene, node, ctx);
      const fieldNode = inputEdges(scene.graph, node.id, 'falloff').map((e) => nodeById(scene.graph, e.from)).find((n) => n?.type === 'field');
      if (fieldNode) this.frameFields.add(fieldNode.id);
      const sigEdge = inputEdges(scene.graph, node.id, 'signal')[0];
      const innerNode = node.type === 'effSpring' ? inputEdges(scene.graph, node.id, 'effector').map((e) => nodeById(scene.graph, e.from))[0] : undefined;
      const audio = this.audio;
      eff = makeEffector(node.type, p, {
        t: ctx.keyT ?? ctx.local,
        beat: ctx.beat,
        beatsPerBar: this.project!.beatsPerBar,
        field: fieldNode ? this.fieldsAtFn(scene, [fieldNode], ctx)(ctx.keyT ?? ctx.local)[0] : null,
        signal: sigEdge ? (delay) => this.signalFn(scene, delay ? this.ctxAtLocal(ctx, ctx.local - delay) : ctx)(sigEdge.from, 0) : undefined,
        spectrum: (lo, hi) => rangeLevelAt(audio, Math.round(ctx.t * SPECTRUM_RATE), lo, hi),
        // a Spring wired into itself finds its own id in evaluatingShapes and gets nothing
        inner: innerNode ? (ago) => this.evalEffector(scene, innerNode, ago ? this.ctxAtLocal(ctx, ctx.local - ago) : ctx, away || ago > 0) : undefined,
      });
    } finally {
      this.evaluatingShapes.delete(node.id);
    }
    if (this.effectorMemo.size > 4000) this.effectorMemo.clear();
    this.effectorMemo.set(key, eff);
    return eff;
  }


  private render2D(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'render2d') {
      if (rt) this.disposeImageRuntime(rt);
      const r2d = new Render2DRuntime(this.width, this.height);
      rt = { kind: 'render2d', r2d, pp: r2d.pp };
      this.imageRuntimes.set(node.id, rt);
    }
    const p = this.params(scene, node, ctx);
    const background = this.inputImage(scene, node.id, 'background', ctx);
    // rope links drawn as a line aren't drawn themselves
    const lists = this.shapeInputs(scene, node.id, 'shapes', ctx);
    const shapes = lists.flat().filter((s) => !s.body?.hidden);
    const tex = rt.r2d.render(this.renderer, this.pass, shapes, p, background);
    // for the viewport's 2D tools: where each node's shapes are, and which wire (layer) they came through
    const edges = inputEdges(scene.graph, node.id, 'shapes');
    const drawn: { shape: Shape2; layer: string }[] = [];
    lists.forEach((list, k) => {
      for (const s of list) if (!s.body?.hidden) drawn.push({ shape: s, layer: edges[k]?.from ?? '' });
    });
    for (const s of shapes) if (s.src && !this.frameShapeXf.has(s.src)) this.frameShapeXf.set(s.src, s.xf);
    this.frameShapes2D = drawn;
    this.frame2DView = rt.r2d.lastView;
    return tex;
  }

  /** One of a Render 3D's extra outputs (see render/passes3d.ts), for the frame just rendered. */
  private render3DPass(node: GraphNode, port: AuxPort, ctx: FrameCtx): THREE.Texture | null {
    const r3d = this.imageRuntimes.get(node.id);
    if (!r3d || r3d.kind !== 'render3d' || !r3d.camera) return null;
    if (!r3d.passes) {
      r3d.passes = new Render3DPasses();
      r3d.passes.setSize(this.width, this.height);
    }
    if (port === 'depth' || port === 'normal') {
      const depth = r3d.msaa.depthTexture;
      return depth ? r3d.passes.fromDepth(this.renderer, this.pass, port, depth, r3d.camera) : null;
    }
    const roots = r3d.roots ?? new Map<THREE.Object3D, number>();
    return r3d.passes.renderObjects(this.renderer, port, r3d.scene, r3d.camera, ctx.t, (o) => {
      let p: THREE.Object3D | null = o;
      while (p && !roots.has(p)) p = p.parent;
      const mat = (o as THREE.Mesh).material;
      return { matteId: p ? roots.get(p)! : 1, deform: deformOfMaterial.get(Array.isArray(mat) ? mat[0] : mat) };
    });
  }

  private renderImageNode(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'image') {
      if (rt) this.disposeImageRuntime(rt);
      const image = new ImageNodeRuntime(this.width, this.height);
      rt = { kind: 'image', image, pp: image.pp };
      this.imageRuntimes.set(node.id, rt);
    }
    const p = this.params(scene, node, ctx);
    const tile = Math.round(p.tile?.[0] ?? 0);
    const tex = this.imageTexture({
      kind: 'image',
      assetId: String(node.data.assetId ?? ''),
      filter: (p.pixelated?.[0] ?? 0) > 0.5 ? 'nearest' : 'mipmap',
      wrap: tile === 1 ? 'repeat' : tile === 2 ? 'mirror' : 'clamp',
    });
    return rt.image.render(this.renderer, this.pass, tex, [this.width, this.height], p, ctx.local);
  }

  /** Environment lighting + sky from an image asset (an equirectangular panorama, ideally HDR / EXR). */
  private assetEnvironment(assetId: string): { env: THREE.Texture; sky: THREE.Texture } | null {
    const cached = this.assetEnvs.get(assetId);
    if (cached) return cached;
    const base = this.images.get(assetId);
    if (!base) return null;
    const sky = base.clone();
    sky.mapping = THREE.EquirectangularReflectionMapping;
    sky.wrapS = THREE.RepeatWrapping;
    sky.colorSpace = base.type === THREE.UnsignedByteType ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    sky.needsUpdate = true;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromEquirectangular(sky).texture;
    pmrem.dispose();
    const made = { env, sky };
    this.assetEnvs.set(assetId, made);
    return made;
  }

  /** Rigid-body physics of a Render 3D: step to this frame's time and move the dynamic objects. */
  private simulate(scene: Scene, node: GraphNode, r3d: Render3DRuntime, objects: PhysicsObject[], ctx: FrameCtx): void {
    if (!objects.length) {
      r3d.physics?.dispose();
      r3d.physics = undefined;
      return;
    }
    const RAP = rapier();
    if (!RAP) {
      // first use: load the engine in the background; until then the objects stay at their keyframed pose
      if (!this.physicsLoading) this.physicsLoading = loadRapier().then(() => this.onPhysicsReady?.(), () => undefined);
      return;
    }
    r3d.physics ??= new PhysicsSim(RAP);
    const project = this.project!;
    const songOffset = ctx.t - ctx.local;
    const fftCache = { t: Number.NaN, fft: [0, 0, 0, 0] as [number, number, number, number] };
    const modsAt = (t: number) => {
      const song = t + songOffset;
      if (song !== fftCache.t) fftCache.fft = fftBands(this.audio, song), (fftCache.t = song);
      const beat = beatAt(song, project.bpm, project.beatOffset);
      const hitAge = this.hits ? ageOf(this.hits, song) : Infinity;
      const trackerAge = this.trackerAt(song);
      return { fft: fftCache.fft, beat, beatsPerBar: project.beatsPerBar, hitAge, trackerAge, signal: this.signalFn(scene, { t: song, local: t, beat, fft: fftCache.fft, hitAge, trackerAge }) };
    };
    const hasMods = (n: GraphNode) => {
      const prefix = `${scene.id}/${n.id}/`;
      return !!project.modulators && Object.keys(project.modulators).some((k) => k.startsWith(prefix));
    };
    const fieldNodes = this.fieldNodes(scene, node.id);
    const ownFieldFns = new Map<string, ((t: number) => Field[]) | null>();
    const host: PhysicsHost = {
      paramsAt: (n, t) => resolveParams(project, scene.id, n, t, hasMods(n) ? modsAt(t) : undefined),
      fieldsAt: fieldNodes.length ? this.fieldsAtFn(scene, fieldNodes, ctx) : undefined,
      nodeFieldsAt: (n, t) => {
        let fn = ownFieldFns.get(n.id);
        if (fn === undefined) {
          const own = this.fieldNodes(scene, n.id);
          fn = own.length ? this.fieldsAtFn(scene, own, ctx) : null;
          ownFieldFns.set(n.id, fn);
        }
        return fn ? fn(t) : [];
      },
      poseAt: (objs, t) => {
        const m = modsAt(t);
        for (const o of objs) {
          o.rt.update(resolveParams(project, scene.id, o.node, t, m), { t: t + songOffset, local: t, beat: m.beat, fft: m.fft, hitAge: m.hitAge }, o.node.data);
          o.rt.object.updateMatrixWorld(true);
        }
      },
    };
    // parts (letters, loaded model meshes) must exist before bodies are made; a change rebuilds the world
    // hits and tracker events steer modulated motion (push, kinematic keys), so a change to them starts over too
    let partsKey = `sync${this.syncGen};`;
    // fields push the bodies: their edits restart the simulation
    if (fieldNodes.length) partsKey += this.fieldSignature(scene, node, fieldNodes, ctx);
    for (const o of objects) {
      // fields wired into the object itself (an Array's "fields") push its bodies too
      const own = this.fieldNodes(scene, o.node.id);
      if (own.length) partsKey += this.fieldSignature(scene, o.node, own, ctx);
      const parts = o.rt.physicsParts ? o.rt.physicsParts((this.frameParams.get(o.node.id)?.perLetter?.[0] ?? 1) > 0.5) : [o.rt.object];
      let meshes = 0;
      o.rt.object.traverse((c) => void (isSurfaceMesh(c) && meshes++));
      partsKey += `${o.node.id}:${parts.map((x) => x.id).join(',')}:${meshes};`;
    }
    const rebuilt = r3d.physics.update(project, scene, node, objects, ctx.local, host, partsKey);
    if (rebuilt) for (const o of objects) o.rt.update(this.frameParams.get(o.node.id) ?? {}, ctx, o.node.data); // back to this frame's pose
    r3d.physics.apply();
  }

  private fieldSdfs = new Map<string, { key: string; sdf: ObjectSdf | null }>();
  /** Field shape "Object": shape the field like the object wired into it, as it is posed in this frame. */
  private shapeField(scene: Scene, node: GraphNode, f: Field, ctx: FrameCtx): Field {
    if (f.shape !== FIELD_SHAPE.object) return f;
    const sh = this.fieldObject(scene, node, ctx);
    if (!sh) {
      f.sdf = null;
      this.frameFieldShapes.delete(node.id);
      return f;
    }
    const world = setFieldObject(f, sh.sdf, sh.world);
    this.frameFieldShapes.set(node.id, { root: sh.root, world });
    return f;
  }

  /** The object wired into an Object-shaped field: its baked distances (cached) and its pose in this frame. */
  private fieldObject(scene: Scene, node: GraphNode, ctx: FrameCtx): { sdf: ObjectSdf | null; world: THREE.Matrix4; root: THREE.Object3D } | null {
    const e = inputEdges(scene.graph, node.id, 'object')[0];
    // already drawn this frame (physics may have moved it): use that, else evaluate it
    const obj = e ? (this.frameObjects.get(e.from) ?? this.objectInput(scene, node.id, 'object', ctx)) : null;
    if (!obj) return null;
    obj.updateWorldMatrix(true, true);
    const key = sdfKey(obj);
    let c = this.fieldSdfs.get(node.id);
    if (!c || c.key !== key) {
      const sdf = new ObjectSdf();
      c = { key, sdf: sdf.build(obj) ? sdf : null };
      this.fieldSdfs.set(node.id, c);
    }
    return { sdf: c.sdf, world: obj.matrixWorld.clone(), root: obj };
  }

  /** The object wired into a node's input (evaluated for this frame, not drawn by itself), or null. */
  private objectInput(scene: Scene, nodeId: string, port: string, ctx: FrameCtx): THREE.Object3D | null {
    const e = inputEdges(scene.graph, nodeId, port)[0];
    const n = e && !this.evaluatingObjects.has(e.from) ? nodeById(scene.graph, e.from) : undefined;
    if (!n) return null;
    this.evaluatingObjects.add(nodeId);
    try {
      return this.evalObject(scene, n, ctx);
    } finally {
      this.evaluatingObjects.delete(nodeId);
    }
  }

  /** Trail: where the followed object is at any scene time (its own position param: keys and modulators). */
  private leaderFn(scene: Scene, nodeId: string, ctx: FrameCtx): ((t: number) => THREE.Vector3) | null {
    const e = inputEdges(scene.graph, nodeId, 'object')[0];
    const n = e && nodeById(scene.graph, e.from);
    if (!n) return null;
    const at = this.paramsAtFn(scene, n, ctx);
    return (t) => new THREE.Vector3().fromArray(at(t).position ?? [0, 0, 0]);
  }

  /** A node's params at any scene time (keys and modulators), for things that look back or step through time. */
  private paramsAtFn(scene: Scene, n: GraphNode, ctx: FrameCtx): (t: number) => ParamValues {
    const project = this.project!;
    const songOffset = ctx.t - ctx.local;
    const prefix = `${scene.id}/${n.id}/`;
    const modded = !!project.modulators && Object.keys(project.modulators).some((k) => k.startsWith(prefix));
    return (t) => resolveParams(project, scene.id, n, t, modded ? this.modsAt(scene, t + songOffset, t) : undefined);
  }

  /** The spline wired into a node's input (evaluated for this frame), or null. */
  private splineInput(scene: Scene, nodeId: string, port: string, ctx: FrameCtx): SplineRef | null {
    const e = inputEdges(scene.graph, nodeId, port)[0];
    const n = e && nodeById(scene.graph, e.from);
    if (!n || n.type !== 'spline' || this.evaluatingObjects.has(n.id)) return null;
    this.evalObject(scene, n, ctx);
    const rt = this.objectRuntimes.get(n.id);
    return rt instanceof SplineRuntime ? rt.ref : null;
  }

  private heightTarget: THREE.WebGLRenderTarget | null = null;
  /** Terrain inputs: a height image read back from the GPU, or the music's spectrum. */
  private feedTerrain(scene: Scene, node: GraphNode, rt: TerrainRuntime, p: ParamValues, ctx: FrameCtx): void {
    const mode = Math.round(p.mode?.[0] ?? 0);
    rt.heightImage = null;
    rt.spectrum = null;
    if (mode === 2) {
      const tex = this.inputImage(scene, node.id, 'height', ctx);
      if (!tex) return;
      const n = Math.max(4, Math.min(256, Math.round(p.resolution?.[0] ?? 96)));
      if (!this.heightTarget || this.heightTarget.width !== n) {
        this.heightTarget?.dispose();
        this.heightTarget = makeTarget(n, n);
      }
      const copy = (this.copyMat ??= fullscreenMaterial('uniform sampler2D tSrc;\nvoid main() { outColor = texture(tSrc, vec2(vUv.x, 1.0 - vUv.y)); }', { tSrc: { value: null } }));
      copy.uniforms.tSrc.value = tex;
      this.pass.render(this.renderer, copy, this.heightTarget);
      const raw = new Uint16Array(n * n * 4);
      this.renderer.readRenderTargetPixels(this.heightTarget, 0, 0, n, n, raw);
      const data = new Float32Array(n * n);
      for (let i = 0; i < n * n; i++) data[i] = 0.2126 * THREE.DataUtils.fromHalfFloat(raw[i * 4]) + 0.7152 * THREE.DataUtils.fromHalfFloat(raw[i * 4 + 1]) + 0.0722 * THREE.DataUtils.fromHalfFloat(raw[i * 4 + 2]);
      // rebuild the mesh only when the heights changed (a still image is read once per frame but not rebuilt)
      let h = 2166136261;
      for (let i = 0; i < raw.length; i += 4) h = Math.imul(h ^ raw[i] ^ (raw[i + 1] << 8), 16777619);
      rt.heightImage = { data, w: n, h: n, key: String(h >>> 0) };
    } else if (mode === 3 && this.audio) {
      const audio = this.audio;
      const lo = Math.max(1, p.freqLow?.[0] ?? 40), hi = Math.max(lo * 1.01, p.freqHigh?.[0] ?? 8000);
      const ratio = hi / lo;
      rt.spectrum = (t, x) => {
        const f0 = lo * Math.pow(ratio, x), f1 = lo * Math.pow(ratio, Math.min(1, x + 0.02));
        return rangeLevelAt(audio, Math.round(t * SPECTRUM_RATE), f0, f1);
      };
    }
  }
  private copyMat: THREE.RawShaderMaterial | null = null;

  /** Field nodes wired into a node's "fields" input. */
  private fieldNodes(scene: Scene, nodeId: string): GraphNode[] {
    const out: GraphNode[] = [];
    for (const e of inputEdges(scene.graph, nodeId, 'fields')) {
      const n = nodeById(scene.graph, e.from);
      if (n?.type === 'field') (out.push(n), this.frameFields.add(n.id));
    }
    return out;
  }

  /** Modulator inputs at song time `song` (scene time `local`), for evaluating params away from the current frame. */
  private modsAt(scene: Scene, song: number, local: number): ModContext {
    const project = this.project!;
    const fft = fftBands(this.audio, song), beat = beatAt(song, project.bpm, project.beatOffset), hitAge = this.hits ? ageOf(this.hits, song) : Infinity, trackerAge = this.trackerAt(song);
    return { fft, beat, beatsPerBar: project.beatsPerBar, hitAge, trackerAge, signal: this.signalFn(scene, { t: song, local, beat, fft, hitAge, trackerAge }) };
  }

  /** The fields as they are at any scene time (keys and modulators; for particle flight and physics). */
  private fieldsAtFn(scene: Scene, nodes: GraphNode[], ctx: FrameCtx): (t: number) => Field[] {
    const project = this.project!;
    const songOffset = ctx.t - ctx.local;
    const modded = nodes.map((n) => {
      const prefix = `${scene.id}/${n.id}/`;
      return !!project.modulators && Object.keys(project.modulators).some((k) => k.startsWith(prefix));
    });
    // Object-shaped fields: the object's pose of this frame, carried by the field as it is at time t
    const shapes = new Map<string, { sdf: ObjectSdf | null; world: THREE.Matrix4 } | null>();
    return (t) => {
      const mods = modded.some(Boolean) ? this.modsAt(scene, t + songOffset, t) : undefined;
      return nodes.map((n, i) => {
        const f = makeField(resolveParams(project, scene.id, n, t, modded[i] ? mods : undefined), t);
        if (f.shape !== FIELD_SHAPE.object) return f;
        let sh = shapes.get(n.id);
        if (sh === undefined) {
          sh = this.fieldObject(scene, n, ctx);
          shapes.set(n.id, sh);
        }
        if (sh) setFieldObject(f, sh.sdf, sh.world);
        return f;
      });
    };
  }

  /** Everything a stepped flight depends on: the emitter's and the fields' params, keys and modulators. */
  private fieldSignature(scene: Scene, node: GraphNode, fields: GraphNode[], ctx: FrameCtx): string {
    const project = this.project!;
    const songOffset = ctx.t - ctx.local;
    const cached = this.fieldSigs.get(node.id);
    if (cached && cached.project === project && cached.songOffset === songOffset && cached.sync === this.syncGen) return cached.value;
    const part = (n: GraphNode) => {
      const prefix = `${scene.id}/${n.id}/`;
      const keyed = Object.entries(project.automation).filter(([k]) => k.startsWith(prefix));
      const mods = Object.entries(project.modulators ?? {}).filter(([k]) => k.startsWith(prefix));
      return [n.id, n.params, keyed, mods];
    };
    const value = JSON.stringify([part(node), fields.map(part), Math.round(songOffset * 1000), this.syncGen, project.bpm, project.beatOffset]);
    this.fieldSigs.set(node.id, { project, songOffset, sync: this.syncGen, value });
    return value;
  }

  /** Particles: bring the emitter's birth records up to this frame (deterministic, see render/particles.ts). */
  private emitParticles(scene: Scene, node: GraphNode, rt: ParticleRuntime, params: ParamValues, ctx: FrameCtx): void {
    const project = this.project!;
    const songOffset = ctx.t - ctx.local;
    const prefix = `${scene.id}/${node.id}/`;
    const hasMods = !!project.modulators && Object.keys(project.modulators).some((k) => k.startsWith(prefix));
    const host: EmitHost = {
      paramsAt: (t) => {
        const song = t + songOffset;
        let mods: ModContext | undefined;
        if (hasMods) {
          const fft = fftBands(this.audio, song), beat = beatAt(song, project.bpm, project.beatOffset), hitAge = this.hits ? ageOf(this.hits, song) : Infinity, trackerAge = this.trackerAt(song);
          mods = { fft, beat, beatsPerBar: project.beatsPerBar, hitAge, trackerAge, signal: this.signalFn(scene, { t: song, local: t, beat, fft, hitAge, trackerAge }) };
        }
        return resolveParams(project, scene.id, node, t, mods);
      },
      beatAt: (t) => beatAt(t + songOffset, project.bpm, project.beatOffset),
      hitAgeAt: (t) => (this.hits ? ageOf(this.hits, t + songOffset) : Infinity),
    };
    // bursts on beats / hits depend on where the clip sits in the song
    const cached = this.emitSigs.get(node.id);
    let signature: string;
    if (cached && cached.project === project && cached.songOffset === songOffset && cached.sync === this.syncGen) signature = cached.value;
    else {
      signature = emitSignature(project, scene.id, node, [Math.round(songOffset * 1000), this.syncGen]);
      this.emitSigs.set(node.id, { project, songOffset, sync: this.syncGen, value: signature });
    }
    rt.simulate(ctx.local, host, signature, params);
  }

  /** Resolves once everything the project needs to render is loaded (the physics engines, 2D text fonts). Await before exporting. */
  async prepare(): Promise<void> {
    const project = this.project;
    if (project?.scenes.some((s) => s.graph.nodes.some(usesPhysics))) await loadRapier();
    if (project?.scenes.some((s) => s.graph.nodes.some((n) => n.type === 'physics2d'))) await loadRapier2D();
    // text needs its font's outlines (an empty first frame would leave 2D text shapes out of 2D physics, and the
    // warm-up would have no letters to build)
    const fontKeys = new Set<string>();
    for (const s of project?.scenes ?? []) for (const n of s.graph.nodes) if (n.type === 'textShape' || n.type === 'text') fontKeys.add(String(n.data.fontAssetId ?? DEFAULT_FONT) || DEFAULT_FONT);
    await Promise.all([...fontKeys].map(loadFont));
  }

  // ---------- warm-up ----------

  /**
   * What has been drawn ahead of time: by scene (one engine draws them all), or by clip on a layered timeline (each
   * clip has an engine of its own), with the scene object and the inputs generation it was drawn with.
   */
  private warmed = new Map<string, { scene: Scene; inputs: number }>();
  /** bumped when images, models or fonts change, so scenes are drawn again with them */
  private inputsGen = 0;

  /**
   * Draw one scene ahead of its first real frame, with the engine that will draw it, so that frame doesn't stall: every
   * node's setup (shaders compiled and linked, images uploaded, geometry, physics worlds, text, render targets) is done
   * here instead of at the transition. The next clip to start after `now` goes first; with `now`, clips playing then
   * are skipped (they are being drawn anyway). Returns false when there was nothing to do.
   *
   * Call it before a frame is rendered (it uses the frame's working state), once a frame, or in a loop before playback
   * (awaiting a frame between calls).
   */
  warmUp(now = Number.NaN): boolean {
    const project = this.project;
    if (!project) return false;
    // VJ mode draws every scene with this engine, layered timeline or not
    const layered = !this.live && isLayered(project);
    const from = Number.isFinite(now) ? now : 0;
    const playing = Number.isFinite(now) ? activeClips(project, now) : [];
    let pick: { key: string; scene: Scene; clip?: Clip; order: number } | null = null;
    const consider = (key: string, scene: Scene, order: number, clip?: Clip) => {
      const done = this.warmed.get(key);
      if (done && done.scene === scene && done.inputs === this.inputsGen) return;
      if (!pick || order < pick.order) pick = { key, scene, clip, order };
    };
    for (const clip of project.timeline.clips) {
      const scene = project.scenes.find((s) => s.id === clip.sceneId);
      if (!scene || playing.some((c) => (layered ? c.id === clip.id : c.sceneId === clip.sceneId))) continue;
      // upcoming clips by how soon they start, then ones already past (they can be scrubbed back to)
      consider(layered ? clip.id : scene.id, scene, clip.start >= from ? clip.start - from : 1e9 + clip.start, clip);
    }
    // scenes on no clip (VJ mode plays them)
    if (!layered) for (const scene of project.scenes) if (!project.timeline.clips.some((c) => c.sceneId === scene.id)) consider(scene.id, scene, 2e9);
    if (!pick) return false;
    const { key, scene, clip } = pick as { key: string; scene: Scene; clip?: Clip };
    const t = clip ? clip.start + Math.min(clip.duration / 2, 1 / 120) : 0;
    const local = clip ? clipLocalTime(clip, t) : 0;
    const target = this.renderer.getRenderTarget();
    if (layered && clip) {
      const evaluator = this.clipEngine(clip);
      evaluator.syncPreviewInputs(this);
      evaluator.park();
      evaluator.warmScene(scene, t, local);
      evaluator.park();
    } else this.warmScene(scene, t, local);
    this.renderer.setRenderTarget(target);
    this.warmed.set(key, { scene, inputs: this.inputsGen });
    return true;
  }

  /** set while warmScene draws (3D renders then compile every material, not only the ones in view) */
  private warming = false;

  private warmScene(scene: Scene, t: number, local: number): void {
    const info = this.beginTimelineFrame(t);
    const ctx: FrameCtx = { t, local, beat: info.beat, fft: info.fft, hitAge: info.hitAge, trackerAge: info.trackerAge };
    this.warming = true;
    try {
      this.prefillHistories(scene, ctx);
      this.evalSceneOutput(scene.id, ctx);
    } finally {
      this.warming = false;
    }
  }

  /** A clip engine that isn't drawing: tiny render targets and no simulation state, everything else kept for its next turn. */
  private park(): void {
    this.resizeTargets(PARK_WIDTH, Math.max(1, Math.round((PARK_WIDTH * 9) / 16)));
    for (const rt of this.imageRuntimes.values()) if (rt.kind === 'shader' && rt.sim) (rt.sim.dispose(), (rt.sim = undefined));
  }

  /** The engine drawing a clip of a layered timeline (separate runtimes give copies of a scene their own feedback and physics). */
  private clipEngine(clip: Clip): Engine {
    let evaluator = this.clipEngines.get(clip.id);
    if (!evaluator) {
      evaluator = new Engine(this.renderer);
      this.clipEngines.set(clip.id, evaluator);
    }
    return evaluator;
  }

  private renderText2D(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'text2d') {
      if (rt) this.disposeImageRuntime(rt);
      const text = new Text2DRuntime(this.width, this.height);
      rt = { kind: 'text2d', text, pp: text.pp };
      this.imageRuntimes.set(node.id, rt);
    }
    const bg = this.inputImage(scene, node.id, 'image', ctx);
    return rt.text.render(this.renderer, this.pass, bg, [this.width, this.height], this.params(scene, node, ctx), node.data, ctx.local);
  }

  private renderScroller(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'scroller') {
      if (rt) this.disposeImageRuntime(rt);
      const scroller = new ScrollerRuntime(this.width, this.height);
      rt = { kind: 'scroller', scroller, pp: scroller.pp };
      this.imageRuntimes.set(node.id, rt);
    }
    const bg = this.inputImage(scene, node.id, 'image', ctx);
    return rt.scroller.render(this.renderer, this.pass, bg, [this.width, this.height], this.params(scene, node, ctx), node.data, ctx.local);
  }

  private renderBloom(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'bloom') {
      if (rt) this.disposeImageRuntime(rt);
      rt = { kind: 'bloom', bloom: new Bloom(this.width, this.height), pp: new PingPong(this.width, this.height) };
      this.imageRuntimes.set(node.id, rt);
    }
    const input = this.inputImage(scene, node.id, 'image', ctx);
    if (!input) return null;
    const p = this.params(scene, node, ctx);
    const emission = this.inputImage(scene, node.id, 'emission', ctx);
    rt.bloom.render(this.renderer, this.pass, input, [this.width, this.height], rt.pp.write, {
      threshold: p.threshold?.[0] ?? 0.6,
      strength: p.strength?.[0] ?? 0.8,
      radius: p.radius?.[0] ?? 0.6,
      tint: p.tint ?? [1, 1, 1],
    }, emission);
    rt.pp.swap();
    return rt.pp.read.texture;
  }

  private renderRetro(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'retro') {
      if (rt) this.disposeImageRuntime(rt);
      rt = { kind: 'retro', retro: new RetroMachine(), pp: new PingPong(this.width, this.height) };
      this.imageRuntimes.set(node.id, rt);
    }
    const input = this.inputImage(scene, node.id, 'image', ctx);
    if (!input) return null;
    const p = this.params(scene, node, ctx);
    const f = (k: string, d: number) => p[k]?.[0] ?? d;
    const cs = p.customSize ?? [320, 200];
    rt.retro.render(this.renderer, this.pass, input, [this.width, this.height], rt.pp.write, {
      machine: f('machine', 0),
      brightness: f('brightness', 0),
      contrast: f('contrast', 1),
      saturation: f('saturation', 1.2),
      ditherSize: f('ditherSize', 2),
      ditherAmount: f('ditherAmount', 0.6),
      colours: f('colours', 0),
      background: f('background', 0) - 1,
      fit: f('fit', 1),
      border: p.borderColor ?? [0, 0, 0],
      amount: f('amount', 1),
      custom: { width: cs[0], height: cs[1], colours: f('customColours', 16), bits: f('customBits', 4) },
    });
    rt.pp.swap();
    return rt.pp.read.texture;
  }

  private renderPixelSort(scene: Scene, node: GraphNode, ctx: FrameCtx): THREE.Texture | null {
    let rt = this.imageRuntimes.get(node.id);
    if (!rt || rt.kind !== 'pixelsort') {
      if (rt) this.disposeImageRuntime(rt);
      rt = { kind: 'pixelsort', sort: new PixelSort(), pp: new PingPong(this.width, this.height) };
      this.imageRuntimes.set(node.id, rt);
    }
    const input = this.inputImage(scene, node.id, 'image', ctx);
    if (!input) return null;
    const mask = this.inputImage(scene, node.id, 'mask', ctx);
    const p = this.params(scene, node, ctx);
    const f = (k: string, d: number) => p[k]?.[0] ?? d;
    rt.sort.render(this.renderer, this.pass, input, mask, [this.width, this.height], rt.pp.write, {
      axis: f('direction', 0),
      sortBy: f('sortBy', 0),
      reverse: f('reverse', 0) > 0.5,
      lo: f('lo', 0.25),
      hi: f('hi', 0.85),
      invert: f('invert', 0) > 0.5,
      maxLen: f('maxLength', 400),
      randomness: f('randomness', 0.5),
      progress: f('progress', 1),
      amount: f('amount', 1),
    });
    rt.pp.swap();
    return rt.pp.read.texture;
  }

  // ---------- frame ----------

  private beginTimelineFrame(t: number): FrameInfo {
    const project = this.project;
    const fft = fftBands(this.audio, t);
    const beat = project ? beatAt(t, project.bpm, project.beatOffset) : 0;
    const hitAge = this.hits ? ageOf(this.hits, t) : Infinity;
    const trackerAge = this.trackerAt(t);
    const info: FrameInfo = { t, beat, fft, sceneId: null, hitAge, trackerAge };
    this.lastFrame = info;
    this.frameParams.clear();
    this.frameObjects.clear();
    this.frameCameras.clear();
    this.frameFields.clear();
    this.frameFieldShapes.clear();
      this.frameShapeXf.clear();
      this.frame2DView = null;
      this.frameShapes2D = [];
    this.lastCamera = this.lastSceneCamera = null;
    this.memo.clear();
    this.shapeMemo.clear();
    this.effectorMemo.clear();
    this.evaluating.clear();
    this.live = false;
    this.renderer.setClearColor(0x000000, 1);
    return info;
  }

  /** Render one image port in the graph preview, with its inputs and without downstream nodes. */
  renderNodeAt(t: number, sceneId: string, nodeId: string, port: string, clipId?: string | null): boolean {
    const project = this.project;
    const scene = project?.scenes.find((item) => item.id === sceneId);
    const node = scene && nodeById(scene.graph, nodeId);
    const info = this.beginTimelineFrame(t);
    if (!project || !scene || !node || NODE_TYPES[node.type]?.outputs[port] !== 'image') {
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      return false;
    }
    const clip = referenceClip(project, sceneId, t, clipId);
    const local = clip ? clipLocalTime(clip, Math.max(clip.start, Math.min(t, clip.start + clip.duration))) : 0;
    const ctx: FrameCtx = { t, local, beat: info.beat, fft: info.fft, hitAge: info.hitAge, trackerAge: info.trackerAge };
    info.sceneId = scene.id;
    this.prefillHistories(scene, ctx);
    const texture = this.evalImage(scene, node, ctx, port);
    this.presentPreview(texture);
    return !!texture;
  }

  private presentPreview(texture: THREE.Texture | null): void {
    const u = this.composite.uniforms;
    u.uA.value = this.black;
    u.uB.value = texture ?? this.black;
    u.uMix.value = 1;
    u.uType.value = 0;
    u.uFade.value = 0;
    (u.uFadeColor.value as THREE.Vector3).set(0, 0, 0);
    (u.uResolution.value as THREE.Vector2).set(this.width, this.height);
    this.pass.render(this.renderer, this.composite, null);
  }

  /** Clip engines not in `active` are parked while their clip is still on the timeline (`keep`), otherwise disposed. */
  private releaseClipEngines(active: readonly Clip[] = [], keep = false): void {
    const ids = new Set(active.map((clip) => clip.id));
    const onTimeline = keep && this.project ? new Set(this.project.timeline.clips.map((clip) => clip.id)) : null;
    for (const [id, evaluator] of this.clipEngines) {
      if (ids.has(id)) continue;
      if (onTimeline?.has(id)) {
        evaluator.park();
        continue;
      }
      evaluator.dispose();
      this.clipEngines.delete(id);
      this.warmed.delete(id);
    }
    if (!ids.size && this.timelineLayers) {
      this.timelineLayers.dispose();
      this.timelineLayers = null;
    }
  }

  private layeredOutput(clips: Clip[], info: FrameInfo): THREE.Texture {
    const { t, beat, fft, hitAge, trackerAge } = info;
    const project = this.project!;
    let below: THREE.Texture = this.black;
    let hasBelow = false;
    this.releaseClipEngines(clips, true);
    for (let i = clips.length - 1; i >= 0; i--) {
      const clip = clips[i];
      const scene = project.scenes.find((s) => s.id === clip.sceneId);
      if (!scene) continue;
      const evaluator = this.clipEngine(clip);
      evaluator.resizeTargets(this.width, this.height);
      evaluator.syncPreviewInputs(this);
      evaluator.editorView = this.editorView;
      evaluator.beginTimelineFrame(t);
      const ctx: FrameCtx = { t, local: clipLocalTime(clip, t), beat, fft, hitAge, trackerAge };
      evaluator.prefillHistories(scene, ctx);
      const texture = evaluator.evalSceneOutput(scene.id, ctx);

      // Viewport tools operate on the top clip's render, even if its graph also appears below.
      if (i === 0) {
        this.lastCamera = evaluator.lastCamera;
        this.lastSceneCamera = evaluator.lastSceneCamera;
        for (const [id, p] of evaluator.frameParams) this.frameParams.set(id, p);
        for (const [id, object] of evaluator.frameObjects) this.frameObjects.set(id, object);
        for (const [id, camera] of evaluator.frameCameras) this.frameCameras.set(id, camera);
        for (const id of evaluator.frameFields) this.frameFields.add(id);
        for (const [id, shape] of evaluator.frameFieldShapes) this.frameFieldShapes.set(id, shape);
      }

      const mode = clip.blendMode ?? 'normal';
      if (!texture && mode !== 'normal') continue;
      const blend = hasBelow || mode === 'alpha' ? CLIP_BLEND_CODES[mode] ?? 0 : 0;
      const { type, mix } = clipTransition(clip, t);
      if (blend === 0 && type === 'cut') {
        below = texture ?? this.black;
      } else {
        const layers = (this.timelineLayers ??= new PingPong(this.width, this.height));
        const u = this.composite.uniforms;
        u.uA.value = type === 'fadeblack' ? this.black : below;
        u.uB.value = texture ?? this.black;
        u.uBelow.value = below;
        u.uBlend.value = blend;
        u.uMix.value = mix;
        u.uType.value = TRANSITION_CODES[type];
        u.uFade.value = 0;
        (u.uResolution.value as THREE.Vector2).set(this.width, this.height);
        this.pass.render(this.renderer, this.composite, layers.write);
        layers.swap();
        below = layers.read.texture;
      }
      hasBelow = true;
    }
    this.composite.uniforms.uBlend.value = 0;
    this.composite.uniforms.uBelow.value = this.black;
    return below;
  }

  /** Render the timeline, or isolate an active scene covered by another clip for editing. */
  renderAt(t: number, editSceneId?: string | null): FrameInfo {
    const project = this.project;
    const info = this.beginTimelineFrame(t);
    const { beat, fft, hitAge, trackerAge } = info;
    const r = this.renderer;
    const clips = project ? activeClips(project, t) : [];
    const layered = isLayered(project);
    if (!layered || !clips.length) this.releaseClipEngines([], layered);
    const top = clips[0];
    const editClip = editSceneId && top?.sceneId !== editSceneId ? clips.find((clip) => clip.sceneId === editSceneId) : undefined;
    const editScene = editClip && project?.scenes.find((scene) => scene.id === editClip.sceneId);
    if (editClip && editScene) {
      if (layered) this.releaseClipEngines(clips, true);
      info.sceneId = editScene.id;
      info.isolatedScene = true;
      const ctx: FrameCtx = { t, local: clipLocalTime(editClip, t), beat, fft, hitAge, trackerAge };
      this.prefillHistories(editScene, ctx);
      this.presentPreview(this.evalSceneOutput(editScene.id, ctx));
      return info;
    }
    const topScene = top && project!.scenes.find((s) => s.id === top.sceneId);
    if (!project || !top || !topScene) {
      r.setRenderTarget(null);
      r.clear();
      return info;
    }
    info.sceneId = topScene.id;
    const cu = this.composite.uniforms;
    if (layered) {
      cu.uB.value = this.layeredOutput(clips, info);
      cu.uA.value = this.black;
      cu.uMix.value = 1;
      cu.uType.value = 0;
    } else {
      const topCtx: FrameCtx = { t, local: clipLocalTime(top, t), beat, fft, hitAge, trackerAge };
      this.prefillHistories(topScene, topCtx);
      const below = clips[1];
      const belowScene = below && below.sceneId !== topScene.id ? project.scenes.find((s) => s.id === below.sceneId) : undefined;
      const belowCtx = below && { ...topCtx, local: clipLocalTime(below, t) };
      if (belowScene && belowCtx) this.prefillHistories(belowScene, belowCtx);
      const topTex = this.evalSceneOutput(topScene.id, topCtx);
      const { type, mix } = clipTransition(top, t);
      const under = type !== 'cut' && type !== 'fadeblack' && belowScene && belowCtx
        ? this.evalSceneOutput(belowScene.id, belowCtx) : null;
      cu.uA.value = under ?? this.black;
      cu.uB.value = topTex ?? this.black;
      cu.uMix.value = mix;
      cu.uType.value = TRANSITION_CODES[type];
    }
    // master fade (global, song time)
    const video = project.master.find((n) => n.type === 'video');
    const vp = video ? resolveParams(project, MASTER_SCOPE, video, t, { fft, beat, beatsPerBar: project.beatsPerBar, hitAge, trackerAge }) : {};
    cu.uFade.value = vp.fade?.[0] ?? 0;
    (cu.uFadeColor.value as THREE.Vector3).fromArray(vp.fadeColor ?? [0, 0, 0]);
    (cu.uResolution.value as THREE.Vector2).set(this.width, this.height);
    this.pass.render(r, this.composite, null);
    return info;
  }

  /**
   * VJ mode: render scenes by their own running time instead of the timeline, with live audio values.
   * Composes b over a exactly like timeline transitions do.
   */
  renderLive(f: LiveFrame): FrameInfo {
    this.releaseClipEngines();
    this.live = true;
    const info: FrameInfo = { t: f.t, beat: f.beat, fft: f.fft, sceneId: f.b?.sceneId ?? f.a?.sceneId ?? null, hitAge: f.hitAge };
    this.lastFrame = info;
    this.frameParams.clear();
    this.frameObjects.clear();
    this.frameCameras.clear();
    this.frameFields.clear();
    this.frameFieldShapes.clear();
      this.frameShapeXf.clear();
      this.frame2DView = null;
      this.frameShapes2D = [];
    this.lastCamera = this.lastSceneCamera = null;
    this.memo.clear();
    this.shapeMemo.clear();
    this.effectorMemo.clear();
    this.evaluating.clear();
    // live audio texture for 'Music' channels (marking it current so the song analysis isn't used)
    if (f.audioTex && f.audioTex.length >= this.audioData.length) this.audioData.set(f.audioTex.subarray(0, this.audioData.length));
    else (this.audioData.fill(0, 0, AUDIO_TEX_WIDTH), this.audioData.fill(128, AUDIO_TEX_WIDTH));
    this.audioTex.needsUpdate = true;
    // live: mono wave on both stereo rows
    this.stereoData.set(this.audioData.subarray(AUDIO_TEX_WIDTH, AUDIO_TEX_WIDTH * 2));
    this.stereoData.copyWithin(AUDIO_TEX_WIDTH, 0, AUDIO_TEX_WIDTH);
    this.stereoTex.needsUpdate = true;
    this.stereoFrameT = f.t;
    this.audioFrameT = f.t;
    const r = this.renderer;
    r.setClearColor(0x000000, 1);
    if (!this.project) {
      r.setRenderTarget(null);
      r.clear();
      return info;
    }
    const ctxOf = (s: LiveScene) => ({ t: f.t, local: s.local, keyT: s.keyT, beat: f.beat, fft: f.fft, hitAge: f.hitAge });
    const texB = f.b ? this.evalSceneOutput(f.b.sceneId, ctxOf(f.b)) : null;
    const texA = f.a && f.mix < 1 && f.a.sceneId !== f.b?.sceneId ? this.evalSceneOutput(f.a.sceneId, ctxOf(f.a)) : null;
    const cu = this.composite.uniforms;
    let mix = Math.max(0, Math.min(1, f.mix));
    let A = texA ?? this.black;
    let B = texB ?? this.black;
    if (f.type === 'fadeblack' && mix < 1) {
      // first half: a fades to black; second half: b fades in from black
      if (mix < 0.5) (B = this.black), (mix *= 2);
      else (A = this.black), (mix = (mix - 0.5) * 2);
    }
    cu.uA.value = A;
    cu.uB.value = B;
    cu.uMix.value = mix;
    cu.uType.value = f.mix >= 1 ? 0 : TRANSITION_CODES[f.type];
    cu.uFade.value = f.fade;
    (cu.uFadeColor.value as THREE.Vector3).fromArray(f.fadeColor);
    (cu.uResolution.value as THREE.Vector2).set(this.width, this.height);
    this.pass.render(r, this.composite, null);
    return info;
  }

  dispose(): void {
    this.releaseClipEngines();
    for (const rt of this.imageRuntimes.values()) this.disposeImageRuntime(rt);
    for (const rt of this.objectRuntimes.values()) rt.dispose();
    for (const sim of this.physics2d.values()) sim.dispose();
    this.physics2d.clear();
    for (const t of [...this.images.values(), ...this.imageVariants.values()]) t.dispose();
    if (this.ownsRenderer && this.envMap) (this.envMap.dispose(), roomEnvs.delete(this.renderer));
    this.composite.dispose();
    this.black.dispose();
    this.audioTex.dispose();
    this.stereoTex.dispose();
    for (const { env, sky } of this.assetEnvs.values()) { env.dispose(); sky.dispose(); }
    this.pass.dispose();
    this.heightTarget?.dispose();
    if (this.ownsRenderer) this.renderer.dispose();
    this.stopFontListener();
  }
}

/** Object nodes feeding a node through "object" inputs (an Array's source, and its source...). */
function upstreamObjects(scene: Scene, node: GraphNode): GraphNode[] {
  const out: GraphNode[] = [];
  const seen = new Set([node.id]);
  let cur: GraphNode | undefined = node;
  while (cur) {
    const e: GraphEdge | undefined = inputEdges(scene.graph, cur.id, 'object')[0];
    const next: GraphNode | undefined = e && !seen.has(e.from) ? nodeById(scene.graph, e.from) : undefined;
    if (next) (seen.add(next.id), out.push(next));
    cur = next;
  }
  return out;
}
