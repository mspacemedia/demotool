import * as RAPIER from '@dimforge/rapier2d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultParams, paramSpecs } from '../graph/graph';
import { makeNode } from '../graph/ops';
import type { ParamValues } from '../project';
import { apply, ellipsePaths, mul, rectPath, trs } from '../shape2d/geom';
import { duplicate, evalShapeNode, type ShapeInputs } from '../shape2d/nodes';
import { body, pin, rope, sagPoints } from '../shape2d/physicsNodes';
import type { Shape2 } from '../shape2d/types';
import { decompose, PhysicsSim2D, poseXf, throughLines, type Sim2DHost } from './sim2d';
import { Snapshots } from './snapshots';

const P = (type: string, over: ParamValues = {}): ParamValues => ({ ...defaultParams(type), ...over });
const noInputs: ShapeInputs = { shapes: () => [] };
const ball = (x: number, y: number, r = 20): Shape2 => ({ ...evalShapeNode(makeNode('ellipse2d'), P('ellipse2d', { radius2: [r, r] }), noInputs)[0], xf: [1, 0, 0, 1, x, y] });

function host(bodies: (t: number) => Shape2[], over: ParamValues = {}, obstacles: (t: number) => Shape2[] = () => []): Sim2DHost {
  const p = P('physics2d', over);
  return { paramsAt: () => p, bodiesAt: bodies, obstaclesAt: obstacles, beatAt: (t) => t * 2, beatsPerBar: 4 };
}
const still = { animated: false, obstaclesMove: false };

beforeAll(async () => {
  await RAPIER.init();
});

describe('2D physics nodes', () => {
  it('Physics 2D, Rope 2D and Pin 2D have unique param names', () => {
    for (const type of ['physics2d', 'rope2d', 'pin2d', 'body2d']) {
      const names = paramSpecs(makeNode(type)).map((s) => s.name);
      expect(new Set(names).size, type).toBe(names.length);
    }
  });

  it('splits a transform into pose and shape, and puts it back', () => {
    const xf = mul(trs(30, -20, 0.7, 1, 1), [2, 0, 0.5, 1.5, 0, 0]);
    const { x, y, angle, S } = decompose(xf);
    poseXf(x, y, angle, S).forEach((v, i) => expect(v).toBeCloseTo(xf[i]));
  });

  it('lays a slack rope out as a sag of the right length', () => {
    const pts = sagPoints([-100, 0], [100, 0], 300, 30);
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    expect(len).toBeCloseTo(300, -1);
    expect(pts[0]).toEqual([-100, 0]);
    expect(pts[30][0]).toBeCloseTo(100);
    // it hangs down
    expect(pts[15][1]).toBeLessThan(-50);
  });

  it('Rope 2D: links joined end to end, pinned at both ends, optionally drawn as a line', () => {
    const links = rope('r', P('rope2d', { count: [4] }), []);
    expect(links).toHaveLength(4);
    expect(links.map((l) => l.body!.id)).toEqual(['r:0', 'r:1', 'r:2', 'r:3']);
    expect(links[0].body!.joints).toHaveLength(1);
    expect(links[0].body!.joints![0].to).toBeUndefined();
    expect(links[1].body!.joints![0].to).toBe('r:0');
    expect(links[3].body!.joints).toHaveLength(2);
    // joint anchors meet: the end of link 0 is the start of link 1
    const j = links[1].body!.joints![0];
    const a = apply(links[1].xf, ...j.anchor), b = apply(links[0].xf, ...j.target);
    expect(a[0]).toBeCloseTo(b[0]);
    expect(a[1]).toBeCloseTo(b[1]);
    const asLine = rope('r', P('rope2d', { count: [4], drawAs: [1] }), []);
    expect(asLine).toHaveLength(5);
    expect(throughLines(asLine)).toHaveLength(1);
    expect(throughLines(asLine)[0].paths[0].pts.length).toBeGreaterThan(8);
  });

  it('Pin 2D tags shapes with joints; Duplicator copies get their own body ids', () => {
    const [pinned] = pin('p', P('pin2d'), [[ball(0, 0)]], []);
    expect(pinned.body!.joints![0]).toMatchObject({ inPlace: true, anchor: [0, 50] });
    const copies = duplicate(P('duplicator', { distribution: [0], count: [3] }), [rope('r', P('rope2d', { count: [2] }), [])], null);
    const ids = copies.map((c) => c.body!.id);
    expect(new Set(ids).size).toBe(6);
    expect(copies[3].body!.joints![0].to).toBe('r:0/1');
  });
});

describe('2D physics simulation', () => {
  it('a ball falls and comes to rest on the floor', () => {
    const sim = new PhysicsSim2D(RAPIER);
    const h = host(() => [ball(0, 200)], { bounce: [0] });
    expect(sim.posesAt(0, 'a', still, h)![1]).toBeCloseTo(200);
    const rest = sim.posesAt(4, 'a', still, h)!;
    expect(rest[1]).toBeCloseTo(-540 + 20, -1);
    // the shape follows the body
    const [moved] = sim.apply([ball(0, 200)], rest);
    expect(moved.xf[5]).toBeCloseTo(rest[1]);
    sim.dispose();
  });

  it('is the same at a time however it got there (seek back, step forward, fresh)', () => {
    const shapes = () => Array.from({ length: 12 }, (_, i) => ({ ...ball(-200 + i * 35, 100 + (i % 3) * 60, 15), paths: i % 2 ? [rectPath(30, 30, 0)] : ellipsePaths(15, 15, 0, 360, 0) }));
    const h = host(shapes, { jitterVelocity: [300, 300], jitterSpin: [200] });
    const a = new PhysicsSim2D(RAPIER);
    for (let t = 0; t <= 3; t += 1 / 60) a.posesAt(t, 's', still, h);
    const played = Array.from(a.posesAt(3, 's', still, h)!);
    a.posesAt(1.234, 's', still, h);
    const back = Array.from(a.posesAt(3, 's', still, h)!);
    const b = new PhysicsSim2D(RAPIER);
    const fresh = Array.from(b.posesAt(3, 's', still, h)!);
    expect(back).toEqual(played);
    expect(fresh).toEqual(played);
    a.dispose();
    b.dispose();
  });

  it('a pinned rope hangs from its pins', () => {
    const sim = new PhysicsSim2D(RAPIER);
    const links = rope('r', P('rope2d', { count: [10], from: [-200, 300], to: [200, 300], slack: [1.3] }), []);
    const h = host(() => links, { floor: [0], sides: [0] });
    const poses = sim.posesAt(3, 'r', still, h)!;
    const moved = sim.apply(links, poses);
    const start = apply(moved[0].xf, ...links[0].body!.joints![0].anchor);
    expect(start[0]).toBeCloseTo(-200, -1);
    expect(start[1]).toBeCloseTo(300, -1);
    // the middle hangs below the pins
    expect(moved[5].xf[5]).toBeLessThan(200);
    sim.dispose();
  });

  it('a rope drawn as a line catches a ball in its sag (the line is not a body)', () => {
    const sim = new PhysicsSim2D(RAPIER);
    const line = rope('r', P('rope2d', { count: [16], from: [-300, 100], to: [300, 100], slack: [1.3], drawAs: [1] }), []);
    const h = host(() => [...line, ball(0, 300)], { floor: [0], sides: [0], bounce: [0] });
    const poses = sim.posesAt(4, 'line', still, h)!;
    const moved = sim.apply([...line, ball(0, 300)], poses);
    const b = moved[moved.length - 1];
    // it falls past the pins' height into the sag, and is still above the floor-less void
    expect(b.xf[5]).toBeLessThan(0);
    expect(b.xf[5]).toBeGreaterThan(-400);
    sim.dispose();
  });

  it('a shape scaled to nothing when the simulation starts (mid-animation) does not break it', () => {
    const sim = new PhysicsSim2D(RAPIER);
    const gone: Shape2 = { ...ball(100, 200), xf: [0, 0, 0, 0, 100, 200] };
    const h = host(() => [gone, ball(-100, 200)], { floor: [0], sides: [0] });
    const poses = sim.posesAt(1, 'zero', still, h)!;
    // both are bodies, and the visible one falls
    expect(poses.length).toBe(6);
    expect(poses[4]).toBeLessThan(200);
    sim.dispose();
  });

  it('Body 2D gives the shapes through it their own bounce, kick and collider material', () => {
    const peak = (poses: (t: number) => Float32Array, k: number) => {
      // highest point after the first landing (about 1 s for a 520 px drop)
      let top = -Infinity;
      for (let t = 1.2; t <= 2.4; t += 1 / 30) top = Math.max(top, poses(t)[k * 3 + 1]);
      return top;
    };
    const bouncy = body('b', P('body2d', { bounce: [0.9] }), [[ball(-200, 0)]]);
    const dead = body('d', P('body2d', { bounce: [0] }), [[ball(200, 0)]]);
    const sim = new PhysicsSim2D(RAPIER);
    const h = host(() => [...bouncy, ...dead], { sides: [0], wallBounce: [0] });
    const at = (t: number) => sim.posesAt(t, 'mat', still, h)!;
    const floorY = -540 + 20;
    // Rapier averages the two surfaces' bounce: 0.9 against a floor of 0 still rebounds
    expect(peak(at, 0)).toBeGreaterThan(floorY + 50);
    expect(peak(at, 1)).toBeLessThan(floorY + 10);
    sim.dispose();

    // no beat kick for a body with beat kick × 0
    const kicked = new PhysicsSim2D(RAPIER);
    const still2 = body('s', P('body2d', { kickScale: [0] }), [[ball(200, -500)]]);
    const hk = host(() => [ball(-200, -500), ...still2], { sides: [0], gravity: [0, 0], beatKick: [0, 600], kickRandom: [0] });
    const after = kicked.posesAt(1, 'kick', still, hk)!;
    expect(after[1]).toBeGreaterThan(-400);
    expect(after[4]).toBeCloseTo(-500, 0);
    kicked.dispose();

    // a Body 2D on a collider sets that surface's bounce
    const shelf = (b: number) => body('o', P('body2d', { bounce: [b] }), [[{ ...evalShapeNode(makeNode('rect2d'), P('rect2d', { rectSize: [600, 40] }), noInputs)[0], xf: [1, 0, 0, 1, 0, -200] }]]);
    const rebound = (b: number) => {
      const s2 = new PhysicsSim2D(RAPIER);
      const at2 = (t: number) => s2.posesAt(t, `o${b}`, still, host(() => [ball(0, 200)], { floor: [0], sides: [0], bounce: [1] }, () => shelf(b)))!;
      let top = -Infinity;
      for (let t = 0.6; t <= 1.6; t += 1 / 30) top = Math.max(top, at2(t)[1]);
      s2.dispose();
      return top;
    };
    expect(rebound(0.95)).toBeGreaterThan(rebound(0) + 100);
  });

  it('broken values (NaN points or transforms) are left out instead of crashing the physics engine', () => {
    const sim = new PhysicsSim2D(RAPIER);
    const b = ball(0, 200);
    const nanPoints: Shape2 = { ...b, paths: b.paths.map((p) => ({ ...p, pts: p.pts.map((v, i) => (i % 7 === 0 ? NaN : v)) })) };
    const nanXf: Shape2 = { ...ball(100, 200), xf: [NaN, 0, 0, 1, 100, 200] };
    const allNaN: Shape2 = { ...b, paths: b.paths.map((p) => ({ ...p, closed: false, pts: p.pts.map(() => NaN) })) };
    const h = host(() => [nanPoints, nanXf, allNaN, ball(-200, 200)], { floor: [0], sides: [0] });
    const poses = sim.posesAt(1, 'nan', still, h)!;
    expect(Array.from(poses).every(Number.isFinite)).toBe(true);
    sim.dispose();
  });

  it('live outlines: colliders follow an animated outline, and stay exact when seeking', () => {
    // a ball on the floor whose outline grows from 10 to 60 px between 1 s and 2 s
    const growing = (t: number) => [ball(0, -400, 10 + 50 * Math.min(1, Math.max(0, t - 1)))];
    const rest = (live: number) => {
      const sim = new PhysicsSim2D(RAPIER);
      const y = sim.posesAt(3, `g${live}`, still, host(growing, { sides: [0], bounce: [0], wallBounce: [0], liveOutlines: [live] }))![1];
      sim.dispose();
      return y;
    };
    // the floor is at -540: the ball's centre rests one radius above it
    expect(rest(0)).toBeCloseTo(-530, -1);
    expect(rest(1)).toBeCloseTo(-480, -1);

    const h = host(growing, { sides: [0], bounce: [0.5], liveOutlines: [1] });
    const a = new PhysicsSim2D(RAPIER);
    for (let t = 0; t <= 2.5; t += 1 / 60) a.posesAt(t, 'live', still, h);
    const played = Array.from(a.posesAt(2.5, 'live', still, h)!);
    a.posesAt(1.3, 'live', still, h);
    const back = Array.from(a.posesAt(2.5, 'live', still, h)!);
    const b = new PhysicsSim2D(RAPIER);
    const fresh = Array.from(b.posesAt(2.5, 'live', still, h)!);
    expect(back).toEqual(played);
    expect(fresh).toEqual(played);
    a.dispose();
    b.dispose();
  });

  it('obstacles stop falling bodies', () => {
    const sim = new PhysicsSim2D(RAPIER);
    const shelf: Shape2 = { ...ball(0, 0), paths: [rectPath(400, 20, 0)], xf: [1, 0, 0, 1, 0, -100] };
    const poses = sim.posesAt(3, 'o', still, host(() => [ball(0, 100)], { bounce: [0], floor: [0] }, () => [shelf]))!;
    expect(poses[1]).toBeCloseTo(-100 + 10 + 20, -1);
    sim.dispose();
  });
});

describe('snapshots', () => {
  it('finds the nearest snapshot before a step and thins out over budget', () => {
    const s = new Snapshots(10, 100);
    for (let i = 0; i <= 50; i += 10) if (s.due(i)) s.add(i, new Uint8Array(20));
    expect(s.nearest(35)?.step).toBe(20);
    expect(s.every).toBe(20);
    expect(s.nearest(5)?.step).toBe(0);
  });
});
