# 1. Getting started

## Requirements
- **Browser:** a recent **Chrome or Edge**. Firefox and Safari run the editor, but video export (WebCodecs) and the VJ output window on a second screen work best in Chromium.
- **Graphics:** a GPU with WebGL2 support. Any discrete or modern integrated GPU will do.
- **To run from source:** [Node.js](https://nodejs.org) 20 or newer.

## Desktop app

demotool also comes as an installable app for **Windows**, **macOS** and **Linux**, with the same editor in its own window. Download it from the repository's [Releases](https://github.com/mspacemedia/demotool/releases) page:

| System | File | Notes |
|---|---|---|
| Windows | `demotool-…-windows-x64.exe` (installer) | The app isn't signed yet: if SmartScreen warns about an unknown publisher, choose **More info → Run anyway**. |
| macOS | `demotool-…-mac-arm64.dmg` (Apple Silicon) or `-mac-x64.dmg` (Intel) | Not signed yet: if macOS won't open it, go to **System Settings → Privacy & Security** and choose **Open Anyway**. If it says the app is damaged, run `xattr -cr /Applications/demotool.app` in Terminal. |
| Linux | `demotool-…-linux-x86_64.AppImage` or `.deb` | Make the AppImage executable (`chmod +x`) and run it. |

The app behaves like the editor in Chrome: MIDI, saving and opening projects, video export and every export format work the same. **OSC input needs no extra step:** the app starts its own OSC bridge the first time an OSC node connects (allow it through the firewall if asked, so phones and tablets can send to it). Projects are kept separately from the ones in your browser: save a project as a file in one and open it in the other to move it across.

## Install and run

```
git clone https://github.com/mspacemedia/demotool.git
cd demotool
npm install
npm run dev
```

Open **http://localhost:5173**. The first start builds the player template, which takes a few seconds.

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Production build into `dist/` (host it on any static web server) |
| `npm test` | Runs the unit tests |
| `npm run build:player` | Rebuilds the HTML player template (do it after changing engine code) |
| `npm run build:shell` | Builds the Windows .exe shell (needs Rust; see [Exporting](11-saving-and-exporting.md#windows-exe)) |
| `npm run app` | Builds the editor and opens it in the desktop app (Electron) |
| `npm run app:dist` | Builds desktop installers for this system into `release/` |

Pushing a version tag (`git tag v0.2.0` then `git push origin v0.2.0`) makes GitHub build the Windows, macOS and Linux installers and publish them as a Release (`.github/workflows/desktop.yml`). **Run workflow** on the *Desktop apps* action builds them without a Release. The app takes its version from the tag.

## The start screen
The editor opens with the start screen:
- **New blank project**, **Open the showcase demo**, or **Open file…** (a `.demo.zip`).
- **Take the tour:** a two-minute walk round the panels. Each step lights up one part of the editor; use **Next** / **Back** or the arrow keys, and **Esc** to stop.
- **Starters:** small ready-made projects to learn from: a *2D shader*, a *3D scene*, a *music-synced* scene, an *old-school intro*, *Kinetic type* (2D letters, a dot grid and a path drawing on) and *Physics & chains* (2D balls, a rope and plexus lines). Each one has notes at the top of the **Scenes** panel saying what to try.
- **Recent:** your latest projects, with a picture of each. **All projects** opens the project library.

Click the **▚ demotool** logo, or **File ▸ Home**, to come back to it. Untick **Show this screen at startup** to go straight to the last project instead. `?nodemo` in the address starts with a blank project and `?demo` opens the showcase demo, both without the start screen.

## The showcase demo
**Slide'n'Drive** is a classic 2000s-style demo made with demotool; open it from the start screen. Press **Space** to play it. Then take it apart: click its clips on the Timeline, look at each scene in the Graph, and see which params are keyed (◈) or driven by the music (∿).
- It opens as a project of its own in the library, so it never replaces your work. Opening it again goes back to the same copy as long as you haven't changed it.
- Watch it as a standalone player: [mspacemedia.github.io/demotool/demo](https://mspacemedia.github.io/demotool/demo/).

## Your first production in five minutes
Choose **New blank project** on the start screen (or **File ▸ New project**). The project you were working on stays in **File ▸ Projects**.

### 1. Load music
Click **Load music** in the toolbar and pick an mp3/wav/ogg/flac file, or a tracker module (.mod/.xm/.s3m/.it).
- The track appears as an audio clip on the timeline.
- Its tempo (BPM) and first downbeat are detected automatically.
- Press **Space** to play. Turn on the **♩ metronome** to hear whether the grid matches the music. If it's off, see [Beat matching](09-music-and-beats.md#checking-and-fixing-the-beat-grid).

### 2. Add a shader scene
In the **Scenes** tab, open **+ Shader…** and pick a preset, for example *Plasma* or *Ring wormhole*.
- A new scene is created and shows in the Viewport.
- Its code is in the **Shader** panel, and its controls are in the **Inspector**.

### 3. Put it on the timeline
In the scene's card, click **+ clip**. A clip is placed at the playhead.
- Drag the clip to move it and drag its edges to change its length.
- Moves snap to beats; hold **Shift** to place freely.

### 4. Make it react to the music
1. In the Inspector, find a param such as *speed* or *glow*.
2. Click **∿** next to its name and choose **Bass** or **Beat pulse**.
3. Set the *amount*, then play.

### 5. Add a 3D title
1. Add a second scene with **+ 3D**.
2. Select the text object, type your text in the Inspector, and drag it around in the Viewport (or press **G** to move it).
3. In the Shader panel, open **Deform presets… → Beat explode** and set **trigger** to *Hits (detected kicks)*. The letters now burst on every kick.
4. Place this scene's clip after the first one. On the clip, set **Transition in** to *crossfade*.

### 6. Animate something by hand
1. Move the playhead to the start of the clip.
2. Click the **◇** next to a param to set a keyframe.
3. Move the playhead, change the value, and a second key is set automatically.
4. Open the **Curves** panel to shape the motion.

### 7. Export
Click **⇪ Export**:
- **Render video** gives an MP4 with audio.
- **HTML player** gives one `.html` file you can send to anyone.

Your work autosaves in the browser. Use **Save** in the toolbar to keep a `.demo.zip` copy on disk.

## Where next
- Learn the screen: [The interface](02-interface.md)
- Write your own shaders: [Shaders](04-shaders.md)
- Play live: [VJ mode](10-vj-mode.md)
