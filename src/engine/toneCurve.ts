// Tone curves for the Curves effect and the Inspector's curve widget: a smooth curve through a few points that
// never overshoots (monotone cubic, Fritsch-Carlson), so it stays inside 0..1 and has no ripples. The GLSL twin
// in CURVE_GLSL runs the same steps, so the widget draws exactly what the shader does.

export type CurvePoint = [number, number];

/** Points sorted by x, each at least a hair to the right of the one before (what the shader assumes). */
function prepare(pts: CurvePoint[]): CurvePoint[] {
  const p = pts.map((q) => [q[0], q[1]] as CurvePoint);
  for (let i = 1; i < p.length; i++) p[i][0] = Math.max(p[i][0], p[i - 1][0] + 1e-4);
  return p;
}

/** Tangents at each point (Fritsch-Carlson: flat at peaks and valleys, limited so no segment overshoots). */
function tangents(p: CurvePoint[]): number[] {
  const n = p.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) * 0.5;
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return m;
}

/** The curve's value at x (flat beyond the first and last point). */
export function evalTone(pts: CurvePoint[], x: number): number {
  const p = prepare(pts);
  const n = p.length;
  if (n === 0) return x;
  if (n === 1 || x <= p[0][0]) return p[0][1];
  if (x >= p[n - 1][0]) return p[n - 1][1];
  const m = tangents(p);
  let i = 0;
  while (i < n - 2 && x > p[i + 1][0]) i++;
  const h = p[i + 1][0] - p[i][0];
  const t = (x - p[i][0]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
}

/** Points on the diagonal (the curve that changes nothing). */
export const identityCurve = (n: number): CurvePoint[] => Array.from({ length: n }, (_, i) => [i / (n - 1), i / (n - 1)] as CurvePoint);

/** GLSL: `float curve5(vec2 p0, …, vec2 p4, float x)`, the same algorithm as evalTone for five points. */
export const CURVE_GLSL = `
#ifndef CURVE5_DEFINED
#define CURVE5_DEFINED
float curve5(vec2 p0, vec2 p1, vec2 p2, vec2 p3, vec2 p4, float x) {
  vec2 p[5] = vec2[5](p0, p1, p2, p3, p4);
  for (int i = 1; i < 5; i++) p[i].x = max(p[i].x, p[i - 1].x + 1e-4);
  if (x <= p[0].x) return p[0].y;
  if (x >= p[4].x) return p[4].y;
  float d[4];
  for (int i = 0; i < 4; i++) d[i] = (p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x);
  float m[5];
  m[0] = d[0];
  m[4] = d[3];
  for (int i = 1; i < 4; i++) m[i] = d[i - 1] * d[i] <= 0.0 ? 0.0 : (d[i - 1] + d[i]) * 0.5;
  for (int i = 0; i < 4; i++) {
    if (abs(d[i]) < 1e-6) { m[i] = 0.0; m[i + 1] = 0.0; continue; }
    float a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9.0) { float t = 3.0 / sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  int i = 0;
  for (int k = 0; k < 3; k++) if (x > p[k + 1].x) i = k + 1;
  float h = p[i + 1].x - p[i].x, t = (x - p[i].x) / h, t2 = t * t, t3 = t2 * t;
  return (2.0 * t3 - 3.0 * t2 + 1.0) * p[i].y + (t3 - 2.0 * t2 + t) * h * m[i] + (-2.0 * t3 + 3.0 * t2) * p[i + 1].y + (t3 - t2) * h * m[i + 1];
}
#endif
`;
