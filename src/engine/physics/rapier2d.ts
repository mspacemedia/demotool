// Loads the 2D build of the Rapier physics engine (WebAssembly) on first use, like rapier.ts does for 3D:
// the editor imports the npm package, the standalone player reads a copy embedded in the HTML file.
import type * as RAPIER2D from '@dimforge/rapier2d-compat';

export type Rapier2D = typeof RAPIER2D;

let loader: (() => Promise<Rapier2D>) | null = null;
let loading: Promise<Rapier2D> | null = null;
let ready: Rapier2D | null = null;

export function setRapier2DLoader(fn: () => Promise<Rapier2D>): void {
  loader = fn;
}

/** The loaded module, or null while it is still loading (or no loader is set). */
export function rapier2d(): Rapier2D | null {
  return ready;
}

/** Start loading (once); resolves when 2D physics can run. */
export function loadRapier2D(): Promise<Rapier2D> {
  if (!loading) {
    if (!loader) return Promise.reject(new Error('No 2D physics loader configured'));
    loading = loader().then(async (R) => {
      await R.init();
      ready = R;
      return R;
    });
    loading.catch((err) => {
      console.error('2D physics engine failed to load', err);
      loading = null;
    });
  }
  return loading;
}
