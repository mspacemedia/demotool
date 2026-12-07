# demotool

A browser demotool for demoscene-style productions: Three.js/WebGL2 engine + React editor.

**▶ [Try it live](https://mspacemedia.github.io/demotool/)** (opens the showcase demo) · **💻 [Desktop app](https://github.com/mspacemedia/demotool/releases)** (Windows, macOS, Linux) · **🎬 [Watch the demo](https://mspacemedia.github.io/demotool/demo/)** · **📖 [User manual](docs/README.md)**: getting started, shaders, 3D, animation, beat sync, VJ mode, export.

![demotool](docs/images/layout.png)

```
npm install
npm run dev      # editor at http://localhost:5173
npm test         # engine + store unit tests
npm run build
```

## Everything is animatable
Anything with a value is a **param** described by a `ParamSpec` (`src/engine/paramSpec.ts`). Every param gets:
- an Inspector control,
- a keyframe toggle (◇ static, ◈ animated, ◆ key at the playhead),
- a curve in the Curves panel.

Automation is stored under `scope/node/param/component`. A scope is a scene id, or `master` for nodes that aren't part of a scene. Built-in node types declare their params in `NODE_TYPES` (`src/engine/graph/graph.ts`). Shaders declare theirs with attributes.

### Driving params from the music: ∿ modulators
Click **∿** next to any param name in the Inspector and choose a source:
- **Bass / Low-mid / High-mid / Treble:** FFT band level.
- **Beat pulse / Bar pulse:** jumps to 1 on each beat or bar and decays. *Sharpness* sets how punchy it is.
- **LFO / Saw:** smooth or ramping waves with a period of N beats.

The result is base value (constant or keyframe curve) + amount × source. Use a negative amount to dip instead of push. It works on every param: shader `[expose]` uniforms, vertex-deform uniforms, 3D, light, camera and effect params, and the master Audio filters. It's computed from the song position, so playback and export stay identical.

Inside GLSL you can also read the music directly: `uFFT` (vec4 bands) and `uBeat`. For example, `pow(1.0 - fract(uBeat), 4.0)` is a beat pulse, and in Shadertoy code the music can be bound to `iChannelN`.

### Shader params: `[expose]`
Shader params use Unity-style attributes on the line above a uniform. Only exposed uniforms get controls:

```glsl
[expose, header("Motion"), range(0, 8), default(2), tooltip("Forward speed")]
uniform float speed;
[expose, color, default(0.2, 0.6, 1.0)]
uniform vec3 tint;
[expose, options("Off", "Low", "High")]
uniform int quality;
[expose, toggle] uniform float strobe;
```

Attributes:

| Attribute | What it does |
|---|---|
| `expose` | Makes the uniform a control |
| `range(min, max)` | Slider range |
| `default(...)` | Starting value |
| `step(s)` | Step size |
| `color` | Colour picker |
| `toggle` | Checkbox (0 or 1) |
| `options(...)` | Dropdown |
| `label("...")` | Display name |
| `header("...")` | Group heading above the control |
| `tooltip("...")` | Hover text |

Attributes can also be written as a comment, like `// [expose]`. Attribute lines are removed before compiling, and error line numbers stay correct.

### Built-in uniforms

| Uniform | Value |
|---|---|
| `uTime` | Song time in seconds |
| `uLocalTime` | Seconds since the clip started |
| `uBeat` | Song position in beats, locked to the beat grid |
| `uResolution` | Output size in pixels |
| `uFFT` | A vec4: bass, low-mid, high-mid, treble (0..1) |
| `uPrev` | The scene's previous frame, for feedback |

Includes: `#include "common" | "noise" | "sdf"`.

### Master › Video
**fade** (0–1) and **fade colour** apply to the final picture. Keyframe them for a global fade to black or white, or put a ∿ modulator on fade for strobes.

### Master › Audio
The Audio node has animatable **volume**, **low-pass**, **high-pass** and **resonance**. Use them for filter sweeps and drops.

## Scenes are node graphs
Every scene is a graph. Edit it in the **Graph** panel (a tab next to Shader) or the **Scene** outliner.
- **Ports are typed:** image, object and camera.
  - Wires must match colours.
  - A loop reads the previous frame, which gives feedback.
- **Image nodes:**
  - **Shader** (fragment, Shadertoy-compatible)
  - **Image**: a PNG, JPG, WebP, GIF, AVIF, HDR or EXR from Assets, with fit (cover, contain, stretch, original pixels), zoom, offset, angle, scroll, spin, tiling, pixelated, tint, brightness, contrast, saturation and opacity. All of them are animatable.
  - **Render 3D**: renders in linear HDR, then tone maps (ACES, AgX, Neutral or Reinhard), with fog and studio lighting. Any image asset (ideally an .hdr / .exr panorama) can replace the studio light as the environment, rotatable, and optionally shown as a blurred or sharp sky.
  - **Scene Output**: another scene's final frame, e.g. as a Render 3D `background`.
  - **Bloom**
- **3D nodes:** Camera (with shake), Light (directional, point, spot, ambient or hemisphere), Mesh, **3D Text** and **Model**.
- **Array:** copies of any object as a line, grid, circle, spiral, random scatter or sphere, with per-copy rotation and scale steps, random jitter, reveal, waves and beat bounce. With physics, every copy is its own body.
- **Particles:** a deterministic emitter (point, sphere, box, disc, ring or line) with rate, bursts on beats or kicks, gravity, drag, turbulence, floor, streaks, and colour and size over life. Any object can be the particle shape.
- **Physics (Rapier):** dynamic, static and kinematic rigid bodies on meshes, text (per letter), models and array copies, with gravity, floor, bounce, friction, push and slow motion. The simulation is deterministic, so scrubbing, seeking and video export always show the same motion.
- **Effects:** shader nodes with the input on `iChannel0`. Available: RGB split, film grain, vignette, glitch, CRT, colour grade, feedback trails, kaleidoscope, pixelate, mirror, blur (Gaussian, motion, tilt-shift, lens) and sharpen / clarity, among others. Add them in order from the outliner's image chain, or as free nodes in the Graph.
- **3D Text:** Orbitron is built in, and you can import your own ttf, otf or woff fonts. Each letter is its own mesh, with animatable reveal (typewriter), wave, beat bounce, scatter and spin.
- **Models:** glb/gltf (Draco and meshopt), usd/usda/usdc/usdz, fbx and obj.
  - Animation clip, speed, offset, loop and a manual time to keyframe.
  - Transform, plus auto-fit.
- **Render style** (Mesh, Text, Model):
  - **Shaded**
  - **Wireframe (all triangles)**
  - **Outlines (see-through)**: feature edges only, the classic vector look.
  - **Outlines (hidden lines removed)**: filled faces hide the lines behind them.
  - **Shaded + outlines**

  The styles come with these params:
  - **edge angle**: draw lines only where faces meet more sharply than this, which hides triangle diagonals. Lower it to show curved objects' grid lines.
  - **line colour**
  - **line brightness**: above 1 glows with Bloom.
  - **fill colour**
  - **fill opacity**: 0 makes the faces invisible but they still hide the lines behind them; values in between give a translucent tint.

  The **faces** option controls backface culling.
- **Vertex deform:** Mesh, Text and Model nodes each have GLSL `vec3 deform(vec3 p, vec3 n)` code, editable in the Shader panel. The default provides twist, noise, bass pulse and inflate, all exposed.

### Shadertoy compatibility
Single-pass Shadertoy shaders paste in unchanged.
- **Mapped inputs:** `iTime` (the clip's local time), `iResolution`, `iTimeDelta`, `iFrame`, `iDate`, `iMouse` (from the viewport), `iSampleRate`, `iChannel0..3`, `iChannelResolution` and `iChannelTime`.
- **Channel sources:** set each channel in the Inspector to one of:
  - the previous frame,
  - the music (Shadertoy's 512×2 FFT/waveform texture, computed deterministically),
  - an image asset (with filter and wrap settings),
  - another scene's output.

  A wire into the channel's port overrides the setting.
- **Multipass:** Buffer A–D become separate shader nodes wired together. **⇩ Shadertoy** (Scenes panel) imports a whole shader from its JSON (Common, Buffer A–D, Image, textures, music input) as a ready-wired scene.
- **Time and mouse controls:** shaders that use `iTime` get keyframeable **time speed** (integrated, so it never jumps) and **time offset**. Shaders that use `iMouse` can switch it from the live viewport mouse to a keyframeable position that also works in exports.
- **Paste conversion:** code from GLSL Sandbox, twigl, The Book of Shaders, three.js or WebGL1 is rewritten to the Shadertoy form on paste, and a note lists every change. A fragment shader pasted into a vertex deform is caught and offered as a new scene.
- **Right-click a number** in the code to turn it into an `[expose]`d, keyframeable control.

## Layered audio
Music lives in **audio clips** on audio tracks, under the scene tracks in the timeline.
- **Tracker music:** .mod, .xm, .s3m, .it and the other libopenmpt formats load like any other music. They're rendered once on load, so everything (waveform, hits, FFT, export) hears the same audio, and the module's own tempo sets the beat grid. **Tracker sync:** ∿ modulators and Hits can fire on the module's actual notes, filtered by channel and/or instrument (e.g. "the snare"), exact to the row. Exports embed the tracker player only when a module is used.
- **Adding clips:** **Load music** (toolbar) or **+ timeline** (Assets) adds a file. The first one goes at 0 and sets the beat grid; later ones go at the playhead on the first free audio track.
- **Editing clips:** drag to move, drag the edges to trim (the in-point is kept, as with scene clips), and press Delete with the timeline focused to remove one.
- **Inspector:** start, in-point, length, track, gain (dB), and fade in/out.
- **Crossfade:** when a clip overlaps another one, **⤨ Crossfade from …** sets matching equal-power fades over the overlap.
- **One mix for everything:** the clips are mixed into a single soundtrack. Playback, Detect, `uFFT`, the Shadertoy audio texture, modulators, video export and the HTML player all use that same mix.

## 3D viewport (Blender-style)
The viewport shows the scene camera by default. Anything you do in the free view stays in the editor and is never exported.

| Action | Keys / mouse |
| --- | --- |
| Orbit / pan / zoom | middle drag / Shift+middle / wheel or Ctrl+middle (no middle button: Alt+left drag, Alt+Shift+left) |
| Camera view ⇄ free view | Numpad 0 (orbiting leaves camera view, starting from the camera's framing) |
| Move the scene camera to the view | Ctrl+Alt+Numpad 0, or **Camera → view** |
| Front / right / top | Numpad 1 / 3 / 7 (Ctrl = opposite side); Numpad 2 4 6 8 orbit in 15° steps |
| Frame selected | Numpad . or F |
| Select | click (lights and the camera by their markers) |
| Move / rotate / scale | G / R / S, then X/Y/Z for an axis (Shift+axis = the other two), type a value, Ctrl snaps, Shift for precision, click/Enter to confirm, right-click/Esc to cancel |
| Gizmo | the ✥ ⟳ ⤡ toolbar buttons, World/Local orientation |
| Clear transform | Alt+G / Alt+R / Alt+S |
| Duplicate / delete / hide | Shift+D / X or Delete / H (Alt+H unhides all) |
| Add | Shift+A or **+ Add** (meshes, text, lights, imported models), placed where the mouse points on the floor |
| Import | drop a .glb / .gltf / .usdz on the view to place it on the floor |

Edits are single undo steps. If a param is animated, the edit sets a key at the playhead (auto-key), the same as the Inspector.

## Vertex shaders (deform)
Meshes, text and models run a GLSL `vec3 deform(vec3 p, vec3 n)` on every vertex. Select the object and its code opens in the Shader panel. **Deform presets…** has 14 to start from:
- twist + noise
- sine wave / flag
- ripple
- beat explode
- spherize
- bend
- squash and stretch
- melt
- glitch slices
- audio spikes
- audio terrain (use a Plane)
- jelly wobble
- voxelize
- tornado spiral

Their [expose] values are animatable like any other param.

### More vertices: detail and subdivision
A deform shader can only move the vertices that exist, so give the object enough of them:
- **Meshes:** the **detail** slider (0–6, default 2). Each step doubles the segments of the primitive.
- **Text and models:** **Subdivision → detail** (0 = original mesh). Each step halves the maximum edge length. Triangles are split along their longest edge, and UVs, vertex colours, skinning and morph targets are carried along. Shared edges split at the same point, so no cracks open.
- **Smooth:** pushes the new vertices onto a curved surface, rounding low-poly models like a subdivision surface.
- Changing either one rebuilds the geometry, so set them once rather than animating them. Very high levels on big models are capped (the original mesh is kept).
- **Lighting:** normals are recomputed from the deformed surface, so ripples and spikes catch the light. Add `#define KEEP_NORMALS` to the deform code to keep the original normals.

## Images on 3D objects, masks and blends
- **Image maps:** Mesh, 3D Text and Model nodes have an **image** input. Wire any image node into it: a shader, another scene's output, or the Render 3D itself (that gives a feedback "infinite mirror").
  - **Mapping modes:**
    - UV: the object's texture coordinates.
    - Screen: a window into the image. Feed it the same image as the background and the letters are carved out of it.
    - Refract: glass that bends what's behind.
    - Reflect: chrome / matcap.
  - **Controls:** amount, glow (0 = painted on and lit, 1 = shows the image as is), refraction, and scale/offset/scroll. All of them are animatable.
- **Render 3D as a mask:** its output alpha marks where the objects are.
- **Blend / mask** effect: A (iChannel0) is blended with B (iChannel1) through a mask (iChannel2).
  - Ten blend modes and opacity.
  - Mask sources: a Render 3D's alpha, luminance, or B's alpha.
  - Invert, threshold, feather, grow/shrink and edge glow.
  - Example: fire inside the letters over caustics outside.
- **Merge layers** (Graph › + Add node, first in the Image group): stacks up to four images. iChannel0 is the bottom, iChannel1–3 go on top.
  - Each layer has a mode (Off, Normal, Add, Screen, Multiply, Overlay, Difference, Lighten, Darken, Subtract), opacity, a luma key (dark parts become see-through), zoom and offset.
  - Example: a Kaliset shader into iChannel0, a Ring wormhole into iChannel1, and Merge into Output.
  - Keyframe the opacities to crossfade between layers, or drive them from the beat with ∿.
- **Outer glow** (Outliner › + Add effect, or Graph › + Add node): a halo around 3D objects, put right after a Render 3D.
  - The halo comes from the objects' shape (Render 3D alpha) or from brightness, so dark and textured objects glow too. Bloom needs bright pixels.
  - **Controls:** colour, intensity, radius, falloff, spread and inner glow, plus "behind" to keep the objects themselves clean.
  - **Colour options:** the image's own colours, a rainbow cycle, beat pulse and flicker.
- **Copy / paste nodes between scenes** (Graph):
  - Select one or more nodes (Shift-drag or Ctrl-click) and press **Copy** (Ctrl+C). Then **Paste…** (Ctrl+V) and tick the scenes to paste into.
  - **🔗 Linked** copies share their settings with the original and each other: params, code, data and ∿ modulators. Edit any one and every scene follows, as one undo step. Keyframes stay per scene.
  - **⧉ Copy** makes independent nodes.
  - Pasted effects go on top of each scene's chain, and 3D objects go into its Render 3D.
  - Linked nodes show 🔗 in the graph. The Inspector shows how many scenes share the settings, plus **Unlink**.
- **Displace by map** effect: bends iChannel0 by iChannel1, for example a Render 3D of letters refracting the scene behind them.
- **Wires:** to disconnect one, right-click it, double-click it, or hover it and click ×. Drag a wire's end off its port to unplug it, or onto another port to move it.

## Signal nodes
Control values that drive any param through its ∿ modulator: frequency band (any Hz range, from the soundtrack or a muted analysis-only stem), envelope (on beats, bars, hits or a band threshold), sample & hold, 16-step × 4-lane sequencer, Euclidean rhythm, LFO, combine (math), and live MIDI / OSC input (`npm run osc-bridge`) that can be recorded into keys for the player and export.

## Shader presets
Forty-eight effects, all editable with `[expose]` params:
- **Classic:** plasma, plasma rings with feedback trails, rotozoomer, texture tunnel, starfield, copper bars, twister, fire, metaballs, Julia, vector dot sphere, Truchet tiles, matrix rain, moiré, sunburst, DNA helix, lightning, fractal flame, fractal tree, Mandelbrot zoom, neon ribbons.
- **Backdrop:** Voronoi, checker floor with sky, synthwave mountains, hex pulse grid, spiral galaxy, aurora, clouds, water caustics, volumetric nebula.
- **3D:** block tunnel, infinite spheres, Kaliset flight, Menger sponge, ring wormhole, Mandelbulb, Mandelbox, black hole, raymarched city, ferrofluid.
- **Audio:** spectrum bars, oscilloscope, Chladni patterns, Lissajous / XY scope (stereo), spectrum waterfall.
- **Simulation:** reaction-diffusion (Gray-Scott), Lenia, fluid. They step from black at the clip start, so seeking and export show the same frames as playing.

Pick them from **+ Shader…** (new scene), **Add node** in the Graph, or **Presets…** in the Shader panel (replaces the code; Ctrl+Z undoes). All of these open the library window: preview cards with live previews on hover, tabs, group filters and search.

The **block tunnel** has controls for:
- camera: speed, twist, roll, sway, field of view
- tunnel: radius, wobble, wall on/off
- blocks: count, spacing, size (x/y/z), shape (box, rounded, sphere, cross, torus), rounding, spin, inset
- render style: solid, **wireframe** (edge-only box frames with adjustable thickness) or glow only
- glow, fog, colours, bass pump and beat flash

## Effects
Add them with **Add effect** (they are applied in order and can be reordered):
- sine scroller, bloom, RGB split, film grain, vignette, glitch, CRT, colour grade, feedback trails, kaleidoscope, pixelate, mirror
- retro dither (Bayer, 1-bit or limited palettes), VHS tape, zoom blur, neon edges, halftone, beat strobe/invert, wave displace, duotone, ASCII text mode
- blur (Gaussian, motion, tilt-shift, lens), sharpen / clarity, film emulation (stocks, halation, gate weave, grain, dust), anamorphic flare, LUT (.cube or PNG), heat haze, pixel sort, painterly (Kuwahara), riso print, grow / shrink (morphology), chroma key
- colour: levels, curves (draggable tone curves), invert, hue / saturation, colour balance, channel mixer, gradient map, posterise, threshold, brightness / contrast
- time effects that read past frames: slit scan, time displacement, motion blur / echo, optical flow, datamosh

## Sine scroller
**Add effect → Sine scroller (text)** draws scrolling text over the scene. The text and font are set in the Inspector.
- **Wave:** sine per column or a whole-line bounce. Amplitude 0 gives a straight scroller.
- **Scroll:** speed, start delay, loop and gap.
- **Placement:** vertical position and size.
- **Look:** top/bottom gradient, rainbow, outline, drop shadow, mirror reflection and opacity.

Every value is animatable.

## Beat matching
- **Load music** (toolbar) or drop a file into **Assets**. The audio is decoded, then the tempo and downbeat are detected in a worker:
  1. Spectral flux gives the onsets.
  2. Autocorrelation finds the tempo roughly.
  3. A beat comb fitted across the whole track refines the tempo.
  4. Bass energy picks the beat phase and the downbeat.
- The beat grid (BPM, downbeat **Offset**, beats per bar) drives the bar ruler, snapping, `uBeat` and the metronome.
- Manual tools:
  - **Tap** sets the tempo from your taps.
  - **⤓ here** puts a downbeat at the playhead.
  - **‹ ›** nudge the grid by ±10 ms.
  - **♩** toggles a metronome so you can check the grid against the music by ear.
  - **Detect** re-runs the detection.
  - **÷2 / ×2** halve or double the tempo. Use them if things fire twice per real beat (double time) or half as often.

### Hits: pulse on the actual kicks
The beat grid ticks regularly. **Hits** are the moments the music actually hits, so you can pulse only on real kicks rather than on every grid beat.
- **Controls** (strip above the Timeline):
  - **listen:** kick (35–120 Hz), bass (35–300 Hz) or full range.
  - **threshold:** 0–1, relative to the recent loudest hit, so it doesn't depend on volume.
- **Timeline display:** the waveform strip shows hit strength as amber bars, the threshold as a dashed line, and a tick on each hit that counts.
  - Raise the threshold if hats, bass notes or fills fire. Lower it if kicks are missed.
  - The count and hits-per-minute show whether it matches the tempo.
- **Using hits:**
  - the ∿ modulator source **Hits** (with a sharpness control for the decay)
  - the shader and vertex-deform uniform `uHit`: 1 on a hit, decaying to 0
- **Saved with the project**, so the video export and HTML player pulse identically. VJ mode starts from the same settings.
- **VJ mode** adds a live **beat scope**: the last 4 s of hit strength against the beat clock's lines (amber = downbeat). The lines should sit on the amber hits.
  - A line between every pair of hits means double time: press **÷2**. Auto keeps following at the new octave.
  - **Range** limits the tempos the detector may choose (house and techno 110–140, DnB 155–185, and so on).
  - **‹ ›** nudge the beat phase by 10 ms.

## Timeline and curves
- **Timeline:**
  - Drag a clip to move it (vertically to change track); drag its edges to resize.
  - Double-click an empty lane to add a clip of the selected scene.
  - Delete removes the selected clip.
  - Moves snap to the beat grid; hold Shift to place freely.
  - Ctrl+wheel zooms; wheel or Alt+drag scrolls.
  - When clips overlap, the higher track wins.
  - Each clip has a **Transition in** and a **Transition out**: cut, crossfade, fade to/from black, wipe, flash or zoom. Crossfade blends with the clip below, or with black if there's none; fade black always goes through black.
  - **The production ends at the end of its last clip** (the dashed green **END** line). The HTML player and video export stop there, with a short audio fade, even if the music is longer.
- **Keys belong to the scene.** Scene param keys are stored in scene-local time, so moving a clip moves its animation. Trimming a clip's left edge changes its **in-point**, and the content stays put. A scene used in two clips animates the same way in both. Master params (Audio) are keyed in song time.
- **Curves:** uses the same time view as the timeline.
  - Drag keys to move them.
  - Double-click to add a key.
  - Right-click a key to cycle step, linear, smooth and ramp.
  - Del removes the selected key.

## Projects
- **Autosave:** the project is saved to IndexedDB, and asset bytes are stored there too. Reloading restores everything, including the music.
- **Save / Open:** a `.demo.zip` holds `project.json` plus `assets/`.
- **Undo / redo:** Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y, or ⌘ on Mac). These work everywhere, including while a slider or field has focus, except in the code editor, which has its own text undo. A drag counts as one step, and repeated slider or typing edits merge into one step.
- **Reset:** ↺ next to a param name restores its default and removes its keys and modulation. **↺ Reset all** in the node header does this for every param. Both are undoable.
- **Assets:** audio, models (glb, gltf, usdz) and images. Models are stored now and can be placed once the model node arrives in Phase 3.

## Export (⇪ Export in the toolbar)
- **Render video:** MP4 (H.264 + AAC), or WebM (VP9 + Opus) when the browser can't encode MP4.
  - Sizes from 720p to 4K, plus square and vertical; frame rates from 24 to 60 fps; the whole production or a time range.
  - Frames are rendered one at a time, so the video is smooth whatever your GPU speed.
  - Audio is mixed offline through the master Audio node, including its automation and modulation.
- **HTML player:** one self-contained `.html` file containing the engine, the project and the assets it actually uses. It works offline, with a start screen and fullscreen; Space pauses and F toggles fullscreen.
  - The player template is built by `npm run build:player` into `public/_player/`. This runs automatically before `npm run dev` and `npm run build`. Run it again after changing engine code while the dev server is running.
  - The template is about 2.8 MB (three.js, all model loaders and the font). Draco-compressed glTF isn't supported in exported players yet.

### Windows .exe
**Export → Windows .exe** produces one executable that plays the demo fullscreen in the Edge WebView2 built into Windows 10/11. No install, no browser window.
- **Keys:** Esc quits, F11 toggles fullscreen, Space pauses.
- **Build the shell once:** the native shell (`player-shell/`, Rust + wry/tao, about 460 KB) is built by `npm run build:shell` into `public/_shell/`. It needs Rust with the MSVC build tools. Export then appends the HTML player to it: `[shell][html]["DEMOTOOL"][u64 length]`.
- **Check an exe:** `demo.exe --check` writes `%TEMP%demotool-player-check.txt` describing the embedded demo without opening a window.
- **Unsigned:** the exe isn't signed, so SmartScreen may show "Run anyway" the first time.

## VJ mode (live)
Switch **Create | VJ** in the toolbar. Your scenes become live channels that play until you switch them; there's no timeline. Create mode's layout comes back unchanged when you switch back.

- **Preview / Program:** Program is what's on the projector, and Preview is the scene you've queued.
  - **TAKE** (Space) puts Preview on air with the chosen transition (cut, crossfade, fade through black, wipe, flash or zoom) over N beats.
  - Take can wait for the **next bar or beat**, so cuts land on the music. Esc cancels a waiting Take.
  - The **crossfader** blends by hand. Let go past halfway and the preview stays on air.
- **Scene deck:**
  - Click (or press 1–9, 0) to queue a scene.
  - Double-click to take it.
  - Shift+click (or Shift+number) cuts straight to it.
  - **B** fades to black and back.
- **Scene time:** a scene's time restarts when it goes on air. Keyframes loop every whole number of bars. Time wraps on a bar about every 30 minutes, so shaders can run all night without losing precision.
- **Live sliders:**
  - The panel on the right lists the nodes that make the selected scene's picture. Pick one and tweak its sliders, on air or not.
  - Tweaks are a **live layer**: the preview, program monitor and output use them, but the scene itself (and Create mode) is never changed.
  - Tweaked sliders and scene cards show an amber ●.
  - **Revert** drops the tweaks. **Save to scene** writes them into the project as one undo step.
  - Keyframes, ∿ modulators, names and text can't be edited in VJ mode.
- **Audio:**
  - **Sources:** the default input or a chosen one (line-in or an audio interface from the mixer, a loopback device such as VB-Cable or BlackHole, or a mic), an audio file for rehearsing, or the project's music.
  - **Signal:** the input is analysed only, never played back. Echo cancelling, noise suppression and auto-gain are off.
  - **Analysis:** the same four bands, Shadertoy audio texture, beat and ∿ modulators as Create mode, computed in real time.
- **Tempo:**
  - **Auto** tracks the beat: tempo by autocorrelation of kick onsets, and phase by comb fitting. The dot shows confidence.
  - **Tap** (T) sets the tempo and switches Auto off.
  - **Resync** (R) marks the downbeat.
  - **Offset** (ms) shifts visuals to match sound system or projector latency.
- **▣ Open output:** a separate window runs its own engine at full resolution for the projector.
  - In Chrome it opens on the second screen if you allow window placement. Otherwise drag it there.
  - Double-click or press F for fullscreen.
  - The editor sends it the project, live state and audio, so the laptop's monitors stay small and cheap.

## Layout
- `src/engine/`: no React, shared by the editor and the future player and exporter. Covers the project model, params, curves, audio and FFT, beat detection, transport and audio FX, the graph, GLSL and the renderer.
- `src/editor/`: the React UI (dockview, Zustand with an undo history, CodeMirror) and the IndexedDB/zip IO.

## Roadmap
1. ✅ Skeleton and live coding.
2. ✅ Timeline, automation, beat matching, undo, autosave and assets.
3. ✅ Three.js scenes: models, 3D text, meshes, lights, camera, vertex deform, effects, bloom and Shadertoy compatibility.
4. ✅ Node graph UI (@xyflow/react). Next: node previews, grouping, instancing/particles and shadows.
5. Export to a standalone HTML player and to video via WebCodecs and mediabunny.
6. Templates and polish.

## Showcase demo
*Slide'n'Drive* (`public/demo/`) is a classic 2000s-style demo built entirely with demotool. Open it from the start screen, or add `?demo` to the URL (`?nodemo` starts empty). Its source is the project file `public/demo/slidendrive.demo.zip`, edited in the editor like any production. `npm run build:demo` (with `npm run dev` running) re-exports the standalone player from it; to publish a new edit, Save it and run `node scripts/build-demo.mjs your-edit.demo.zip`. The first version was built entirely in code: `scripts/build-demo-in-code.mjs` builds that original through the editor's own actions (into `demo-in-code/`). Read it to see how a production is put together in code.

## License
Copyright © 2026 Mark Muller.

demotool is licensed under the **GNU Affero General Public License v3.0 or later** (AGPL-3.0-or-later); see [LICENSE](LICENSE). You may use, study, change and share it. If you distribute it, or run a modified version as a network service, you have to release the complete source of your version, including any product it is built into, under the same license.

**Commercial licensing:** to build demotool's code or shaders into a closed-source product, contact the author for a separate commercial license.

**Your productions are yours.** Demos, videos, images and project files you make with demotool are not covered by the AGPL, and neither are your own shaders, music and models. As an additional permission under section 7 of the AGPL, you may distribute an exported HTML player or standalone executable of your own production under terms of your choice, including the copy of the demotool engine it contains, provided that engine copy is unmodified (as produced by the export) and you do not use it to provide a general-purpose editing, VJ or playback application for other content. This permission does not apply to the editor, to modified copies of the engine, or to the built-in shader library used outside an exported production.

Bring your own music and models. The only media in the repo is the showcase track `audio/slidendrive.mp3`, included with permission for the demo.

Tracker modules are played by [libopenmpt](https://lib.openmpt.org/libopenmpt/) (BSD-3-Clause, © OpenMPT Project Developers and Contributors), compiled to WebAssembly by [chiptune3](https://github.com/DrSnuggles/chiptune) (MIT). Physics is [Rapier](https://rapier.rs) (Apache-2.0).
