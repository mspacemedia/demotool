// 2D shapes as plain data: what flows along "shape" wires between the 2D nodes (shapes, Group, Duplicator,
// effectors, modifiers) into a Render 2D. Nothing here touches three.js objects, so copies are cheap and every
// node is a pure function of its params at a time (seeking and export stay exact).
//
// Space: reference pixels of a 1920×1080 frame, origin at the centre, y up. A Render 2D scales that to the
// output size, so a 100 px square is the same part of the picture at any resolution.

/** A polyline (x0, y0, x1, y1, …) in the shape's own space; closed paths join the last point to the first. */
export interface Path2 {
  pts: number[];
  closed: boolean;
}

export type RGBA = [number, number, number, number];

export const PAINT = { solid: 0, linear: 1, radial: 2 } as const;

/** Fill or stroke paint: a colour, or a gradient from colour a at `from` to colour b at `to` (shape space). */
export interface Paint {
  kind: number;
  a: RGBA;
  b: RGBA;
  from: [number, number];
  to: [number, number];
}

export const JOINS = ['Miter', 'Round', 'Bevel'];
export const CAPS = ['Butt', 'Round', 'Square'];
export const JOIN = { miter: 0, round: 1, bevel: 2 } as const;
export const CAP = { butt: 0, round: 1, square: 2 } as const;

export interface StrokeStyle {
  width: number;
  join: number;
  cap: number;
  /** dash length (0 = solid line), gap and offset along the path, in shape units */
  dash: number;
  gap: number;
  offset: number;
}

/** 2D affine transform [a, b, c, d, tx, ty]: x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
export type Affine = [number, number, number, number, number, number];

export const BLENDS_2D = ['Normal', 'Add', 'Screen', 'Multiply', 'Subtract'];

export interface Shape2 {
  /** identity of the paths: shapes with the same key have the same geometry (copies draw instanced) */
  key: string;
  paths: Path2[];
  fill: Paint | null;
  stroke: Paint | null;
  strokeStyle: StrokeStyle;
  /** shape space -> Render 2D space */
  xf: Affine;
  opacity: number;
  blend: number;
  /** copy number from a Duplicator (effectors and Connect use it) */
  index?: number;
  /** copies made by the Duplicator that made this shape */
  count?: number;
  /** the node that made the shape (set by the engine; the editor's viewport tools use it) */
  src?: string;
  /** physics settings from a Rope 2D / Pin 2D node (read by the Physics 2D node) */
  body?: BodyTag;
  /** drawn as a line through these bodies' points once the Physics 2D node has moved them (a rope drawn as a line) */
  through?: Through;
}

export const JOINT = { pin: 0, spring: 1, rope: 2 } as const;
export const JOINTS = ['Pin', 'Spring', 'Rope'];

/** A joint from this body to another one (`to`, a body id) or to a point of the world. */
export interface JointSpec {
  to?: string;
  /** on this body, in its own space */
  anchor: [number, number];
  /** on the other body (its own space), or the world point (Physics 2D space) when there is no `to` */
  target: [number, number];
  /** world target = where `anchor` is when the simulation starts (pin in place) */
  inPlace?: boolean;
  kind: number;
  /** spring rest length / rope length in px; below 0 = the distance when the simulation starts */
  length: number;
  stiffness: number;
  damping: number;
}

export interface BodyTag {
  /** unique within a Physics 2D node's inputs (Duplicator copies get /n appended) */
  id: string;
  /** 1 dynamic, 2 static; unset = the Physics 2D node's own setting */
  kind?: number;
  joints?: JointSpec[];
  /** simulated but not drawn (rope links when the rope is drawn as a line) */
  hidden?: boolean;
  /** bodies with the same group don't collide with each other (the links of one rope) */
  group?: string;
  /** its own physics settings (a Body 2D node), in place of the Physics 2D node's */
  material?: BodyMaterial;
}

/** A body's own settings from a Body 2D node: the Physics 2D node's body params of the same names. */
export interface BodyMaterial {
  collider: number;
  density: number;
  bounce: number;
  friction: number;
  damping: number;
  velocity: [number, number];
  jitterVelocity: [number, number];
  spin: number;
  jitterSpin: number;
  lockRotation: boolean;
  /** multiplies the Physics 2D node's beat kick */
  kick: number;
}

export interface Through {
  /** body id and point on it (its own space), in order */
  points: { id: string; at: [number, number] }[];
  smooth: boolean;
}

export type ShapeList = Shape2[];

export const SOLID_STROKE: StrokeStyle = { width: 0, join: JOIN.miter, cap: CAP.butt, dash: 0, gap: 0, offset: 0 };
