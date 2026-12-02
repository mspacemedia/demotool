// Loads the Rapier physics engine (WebAssembly) on first use. The host decides where it comes from:
// the editor imports the npm package, the standalone player reads a copy embedded in the HTML file.
import type * as RAPIER from '@dimforge/rapier3d-compat';

export type Rapier = typeof RAPIER;

let loader: (() => Promise<Rapier>) | null = null;
let loading: Promise<Rapier> | null = null;
let ready: Rapier | null = null;

export function setRapierLoader(fn: () => Promise<Rapier>): void {
  loader = fn;
}

/** The loaded module, or null while it is still loading (or no loader is set). */
export function rapier(): Rapier | null {
  return ready;
}

/** Start loading (once); resolves when physics can run. */
export function loadRapier(): Promise<Rapier> {
  if (!loading) {
    if (!loader) return Promise.reject(new Error('No physics loader configured'));
    loading = loader().then(async (R) => {
      await R.init();
      ready = R;
      return R;
    });
    loading.catch((err) => {
      console.error('Physics engine failed to load', err);
      loading = null;
    });
  }
  return loading;
}
