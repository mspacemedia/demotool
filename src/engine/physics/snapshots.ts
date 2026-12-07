// World snapshots for seekable fixed-step simulations (3D and 2D physics): a snapshot every `every` steps,
// thinned out (and taken half as often) when they pass a memory budget. Seeking back restores the nearest
// snapshot at or before the target step, and the simulation steps forward from there.

export class Snapshots {
  private snaps = new Map<number, Uint8Array>();
  private bytes = 0;
  every: number;

  constructor(private readonly baseEvery = 60, private readonly budget = 128 * 1024 * 1024) {
    this.every = baseEvery;
  }

  clear(): void {
    this.snaps.clear();
    this.bytes = 0;
    this.every = this.baseEvery;
  }

  /** Whether a snapshot should be taken after reaching this step. */
  due(step: number): boolean {
    return step % this.every === 0 && !this.snaps.has(step);
  }

  add(step: number, data: Uint8Array): void {
    const old = this.snaps.get(step);
    if (old) this.bytes -= old.byteLength;
    this.snaps.set(step, data);
    this.bytes += data.byteLength;
    if (this.bytes > this.budget) {
      // keep memory bounded: thin the snapshots out and take them half as often (step 0 always stays)
      this.every *= 2;
      for (const [k, v] of this.snaps) {
        if (k % this.every !== 0) {
          this.snaps.delete(k);
          this.bytes -= v.byteLength;
        }
      }
    }
  }

  /** The latest snapshot at or before `target`. */
  nearest(target: number): { step: number; data: Uint8Array } | null {
    let best = -1;
    for (const k of this.snaps.keys()) if (k <= target && k > best) best = k;
    const data = this.snaps.get(best);
    return data ? { step: best, data } : null;
  }

  get size(): number {
    return this.snaps.size;
  }
}
