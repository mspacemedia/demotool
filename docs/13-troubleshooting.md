# 13. Troubleshooting and FAQ

## Picture

**The viewport is black.**
- Is there a clip of a scene at the playhead? The viewport shows what the timeline plays. Click a scene in Scenes to preview it.
- In the Graph, is something wired into **Output**?
- A shader with an error keeps running its last good version. A brand-new shader that has never compiled shows nothing, so check the Shader panel for errors.

**My 3D object doesn't appear.**
- Is it wired into the Render 3D, and is a camera wired in too?
- Is it hidden (H)? Press Alt+H in the Viewport.
- Press F to frame it. It may be far away or tiny, especially an imported model (try **auto-fit**).

**A vertex deform does nothing on a mesh.** The mesh needs more vertices: raise **detail**, or **Subdivision → detail** on text and models.

**Glow doesn't show.** Bloom only glows pixels brighter than its threshold. Raise the object's **glow**, or use **Outer glow**, which works on dark objects too.

**Playback catches at a transition.** The first frame of a scene does its setup: shaders, images, 3D text and geometry, physics. The editor and the exports do that ahead of time (see [Transitions](08-animation.md#transitions)). Right after opening a project or editing, give the editor a moment before playing. If an exported HTML still catches, export it again from an up-to-date editor (when running from source, `npm run build:player` refreshes the player). A catch that lasts all through a crossfade is two heavy scenes drawn at once: make the crossfade shorter or lighten one of the scenes.

**Everything is slow.** Raymarched shaders (Menger, Kaliset, tunnels) are heavy. Make the viewport panel smaller, or lower a preset's quality/steps controls. Video export isn't affected: it renders frame by frame.

## Music and beat

**Visuals fire more often than the beat.**
- The grid may be double time: press **÷2**, then check with the metronome.
- Or the effect is driven by the *grid* while the music has breaks. Switch it to **Hits**: the ∿ Hits source, `uHit`, or Beat explode's trigger. Then tune the threshold on the Timeline. See [Hits](09-music-and-beats.md#hits).

**The detected tempo is wrong.** Tap it, type it, or use ÷2/×2. For tracks whose tempo changes, rely on hits rather than the grid.

**No sound.** Browsers block audio until you click on the page. Click once and press Space. Also check the clip's gain and Master Audio volume.

## VJ mode

**Nothing reacts to the music.** Check the input level meter. Pick the right input device, and allow microphone access when the browser asks (needed even for line-in).

**Auto tempo jumps around.** Narrow **Range** to the genre, or switch to Tap and Resync.

**The output window opened on the laptop screen.** Allow *window placement* when Chrome asks, or drag the window to the projector and press F.

**My live tweaks are gone.** Tweaks are temporary by design. Use **Save to scene** to keep them.

## Projects

**My work disappeared.** Autosave lives in the browser's storage for this site (`localhost:5173` when running locally). A different browser, port or profile, a private window, or cleared site data shows an empty project. Keep **.demo.zip** backups.

**Can I share a project?** Yes: **Save** a .demo.zip and send it. It includes the assets, so only share music and models you're allowed to share.

**The HTML player is huge.** It embeds every asset the production uses. Compress your music (a 192 kbps mp3 is plenty) and models (glTF with meshopt). Draco-compressed models aren't supported in exported players yet.

## FAQ

**Does it need a server or an internet connection?** No. After install it runs entirely in the browser. Exports work offline.

**Which browser is best?** Chrome or Edge, for WebCodecs video export, window placement for VJ output, and the best WebGL performance.

**Can I use Shadertoy shaders?** Yes, single-pass ones paste in unchanged. Respect their licences; many are non-commercial.

**Is it free?** Yes. demotool is open source under the AGPL-3.0 licence. Your productions, including exported players, are yours to release however you like. Building demotool itself into a closed-source product needs a commercial licence from the author. Contributions are welcome at https://github.com/mspacemedia/demotool.

## Is it safe to run a demo .exe or open someone else's project?

**Shaders can't be malware.** GLSL runs on the GPU inside the browser's WebGL sandbox. It can only compute pixel colours and vertex positions: it has no access to files, the network, the clipboard, other programs or the operating system. Every shader is validated and translated by the browser (ANGLE) before the driver sees it. The worst a hostile or buggy shader can do is make the GPU too busy: the frame rate drops, or Windows resets the GPU driver after about 2 seconds (the screen flickers and the page reloads).

**The .exe is a locked player.** It's a small native window around the Edge WebView2 engine, playing the embedded HTML player. The page:
- can't read or write files, start programs or reach native code. The only bridge accepts two messages: *quit* and *toggle fullscreen*.
- can't navigate to other sites, open popups or download files. The shell blocks these, and devtools are off.

Project data is embedded as escaped JSON, so text in a project (titles, scene names, scroller text) can't turn into code.

**What to watch out for:**
- **Only run .exe files from people you trust.** That's true of any .exe. Anyone can take the open-source shell, change it and call the result a demo. A demotool export has no installer and asks for no permissions. It isn't code-signed, so Windows SmartScreen will warn the first time.
- **To check what's inside an .exe,** run `demo.exe --check`. It reports the embedded demo without opening a window.
- **Shadertoy code and shared projects** can't harm your computer either. Still check a shader's licence before using it in your own release.
