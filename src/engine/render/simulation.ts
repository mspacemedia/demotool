import * as THREE from 'three';
import { fullscreenMaterial, type FullscreenPass } from './passes';

/*
 * Seek-safe simulations (`#pragma simulate`) and frame history (`uHistory`).
 *
 * A simulation's state at clip time t is defined as: start from black at step 0 and run floor(t · rate) fixed
 * steps. Playing forward just runs the few new steps. A jump restores the nearest snapshot at or before the
 * target (kept every so often while running) and steps on from there, so the editor, the player and the video
 * export all see the same picture whatever order frames are drawn in.
 */

/** Which steps to keep snapshots of, within a memory budget (pure, so it can be tested). */
export class SnapshotPlan {
  /** steps of the snapshots kept, ascending */
  steps: number[] = [];
  every: number;

  constructor(
    every: number,
    readonly max: number,
  ) {
    this.every = Math.max(1, Math.round(every));
  }

  /** Where to continue from to reach target: the current step, a snapshot, or -1 (start over from black). */
  start(current: number, target: number): { from: number; restore: boolean } {
    let best = -1;
    for (const s of this.steps) if (s <= target) best = s;
    if (current >= 0 && current <= target && current >= best) return { from: current, restore: false };
    return { from: best, restore: best >= 0 };
  }

  /** After running step s: should it be kept? Returns the steps to drop (when the budget is full, every other one). */
  wants(s: number): boolean {
    return s > 0 && s % this.every === 0 && !this.steps.includes(s);
  }

  add(s: number): number[] {
    let dropped: number[] = [];
    if (this.steps.length >= this.max) {
      this.every *= 2;
      dropped = this.steps.filter((x) => x % this.every !== 0);
      this.steps = this.steps.filter((x) => x % this.every === 0);
      if (s % this.every !== 0) return [...dropped, s];
    }
    this.steps.push(s);
    this.steps.sort((a, b) => a - b);
    return dropped;
  }

  /** Forget snapshots after a step (they belong to an old run, e.g. after a reset). */
  clear(): void {
    this.steps = [];
  }
}

const COPY = `
uniform sampler2D tSrc;
void main() { outColor = texture(tSrc, vUv); }
`;

const floatTarget = (w: number, h: number) =>
  new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });

const SNAPSHOT_BUDGET = 256 * 1024 * 1024;

export class SimState {
  read: THREE.WebGLRenderTarget;
  write: THREE.WebGLRenderTarget;
  /** steps already run into read (-1 = none yet) */
  step = -1;
  signature = '';
  plan: SnapshotPlan;
  private snaps = new Map<number, THREE.WebGLRenderTarget>();
  private pool: THREE.WebGLRenderTarget[] = [];
  private copy = fullscreenMaterial(COPY, { tSrc: { value: null } });

  constructor(
    readonly width: number,
    readonly height: number,
    readonly rate: number,
  ) {
    this.read = floatTarget(width, height);
    this.write = floatTarget(width, height);
    const bytes = width * height * 16;
    this.plan = new SnapshotPlan(rate * 0.5, Math.max(2, Math.min(16, Math.floor(SNAPSHOT_BUDGET / bytes))));
  }

  swap(): void {
    [this.read, this.write] = [this.write, this.read];
  }

  /** Clear the state to black (step 0 starts from here) and forget every snapshot. */
  reset(renderer: THREE.WebGLRenderer): void {
    for (const t of [this.read, this.write]) {
      renderer.setRenderTarget(t);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
    }
    renderer.setClearColor(0x000000, 1);
    for (const [, t] of this.snaps) this.pool.push(t);
    this.snaps.clear();
    this.plan.clear();
    this.step = -1;
  }

  restore(renderer: THREE.WebGLRenderer, pass: FullscreenPass, s: number): void {
    const t = this.snaps.get(s);
    if (!t) return this.reset(renderer);
    this.copy.uniforms.tSrc.value = t.texture;
    pass.render(renderer, this.copy, this.read);
    this.step = s;
  }

  /** Call after each step: keeps a snapshot when the plan wants one. */
  afterStep(renderer: THREE.WebGLRenderer, pass: FullscreenPass): void {
    const s = this.step;
    if (!this.plan.wants(s)) return;
    for (const d of this.plan.add(s)) {
      const t = this.snaps.get(d);
      if (t) (this.pool.push(t), this.snaps.delete(d));
      if (d === s) return;
    }
    const t = this.pool.pop() ?? floatTarget(this.width, this.height);
    this.copy.uniforms.tSrc.value = this.read.texture;
    pass.render(renderer, this.copy, t);
    this.snaps.set(s, t);
  }

  dispose(): void {
    this.read.dispose();
    this.write.dispose();
    for (const [, t] of this.snaps) t.dispose();
    for (const t of this.pool) t.dispose();
    this.copy.dispose();
  }
}

/**
 * The last N frames of a node's iChannel0 input on a fixed 60-a-second grid of clip time, in the layers of an
 * array texture (frame f lives in layer f mod N).
 */
export class FrameHistory {
  readonly target: THREE.WebGLArrayRenderTarget;
  private frames: Int32Array;
  private copy = fullscreenMaterial(COPY, { tSrc: { value: null } });
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(
    readonly width: number,
    readonly height: number,
    readonly count: number,
  ) {
    this.target = new THREE.WebGLArrayRenderTarget(width, height, count, { depthBuffer: false });
    this.target.texture.minFilter = THREE.LinearFilter;
    this.target.texture.magFilter = THREE.LinearFilter;
    this.target.texture.generateMipmaps = false;
    this.frames = new Int32Array(count).fill(-1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.copy);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  static readonly FPS = 60;

  has(frame: number): boolean {
    return this.frames[frame % this.count] === frame;
  }

  /** Drop every frame (they will be drawn again). */
  forget(): void {
    this.frames.fill(-1);
  }

  layer(frame: number): number {
    return frame % this.count;
  }

  record(renderer: THREE.WebGLRenderer, tex: THREE.Texture | null, frame: number): void {
    const layer = frame % this.count;
    renderer.setRenderTarget(this.target, layer);
    if (tex) {
      this.copy.uniforms.tSrc.value = tex;
      renderer.render(this.scene, this.camera);
    } else {
      renderer.setClearColor(0x000000, 1);
      renderer.clear();
    }
    renderer.setRenderTarget(null);
    this.frames[layer] = frame;
  }

  dispose(): void {
    this.target.dispose();
    this.copy.dispose();
    (this.scene.children[0] as THREE.Mesh).geometry.dispose();
  }
}
