// The desktop app: the built editor (dist/) in an Electron window, served over an app:// scheme so it behaves
// like the web build (IndexedDB, fetch of the player template and WebAssembly, the .exe player shell). MIDI and
// the file pickers are allowed; links to the web open in the browser. The OSC bridge (scripts/osc-bridge.mjs)
// runs inside the app, started the first time the editor connects to OSC.
import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell, utilityProcess } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', 'dist');
const SCHEME = 'app';
const ORIGIN = `${SCHEME}://demotool`;

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();

/** Serve dist/ (index.html for folders); nothing outside it. */
function serve(request) {
  let rel = decodeURIComponent(new URL(request.url).pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(root, rel));
  if (file !== root && !file.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
  return net.fetch(pathToFileURL(file).toString()).catch(() => new Response('Not found', { status: 404 }));
}

const ALLOWED = new Set(['midi', 'midiSysex', 'fileSystem', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'media']);

let bridge = null;
/** Start the OSC bridge once (UDP 9000 in, WebSocket 8765 to the editor). */
function startOscBridge() {
  if (bridge) return Promise.resolve(true);
  const script = path.join(here, '..', 'scripts', 'osc-bridge.mjs').replace('app.asar', 'app.asar.unpacked');
  return new Promise((resolve) => {
    bridge = utilityProcess.fork(script, [], { stdio: 'ignore', serviceName: 'demotool OSC bridge' });
    bridge.once('spawn', () => setTimeout(() => resolve(true), 300));
    bridge.once('exit', () => {
      bridge = null;
      resolve(false);
    });
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#15161a',
    title: 'demotool',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.maximize();
  // web links open in the browser; the editor's own windows (previews, blobs) open in the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(`${ORIGIN}/`);
  return win;
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: 'appMenu' }] : []),
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
      },
      { role: 'windowMenu' },
    ]),
  );
}

app.whenReady().then(() => {
  protocol.handle(SCHEME, serve);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));
  ipcMain.handle('osc-bridge:start', () => startOscBridge());
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows();
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => bridge?.kill());
