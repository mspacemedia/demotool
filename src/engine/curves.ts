import type { Curve, Interp } from './project';

/** Index of the last key with key.t <= t, or -1 (keys must be sorted). */
function findKey(keys: Curve['keys'], t: number): number {
  let lo = 0;
  let hi = keys.length - 1;
  let res = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= t) {
      res = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return res;
}

export function ease(interp: Interp, x: number): number {
  switch (interp) {
    case 'step':
      return 0;
    case 'linear':
      return x;
    case 'smooth':
      return x * x * (3 - 2 * x);
    case 'ramp':
      return x * x;
  }
}

/** Evaluate a GNU Rocket-style keyframe curve. Holds first/last values outside the key range. */
export function evalCurve(curve: Curve, t: number): number {
  const keys = curve.keys;
  if (keys.length === 0) return 0;
  const i = findKey(keys, t);
  if (i < 0) return keys[0].v;
  if (i >= keys.length - 1) return keys[keys.length - 1].v;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.t - a.t;
  if (span <= 0) return b.v;
  const x = ease(a.interp, (t - a.t) / span);
  return a.v + (b.v - a.v) * x;
}

/** Insert or replace a key at time t, keeping keys sorted. Returns a new curve. */
export function setKey(curve: Curve | undefined, t: number, v: number, interp: Interp = 'smooth', eps = 1e-4): Curve {
  const keys = curve ? [...curve.keys] : [];
  const existing = keys.findIndex((k) => Math.abs(k.t - t) < eps);
  if (existing >= 0) keys[existing] = { ...keys[existing], v };
  else {
    keys.push({ t, v, interp });
    keys.sort((p, q) => p.t - q.t);
  }
  return { keys };
}

export function removeKey(curve: Curve, t: number, eps = 1e-4): Curve {
  return { keys: curve.keys.filter((k) => Math.abs(k.t - t) >= eps) };
}
