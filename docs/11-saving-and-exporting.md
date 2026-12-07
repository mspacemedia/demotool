# 11. Saving and exporting

## Saving
**Projects are kept in your browser automatically.** Every project you open or make is stored, with its assets (music, images, fonts, models), in the browser's storage (IndexedDB) and saved a moment after each change. The toolbar shows the project's name (click it to rename) and *Saved* / *Saving…*.

The **File** menu:
- **Home…:** the [start screen](01-getting-started.md#the-start-screen).
- **New project:** starts a blank project. The one you were working on stays in Projects.
- **Open file… (Ctrl+O):** opens a `.demo.zip`, or a bare project `.json`. It becomes a project in the library.
- **Projects…:** every project in this browser, newest first, with a picture of each. Click one to open it; rename (✎), duplicate (⧉), download (⇩) or delete (🗑) it; search by name. Drop a `.demo.zip` on the window to add it.
- **Save (Ctrl+S):** writes the project to a `.demo.zip` file on your disk: `project.json` plus an `assets/` folder. The first time it asks where; after that Ctrl+S writes to the same file. A **•** after the project's name means it has changed since you last saved the file.
- **Save as… (Ctrl+Shift+S):** saves to a new file.
- **Download .demo.zip:** a copy, for backups or to send to someone.

Saving to a file uses the File System Access API (Chrome and Edge). In other browsers Save downloads a new copy each time.

Deleting a project from the library removes it from the browser only; a `.demo.zip` you saved stays on your disk. Assets shared by several projects are kept until the last one using them is deleted.

Browser storage can be cleared by the browser, by cleaning tools or in private windows. **Save a .demo.zip of anything you care about.**

## Export
Click **⇪ Export** in the toolbar.

### Render video
- **Format:** MP4 (H.264 video + AAC audio). If the browser can't encode MP4, WebM (VP9 + Opus) is used instead.
- **Size:** 720p, 1080p, 1440p and 4K, plus square and vertical for social media.
- **Frame rate:** 24 to 60 fps.
- **Range:** the whole production, or a time range.
- **Rendering:** frame by frame, so the video is perfectly smooth even if your computer can't play the scene in real time. It just takes longer.
- **Audio:** mixed offline through Master Audio, including its automation.

Progress is shown, and you can cancel.

### HTML player
A single `.html` file containing the engine, your project and only the assets it uses.
- Plays offline: just open it in a browser.
- Has a start screen (browsers need a click before playing sound) and fullscreen.
- **Warm-up:** while the start button says **Preparing…**, every scene is drawn once off screen, so no transition stalls on a scene's first frame (shaders compiled, images uploaded, text, geometry and physics built). Big demos take a few seconds longer to open. The .exe does the same.
- **Keys:** Space pauses, F toggles fullscreen.
- **Size:** about 2.8 MB plus your assets.

It's ideal for demo parties, sharing, or hosting on any web page.

### Windows .exe
One executable that plays the demo fullscreen using the Edge WebView2 built into Windows 10/11. No installation is needed.
- **Keys:** Esc quits, F11 toggles fullscreen, Space pauses.
- The exe isn't code-signed, so Windows SmartScreen may ask you to confirm **Run anyway** the first time.
- `demo.exe --check` writes a description of the embedded demo to `%TEMP%\demotool-player-check.txt` without opening a window.

**Building the shell (one-time, from source):** the native shell must be built once with `npm run build:shell`. It needs [Rust](https://rustup.rs) with the MSVC build tools. If it hasn't been built, the .exe option says so.

## What the exports have in common
Every export uses the same engine and the same timing as the editor, so:
- the picture at any moment matches the editor,
- modulators, hits and beat pulses fire on the same frames,
- the production ends at the timeline's **END** line.

Not exported:
- the editor's free 3D view, grid and gizmos,
- VJ-mode live tweaks, unless you **Save to scene** first.
