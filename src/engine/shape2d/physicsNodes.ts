// Rope 2D and Pin 2D: shapes with physics tags (bodies and joints) for a Physics 2D node to simulate.
// On their own (before the simulation starts, or not wired into a Physics 2D) they show the starting layout.
import type { ParamValues } from '../project';
import { mul, pathsKey, rectPath, trs } from './geom';
import { styledShape } from './style';
import { JOINT, type BodyMaterial, type JointSpec, type Shape2 } from './types';

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const vn = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

export const ROPE_JOINTS = ['Pin joints (stiff links)', 'Springs (stretchy)'];
export const ROPE_DRAW = ['Links', 'A line through them', 'Both'];

/** Points along a sagging curve from a to b with this arc length (a parabola dipping away from "up"), n + 1 of them evenly spaced. */
export function sagPoints(a: [number, number], b: [number, number], length: number, n: number): [number, number][] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const d = Math.hypot(dx, dy) || 1e-6;
  // the side of the chord facing down
  let nx = dy / d, ny = -dx / d;
  if (ny > 0 || (ny === 0 && nx > 0)) (nx = -nx), (ny = -ny);
  const S = 96;
  const curve = (h: number) => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= S; i++) {
      const u = i / S, k = 4 * h * u * (1 - u);
      pts.push([a[0] + dx * u + nx * k, a[1] + dy * u + ny * k]);
    }
    return pts;
  };
  const arc = (pts: [number, number][]) => {
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return acc;
  };
  let lo = 0, hi = Math.max(0, length);
  if (length > d) for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    const acc = arc(curve(mid));
    if (acc[acc.length - 1] < length) lo = mid;
    else hi = mid;
  }
  const pts = curve(length > d ? (lo + hi) / 2 : 0);
  const acc = arc(pts);
  const total = acc[acc.length - 1];
  const out: [number, number][] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const want = (total * i) / n;
    while (j < S - 1 && acc[j + 1] < want) j++;
    const seg = acc[j + 1] - acc[j] || 1;
    const u = Math.max(0, Math.min(1, (want - acc[j]) / seg));
    out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * u, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * u]);
  }
  return out;
}

/**
 * Rope 2D: a chain of links from `from` to `to`, joined end to end (pinned to the world at either end), laid out
 * sagging when it is longer than the gap. Links are the wired shapes (each wired shape is one link, taken in
 * turn) or rounded bars. It can be drawn as a line through the links instead.
 */
export function rope(nodeId: string, p: ParamValues, linkLists: Shape2[][]): Shape2[] {
  if (f1(p, 'visible', 1) < 0.5) return [];
  const n = Math.max(1, Math.min(300, Math.round(f1(p, 'count', 20))));
  const from = vn(p, 'from', [-400, 300]) as [number, number], to = vn(p, 'to', [400, 300]) as [number, number];
  const gap = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const length = Math.max(1, gap * Math.max(0.1, f1(p, 'slack', 1.2)));
  const pts = sagPoints(from, to, length, n);
  const pinStart = f1(p, 'pinStart', 1) >= 0.5, pinEnd = f1(p, 'pinEnd', 1) >= 0.5;
  const spring = Math.round(f1(p, 'jointKind')) === 1;
  const stiffness = f1(p, 'stiffness', 200), damping = f1(p, 'damping', 5);
  const draw = Math.round(f1(p, 'drawAs'));
  const collide = f1(p, 'linksCollide') >= 0.5;
  const linkLen = length / n;
  const width = Math.max(1, f1(p, 'linkWidth', 14));
  const sources = linkLists.map((l) => l[0]).filter(Boolean);
  // the default link: a rounded bar a link long
  const bar = sources.length ? null : styledShape({ ...p, position: [0, 0], rotation: [0], scale: [1, 1], size: [1], pivot: [0, 0] }, [rectPath(linkLen, width, width / 2)], `ropebar:${linkLen.toFixed(2)}:${width}`)[0];
  const id = (i: number) => `${nodeId}:${i}`;
  const half = (i: number) => Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) / 2;
  const joint = (to: string | undefined, anchor: [number, number], target: [number, number]): JointSpec => ({
    to, anchor, target, kind: spring ? JOINT.spring : JOINT.pin, length: 0, stiffness, damping,
  });
  const links: Shape2[] = [];
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const h = half(i);
    const src = bar ?? sources[i % sources.length];
    const joints: JointSpec[] = [];
    if (i > 0) joints.push(joint(id(i - 1), [-h, 0], [half(i - 1), 0]));
    else if (pinStart) joints.push({ ...joint(undefined, [-h, 0], from), kind: JOINT.pin });
    if (i === n - 1 && pinEnd) joints.push({ ...joint(undefined, [h, 0], to), kind: JOINT.pin });
    const xf = mul(trs((x0 + x1) / 2, (y0 + y1) / 2, Math.atan2(y1 - y0, x1 - x0), 1, 1), src.xf);
    links.push({ ...src, xf, index: i, count: n, body: { id: id(i), kind: 1, joints, hidden: draw === 1, group: collide ? undefined : nodeId } });
  }
  if (draw === 0) return links;
  // the line: through each link's start and the last link's end; the Physics 2D node redraws it as they move
  const through = { points: [...pts.slice(0, n).map((_, i) => ({ id: id(i), at: [-half(i), 0] as [number, number] })), { id: id(n - 1), at: [half(n - 1), 0] as [number, number] }], smooth: true };
  const path = { pts: pts.flat(), closed: false };
  const look = styledShape({ ...p, position: [0, 0], rotation: [0], scale: [1, 1], size: [1], pivot: [0, 0] }, [path], pathsKey([path]))[0];
  const line: Shape2 = { ...look, fill: null, stroke: look.stroke ?? look.fill, strokeStyle: { ...look.strokeStyle, width: Math.max(0.5, f1(p, 'lineWidth', 6)), cap: 1, join: 1 }, through };
  return [...links, line];
}

/**
 * Pin 2D: joins shapes to the world (where they are, or at a point) or to the first shape wired into "to", with
 * a pin, a spring or a rope. Shapes wired into "to" come out too, so wire only the Pin into the Physics 2D.
 */
/**
 * Body 2D: tag the shapes with their own physics settings (kind, collider, material, start motion). Wired into a
 * Physics 2D node's colliders, only bounce and friction count.
 */
export function body(nodeId: string, p: ParamValues, lists: Shape2[][]): Shape2[] {
  const v2 = (k: string): [number, number] => [vn(p, k, [0, 0])[0] ?? 0, vn(p, k, [0, 0])[1] ?? 0];
  const material: BodyMaterial = {
    collider: Math.round(f1(p, 'collider')),
    density: Math.max(0.001, f1(p, 'density', 1)),
    bounce: f1(p, 'bounce', 0.3),
    friction: f1(p, 'friction', 0.5),
    damping: f1(p, 'damping', 0.05),
    velocity: v2('velocity'),
    jitterVelocity: v2('jitterVelocity'),
    spin: f1(p, 'spin'),
    jitterSpin: f1(p, 'jitterSpin'),
    lockRotation: f1(p, 'lockRotation') >= 0.5,
    kick: f1(p, 'kickScale', 1),
  };
  const kind = Math.round(f1(p, 'bodyKind')) === 1 ? 2 : 1;
  return lists.flat().map((s, i) => {
    const tag = s.body ?? { id: `${nodeId}:${i}` };
    // rope links and pinned shapes stay dynamic
    return { ...s, body: { ...tag, kind: tag.joints?.length || tag.group ? tag.kind : kind, material } };
  });
}

export function pin(nodeId: string, p: ParamValues, lists: Shape2[][], toLists: Shape2[][]): Shape2[] {
  const shapes = lists.flat();
  const others = toLists.flat();
  let toId: string | undefined;
  const outOthers = others.map((s, i) => {
    if (i > 0) return s;
    toId = s.body?.id ?? `${nodeId}:to`;
    return s.body ? s : { ...s, body: { id: toId } };
  });
  const every = Math.round(f1(p, 'which')) === 1;
  const kind = Math.round(f1(p, 'jointKind'));
  const spec: Omit<JointSpec, 'anchor'> = {
    to: toId,
    target: (toId ? vn(p, 'toAnchor', [0, 0]) : vn(p, 'target', [0, 300])) as [number, number],
    inPlace: !toId && f1(p, 'inPlace', 1) >= 0.5,
    kind,
    length: f1(p, 'keepDistance', 1) >= 0.5 ? -1 : f1(p, 'length', 100),
    stiffness: f1(p, 'stiffness', 50),
    damping: f1(p, 'damping', 2),
  };
  const anchor = vn(p, 'anchor', [0, 50]) as [number, number];
  const out = shapes.map((s, i) => {
    if (!every && i > 0) return s;
    const body = s.body ?? { id: `${nodeId}:${i}` };
    return { ...s, body: { ...body, joints: [...(body.joints ?? []), { ...spec, anchor }] } };
  });
  return [...out, ...outOthers];
}
