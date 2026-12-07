// What the editor can ask of the desktop app (window.demotoolDesktop; absent in the browser).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('demotoolDesktop', {
  platform: process.platform,
  /** start the built-in OSC bridge (once); resolves true when it is running */
  startOscBridge: () => ipcRenderer.invoke('osc-bridge:start'),
});
