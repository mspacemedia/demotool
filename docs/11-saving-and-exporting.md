# 11. Saving and exporting

## Saving
- **Autosave:** the project and all its assets (music, images, fonts, models) are saved continuously in your browser's storage (IndexedDB). Reload the page or reopen the browser and everything is back.
- **Save** (toolbar): downloads a `.demo.zip` containing `project.json` and an `assets/` folder. Use it for backups, moving between computers and sharing projects.
- **Open:** loads a `.demo.zip`, or a bare project `.json`.
- **New:** starts an empty project. Save first if you want to keep the current one.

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
