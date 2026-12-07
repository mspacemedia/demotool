# 4. Shaders

A **Shader** node runs a GLSL fragment shader for every pixel. Select one and its code opens in the **Shader** panel.

## Live coding
- **Recompiles as you type:** about 0.3 s after you stop. **Ctrl+Enter** or **Ctrl+S** recompiles immediately.
- **Errors:** they're underlined in the code and listed under the editor, and the Outliner shows a red mark. **The last working version keeps running**, so a typo never blanks the screen.
- **Presets…** replaces the code with one of the built-in effects. Ctrl+Z brings yours back.

## A minimal shader

```glsl
[expose, range(0, 8), default(2), tooltip("How fast the colours move")]
uniform float speed;
[expose, color, default(1.0, 0.3, 0.6)]
uniform vec3 tint;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float v = 0.5 + 0.5 * sin(uv.x * 10.0 + uTime * speed);
  v += uFFT.x;                       // bass makes it brighter
  fragColor = vec4(tint * v, 1.0);
}
```

`speed` and `tint` appear as a slider and a colour picker in the Inspector. Like every param, they can be keyframed and driven by the music.

## Making controls: `[expose]`
Put attributes on the line above a uniform. Only uniforms marked `expose` get a control.

| Attribute | Effect | Example |
|---|---|---|
| `expose` | Make it a control | `[expose]` |
| `range(min, max)` | Slider range | `range(0, 10)` |
| `default(...)` | Starting value (one number per component) | `default(0.2, 0.6, 1.0)` |
| `step(s)` | Step size | `step(0.5)` |
| `color` | Colour picker (vec3/vec4) | |
| `toggle` | Checkbox, 0 or 1 | |
| `options("A", "B", …)` | Dropdown; the uniform gets 0, 1, 2… | `options("Off","Low","High")` |
| `label("...")` | Display name | |
| `header("...")` | Start a new collapsible section | `header("Camera")` |
| `tooltip("...")` | Hover text | |
| `unit("...")` | Unit shown after the value. With `unit("s")` the Timeline marks where the time falls while you hover over or drag the control | `unit("°")` |
| `sceneTime` | A moment in the scene in seconds: the slider spans the scene's clip | `[expose, unit("s"), sceneTime]` |
| `curve("...")` | On `vec2` uniforms: one point of a tone curve (x = in, y = out). Points with the same name that follow each other are drawn as one draggable curve; several names get tabs. Evaluate with `curve5(p0, p1, p2, p3, p4, x)` from `#include "colour"` | `curve("RGB")` |

Combine them: `[expose, header("Motion"), range(0, 8), default(2)]`. They can also be written as a comment: `// [expose, range(0,1)]`.

### Right-click a number
You don't have to write the attributes yourself. **Right-click any number** in the code, give it a name and press **Enter**. The number becomes an `[expose]`d uniform with a range around its value (for `0.725`: 0–1.5, default 0.725), and a slider appears in the Inspector.
- On a top-level `const float x = 1.25;` or `#define X 1.25` line, that line turns into the uniform, so every place that uses it follows the slider.
- Whole numbers (`64`) become `int` controls.
- Ctrl+Z undoes it.

A `const` that is also used in another `const` or an array size can't become a uniform. You get a compile error, and Ctrl+Z brings the code back.

Supported types are `float`, `int`, `vec2`, `vec3` and `vec4`.

## Built-in uniforms

| Uniform | Value |
|---|---|
| `uTime` | Song time, in seconds |
| `uLocalTime` | Seconds since this clip started |
| `uBeat` | Song position in beats (2.5 = halfway through the third beat), locked to the beat grid |
| `uResolution` | Output size in pixels (vec2) |
| `uFFT` | vec4 of music levels 0–1: x bass, y low-mid, z high-mid, w treble |
| `uHit` | 1 at each detected kick ([hit](09-music-and-beats.md#hits)), decaying to 0 |
| `uPrev` | This scene's previous frame (for feedback). In a [simulation](#simulations), the state after the previous step |
| `historyAt(uv, framesAgo)` | A past frame of the input on iChannel0 (a function, see [Frame history](#frame-history)) |
| `uStereo` | Stereo waveform texture, 512×2: `texture(uStereo, vec2(x, 0.25)).x` is the left channel, `0.75` the right (0.5 = silence). A mono track gives the same signal on both rows |

Handy expressions:

```glsl
float beatPulse = pow(1.0 - fract(uBeat), 4.0);     // spikes on every beat
float barPulse  = pow(1.0 - fract(uBeat / 4.0), 4.0); // on every bar
float kick      = uHit;                              // only on real kicks
```

Includes with ready-made functions: `#include "common"`, `#include "noise"`, `#include "sdf"`, and `#include "colour"` (`luma709`, `rgbToHsv` / `hsvToRgb`, `rgbToHsl` / `hslToRgb`, and the tone curve `curve5`).

## Simulations
Put `#pragma simulate rate(N) scale(S)` in a shader and it becomes a simulation: `mainImage` is one step, which reads the previous state from `uPrev` and writes the new one.
- The state starts black at the clip start and steps **N times a second of clip time** (default 60), whatever the frame rate. Playing runs the new steps; a jump restores the nearest kept snapshot and steps on from there. The editor, the HTML player and video export therefore all show the same picture.
- The state is stored as 32-bit floats, all four channels (alpha is kept, so it can hold a fourth value). It is `round(1080 × S)` rows tall whatever the output size (default **S** 1), with the width following the aspect ratio.
- Add `void mainDisplay(out vec4 fragColor, in vec2 fragCoord)` to turn the state into the picture you see. It reads the state from `uPrev`. Without it, the state is shown as it is.
- `iFrame` is the step number (0 on the first step), and `iTime` the clip time of that step.
- Changing the code, a control, its keyframes or a modulator starts the simulation again from black. Steps are cheap but not free: a 1080p state at rate 900 runs 15 steps per frame.

## Frame history
An effect that calls `historyAt(uv, framesAgo)` (or reads `uHistory` itself) gets the past frames of its iChannel0 input. `framesAgo` counts 60ths of a second of clip time, with fractions blending between two frames, and 0 is the current frame.
- `#pragma history frames(N) scale(S)` sets how many frames are kept (2–120, default 32) and their size relative to the output (default 0.5).
- After a jump the missing past frames are drawn again at their own times, so seeking and export match playing. In VJ mode, frames that were never drawn are filled with the current one.

## Shadertoy code
Single-pass shaders from shadertoy.com paste in unchanged. Paste them into a **Shader** node (the panel says **Fragment**), not into a 3D object's vertex deform. If you paste one into a vertex deform, the editor stops and offers to **put it in a new scene** instead.
- **Inputs:** `iTime`, `iResolution`, `iTimeDelta`, `iFrame`, `iDate`, `iMouse`, `iSampleRate`, `iChannel0–3`, `iChannelResolution` and `iChannelTime` are all provided. `iTime` is the clip's local time.
- **Mip levels:** if the code reads a channel with `textureLod(iChannelN, …)`, every node wired into a channel gets a full mip chain each frame, so `textureLod` returns real blurred levels. Big blurs and glows can read a low level instead of making many full-resolution taps, which is much faster. The Outer glow effect does this.
- **Time:** a shader that uses `iTime` gets a **Shadertoy time** section in the Inspector:
  - **time speed** sets how fast `iTime` runs (0 freezes it, negative runs it backwards). When you keyframe it, `iTime` is the running total, so speeding up or slowing down never makes the picture jump. A music modulator on it works too.
  - **time offset** starts the shader further along.
- **Mouse:** a shader that uses `iMouse` gets a **Shadertoy mouse** section:
  - **Live** (the default): drag in the viewport. Exports have no mouse, so there `iMouse` is 0.
  - **Animated:** a keyframeable **position** (0–1 across the screen) and **button down**. It works in exports, so use it for shaders whose camera follows the mouse.
  - **Off:** always 0.

### Code from other sites
Paste a whole shader and it is converted to the Shadertoy form automatically. A note lists every change, with **Paste the original instead** to undo it.
- **GLSL Sandbox:** `void main()` + `gl_FragColor`, `time`, `mouse`, `resolution`, `surfacePosition`. `backbuffer` becomes iChannel0 set to *Previous frame*.
- **The Book of Shaders:** `u_time`, `u_resolution`, `u_mouse`.
- **twigl** (geek mode): `FC`, `r`, `t`, `m`, `o`.
- **GLSL ES 3 / three.js:** `#version`, `out vec4 …`, `vUv`, and copies of Shadertoy uniforms such as `uniform float iTime;`.
- **Everywhere:** precision lines, `#ifdef GL_ES` blocks and `#extension` lines are removed, and `texture2D` becomes `texture`. Other `sampler2D` uniforms become iChannels, and other plain uniforms get `[expose]` so they have a control.

Code that is already in the editor can be converted with **Convert to Shadertoy format** in the panel bar. The button appears when the converter finds something to change.

Not supported: sound shaders (`mainSound`), cube-map channels and VR. The note says so when it finds them.
- **iChannels:** the four texture inputs a shader can read. Set each one in the Inspector to:
  - **Previous frame:** feedback, as Shadertoy's "Buffer A reading itself".
  - **Music:** Shadertoy's 512×2 audio texture (spectrum in row 0, waveform in row 1).
  - **Image:** one of your image assets, with filter and wrap options.
  - **Scene:** another scene's picture.

  Wiring something into the node's `iChannelN` port in the Graph overrides the setting.
- **Multipass:** use **⇩ Shadertoy** in the Scenes panel (see below), or build it by hand: a Shader node per buffer, with Buffer A's output wired into the iChannel that reads it.

### Importing a multipass shader
**⇩ Shadertoy** in the Scenes panel imports a shader with all its passes (Common, Buffer A–D, Image) as a new scene. It gets a clip at the end of the timeline.

1. **Get the shader's JSON.** Open the shader on shadertoy.com, press **F12**, go to **Console**, and run:
   ```
   copy(JSON.stringify(gShaderToy.exportToJSON()))
   ```
   This copies the JSON to your clipboard.
2. **Paste it** into the dialog, or load a saved `.json` file. Pasting the JSON straight into the Shader panel also opens the dialog.

   With a Shadertoy API key you can fetch a shader by its link instead. This only works for shaders published as *Public + API*. The key stays in your browser.
3. The dialog lists every pass and what each iChannel reads. Press **Import as new scene**.

What you get:
- **One Shader node per buffer**, plus one for Image wired to Output. When a pass reads another buffer, there's a wire into that iChannel. When a buffer reads itself, its iChannel is set to *Previous frame*.

  The order matches Shadertoy's. A buffer read by a pass earlier in the chain gives that pass the previous frame, so feedback loops between buffers (A ↔ B) work.
- **Common code** is copied to the top of every pass.
- **Inputs:** music and microphone inputs become the production's music. Textures are downloaded into **Assets**, and if a download fails the note tells you which image to add yourself. Keyboard, webcam, video, cube-map and volume inputs aren't supported, and the note lists them.
- **Buffer sampling:** buffers are always sampled with linear filtering and clamp. If a pass asks for nearest or repeat, the note says so. Reads with `texelFetch` are unaffected.
- **Precision:** buffers are 16-bit float. Most simulations work, but ones that need full 32-bit precision may drift.

Check the licence of shaders you paste. Many Shadertoy shaders are CC BY-NC-SA, which doesn't allow commercial use.

## Presets
Fifty-eight presets are built in, all with `[expose]` controls:

- **Basics:** plain building blocks.
  - **Solid colour:** one colour (and alpha) over the whole screen.
  - **Gradient – 2 point:** a linear gradient between two coloured points. Move the points to set its angle and length. **steps** splits it into flat bands; **beyond the points** clamps, repeats or mirrors it, and **scroll** slides the colours along.
  - **Gradient – 3 point** and **Gradient – 4 point:** three or four coloured points blended across the screen. The 4-point gradient starts with one colour per corner and stays a smooth four-colour blend when you move the corners (*Corners*); *Soft* blends by distance to each point instead. **drift** (3-point) moves the points in slow circles, **hue spin** (4-point) passes the colours round the corners.
  - **Gradient – radial / angular:** radial, conic, diamond or square, with 2–4 colour stops at keyframeable positions.
  - All gradients can **blend in** *Linear light*, which mixes colours the way light does (red to green passes through yellow, not brown), and **dither** hides banding.
  - **Tiles:** square, brick, hexagon or triangle tiles with grout, bevel, random colours (**B share**, **variation**, **seed**) and a **beat flash**. **mosaic of input** colours each tile from the image wired into iChannel0.
  - **Pattern:** checker, grid lines, stripes or dots in two colours, with rotation and scroll.
  - **Noise:** value, Perlin, fractal (fBm), ridged, turbulence or cells (Worley), mapped to two colours. **evolve speed** animates it.
  - **Shape:** a circle, rectangle, polygon, star, ring or cross with fill, stroke, glow and rounded corners. **transparent background** leaves only the shape, to merge over other layers.
  - **Test card:** colour bars, a grey ramp, a grid, a circle and safe-area frames, to check a screen or projector.
- **Classic:** plasma, plasma rings, rotozoomer, texture tunnel, starfield, copper bars, twister, fire, metaballs, Julia, dot sphere, Truchet, matrix rain, moiré, sunburst, DNA helix, lightning, fractal flame, fractal tree (L-system), Mandelbrot zoom, neon ribbons.
- **Backdrop:** Voronoi, checker floor, synthwave mountains, hex grid, spiral galaxy, aurora, clouds, water caustics, volumetric nebula.
- **3D (raymarched):** block tunnel, infinite spheres, Kaliset flight, **Menger sponge flythrough**, ring wormhole, Mandelbulb, Mandelbox, black hole, raymarched city, ferrofluid.
- **Audio:** spectrum bars, oscilloscope, Chladni patterns, Lissajous / XY scope, spectrum waterfall. Spectrum bars and the oscilloscope have **position** and **size** settings (Placement) to put them anywhere on screen. Outside their box, the alpha is 0, so a Merge layers effect can lay them over another scene.

### Fractals and space
- **Mandelbulb / Mandelbox:** an orbit camera (orbit speed and angle, height angle, distance, field of view, roll). Lower the **distance** to fly inside. The Mandelbulb's **power** and the Mandelbox's **scale** shape the fractal, and the bass can push both (**bass power**, **bass morph**). Negative Mandelbox scales give the classic box, positive ones the spiky form.
- **Black hole:** light rays bend around the hole, so the accretion disc shows above and below it. The disc's side spinning towards you is brighter (**doppler**). Set the disc's inner and outer radius and its speed.
- **Volumetric nebula:** a flight through glowing gas. **Threshold** clears space between the clouds and **steps** trades quality for speed.
- **Raymarched city:** an endless avenue between towers. Set flight height, weave, tower height and how many windows are lit. Windows flicker with the music.
- **Mandelbrot zoom:** keyframe **zoom**, or set a **zoom speed**. Single-precision floats run out of detail at a zoom of about 15, so the zoom bounces back there.

### Generative and audio
- **Lightning:** bolts between two points, with branches. A new bolt strikes every beat, every 2 beats, every bar, on hits, or continuously (crackle).
- **Fractal tree:** an L-system tree in which every branch is different. The **seed** picks a new tree, and you set how random the angles and lengths are, how much the branches bend, droop (1.5 or more gives a weeping willow) and get pruned, and two- or three-way branching. Keyframe **grow** (0 to 1) to watch it sprout, branch by branch, and **bloom** to bring on leaves or blossoms. Wind runs outwards from the trunk, the bass sways it, and petals drift down. Colours for bark, leaves, sky and ground make it blossom, summer or autumn.
- **Fractal flame:** swirls from flame variations (sinusoidal, swirl, spherical, horseshoe). Each has its own amount, and the mix drifts over time.
- **Ferrofluid:** a glossy black blob that grows spikes on the bass and on hits.
- **Chladni patterns:** sand gathers on the still lines of a vibrating plate. The bass and mids change the mode (**audio morph**).
- **Lissajous / XY scope:** plots the left channel against the right (uses `uStereo`), or draws classic a:b figures without music. **Goniometer** rotates the plot 45° (mid/side). **Persistence** adds phosphor afterglow.
- **Spectrum waterfall:** a scrolling spectrogram. It builds up while the music plays, so after a jump in the timeline the history starts empty.

### Simulations
These three run a [simulation](#simulations): the picture grows step by step from the clip start, and a jump in the timeline shows exactly what playing would have shown.
- **Reaction-diffusion:** two chemicals (Gray-Scott) that grow spots, stripes, mazes or coral. **pattern** picks a feed/kill pair; **speed** runs more steps a frame. **seed on hits** drops new seeds on each kick, and **bass feed** lets the bass feed the growth. **relief** lights the pattern like an embossed surface.
- **Lenia:** smooth artificial life. Cells grow where their neighbourhood (a ring of **radius**) is about **growth centre** full, give or take **growth width**, and fade elsewhere. Small changes to these two decide between dying out, wandering worms and filling the screen. **reseed on hits** drops new life on each kick.
- **Fluid:** coloured ink in water, stirred by orbiting jets and by bursts on each kick. **jets**, **force**, **swirl** (extra curl in the eddies), **drag** and **fade** shape it, and **kick burst** stirs it on each kick; the ink colour shifts where the water flows fast.

### Moiré circles
Two sets of concentric rings, A and B, laid over each other. Every pixel gets one of four colours: on a ring of A, of B, of both, or of neither. The overlap gives the checkered interference look.
- **Per set:** shape (rings, or straight stripes with an angle), centre, **frequency** (rings per screen height), **width** (ring thickness as a fraction of the spacing), **size** (radius of the ring field; outside it the set is off), ring speed (outwards or inwards), and an orbit that moves the centre.
- **Music:** rings thicken on the bass, and can jump outwards on the beat.
- **Colours:** four colours, or two-colour XOR.
- **A figure filled with a different pattern:** make a second copy of the scene (for example A = stripes, in warm colours), then combine the two through a **Blend / mask** effect with the figure as the mask.

### Menger sponge flythrough
The camera flies through the sponge's tunnels and randomly turns into side tunnels at junctions.
- **Flight:** route (branch off randomly, straight, spiral staircase, zig-zag, or always up), chance of going straight, how often it decides (in beats), turn smoothness, a **seed** for a different route, tunnel size.
- **Camera:** look yaw/pitch, roll and roll speed, banking into turns, field of view.
- **Look:** glow colour and a flash on the beat.

### Starfield
Fly through randomly scattered stars, mostly faint with a few bright ones, in blue, white and orange.
- **Stars:**
  - speed, layers (depth), density, spread.
  - Speed is multiplied into the time. For smooth speed changes, keyframe **time speed** instead.
- **Look:**
  - size (in pixels at 1080p), so stars stay crisp at any resolution
  - radial streaks, glow, twinkle
  - tint, and colour variety from all one tint to blue, white and orange stars
  - backdrop: faint, still stars far behind the moving field

An existing Starfield scene keeps its old code. To get the new one, pick **Presets… → Starfield** in the Shader panel (Ctrl+Z undoes it). Keyframes on speed, layers, streak and colour carry over.

### Block tunnel
- **Camera:** speed, twist, roll, sway, field of view.
- **Tunnel:** radius, wobble, walls.
- **Blocks:** count, spacing, size, shape (box, rounded, sphere, cross, torus), spin, inset.
- **Render style:** solid, wireframe or glow only.
