// libopenmpt compiled to WebAssembly (emscripten factory), shipped by the chiptune3 package.
declare module 'chiptune3/libopenmpt.worklet.js' {
  const libopenmpt: (moduleArg?: object) => Promise<import('../engine/tracker').OpenMPT>;
  export default libopenmpt;
}
