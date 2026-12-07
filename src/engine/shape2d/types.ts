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
}

export type ShapeList = Shape2[];

export const SOLID_STROKE: StrokeStyle = { width: 0, join: JOIN.miter, cap: CAP.butt, dash: 0, gap: 0, offset: 0 };
