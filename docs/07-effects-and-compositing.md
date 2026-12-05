# 7. Effects and compositing

## Effect chains
Effects are shader nodes that take an image on `iChannel0` and output a changed one. Add them with **+ Add effect** in the Outliner, which puts them on top of the chain, or with **+ Add node** in the Graph.

Available effects:
- **Look:** bloom, vignette, film grain, outer glow, and:
  - **God rays:** light shafts streaming from **light position** out of the bright parts of the picture (brighter than **threshold**). **length**, **decay** and **ray colour** shape them; **bass boost** pumps them on the bass.
  - **Film emulation:** a film stock (warm negative, cool slide, bleach bypass, cross-processed, black & white), **halation** (the red-orange glow film gets around highlights), gate weave, flicker, grain that is strongest in the midtones, and dust and scratches. Weave, flicker, grain and dust change **film fps** times a second (24 by default).
  - **Anamorphic flare:** long horizontal streaks from lights brighter than **threshold**, like a widescreen lens. **keep colour** chooses between the classic blue streak and the light's own colour; **ghosts** add lens reflections mirrored through the centre.
- **Colour:** colour grade, duotone, LUT ([LUTs](#luts)), and:
  - **Levels:** input black and white, midtones (gamma), output black and white, plus offsets for red, green and blue.
  - **Curves:** tone curves for RGB, red, green and blue, five points each. Drag the points in the Inspector; the other curves show faintly behind the one you edit. **RGB curve on** *Brightness only* changes contrast without shifting colours. Every point is a normal control, so **◇** above the curve keys all its points at the playhead, and the points listed under the curve each have their own keys and modulators.
  - **Invert:** negative, brightness only (keeps the colours), opposite hues, or one channel (red, green, blue or alpha).
  - **Hue / saturation:** shift hue, saturation and lightness everywhere, or switch on **limit range** to change only colours near a **centre hue** (**show range** shows which). **Colourise** paints everything in one colour, keeping the lightness.
  - **Colour balance:** a colour each for shadows, midtones and highlights (grey = no change), with temperature and tint.
  - **Channel mixer:** build red, green and blue from the input's channels: swap channels, false colour, or a custom black & white (**monochrome**).
  - **Gradient map:** brightness becomes a colour from a gradient of 2–5 stops. **shift** slides it (with **cycle** for colour cycling), **hard steps** gives flat bands.
  - **Posterise:** fewer levels per channel or in brightness only, with optional ordered dither.
  - **Threshold:** two colours split at a level; the bass can lower the level.
  - **Brightness / contrast:** brightness, contrast, saturation and vibrance (boosts dull colours more than colourful ones).

  All colour effects pass the input's alpha through, so a keyed or Render 3D layer can be corrected before it is merged.
- **Retro:** CRT, VHS tape, retro dither (Bayer, 1-bit or palettes), halftone, ASCII text mode, pixelate.
- **Glitch and motion:** glitch, RGB split, zoom blur, wave displace, feedback trails, and:
  - **Heat haze:** rising, shimmering refraction. **area** puts it everywhere, in a band rising from the bottom (**reach**), or above bright areas, which count as hot. **direction** turns the whole effect (90 = rising). **show area** tints where it acts.
  - **Pixel sort:** runs of pixels whose brightness is between **low** and **high** get sorted, by brightness, hue, saturation or one colour, along rows or columns. Pixels outside the range stay put and split the runs; **max length** cuts long runs, and **randomness** varies the cuts from row to row. A wired **mask** (white = sort) limits where it acts. **progress** below 1 stops the sort part-way, for blocky half-sorted glitches; animate it from 0 to 1 to watch the image sort itself. It is the heaviest effect: about 10 ms a frame for rows at 1080p on a laptop GPU, and twice that for columns.
- **Time:** these read past frames of their input ([frame history](04-shaders.md#frame-history)), 60 a second, so they also work when seeking and in export.
  - **Slit scan:** each slice of the screen shows a different moment: bottom to top, left to right, in rings from the centre, or at an angle. **delay** is how many frames the oldest slice is behind; **bands** repeats the ramp.
  - **Time displacement:** every pixel is delayed by a map, bright = later. Use a picture or gradient on **iChannel1**, or the built-in moving noise, rings or gradient. **max delay** is in frames; **bass delay** adds more on the bass. **show map** shows the map.
  - **Motion blur / echo:** *smear* averages the last **length** frames; *echoes* leaves a number of fading copies. **blend** can also be lighten (bright trails) or add.
  - **Optical flow:** shows how the picture moves, as colours (direction = hue), as a displacement map (grey = still) to wire into Displace by map, or over the picture. **window** is the area each estimate looks at.
  - **Datamosh:** the broken-video look. While **mosh** is on, the picture freezes and is dragged in blocks along the motion of the live picture. Turn **mosh** off for a frame to show a clean picture (keyframe it), or switch on **restart on hits**. **bleed** lets some of the live picture through. It is a simulation, so a jump shows the same frames as playing.
- **Geometry:** kaleidoscope, mirror, and:
  - **Transform 2D:** move, zoom, stretch, rotate and spin the picture around a **pivot**, and scroll it. **outside the picture** leaves it transparent, repeats it (tiles), mirrors it or stretches the edge pixels.
  - **Lens distortion:** barrel (above 0) or pincushion (below 0), or a fisheye, with **colour fringe** towards the edges and a vignette. **fill the frame** zooms in so a barrel leaves no empty corners.
  - **Swirl:** twists the picture around a **center**, most in the middle. **speed** keeps it turning; **bass twist** adds more on the bass.
  - **Polar coordinates:** wraps the picture into a circle, or unrolls a circle into a strip. **morph** blends between the plain and the wrapped picture.
- **Blur and sharpen:**
  - **Blur** has four modes: Gaussian, directional (motion, with an angle), tilt-shift (a sharp band, set by **focus position** and **focus size**, and slanted by **angle**) and lens (a sharp point, set by **focus centre**). **Radius** is in pixels at 1080p and can be keyframed up to 200 at almost no extra cost. **Bass blur** widens it on the bass.
  - **Sharpen / clarity** has two modes: *Sharpen* for fine detail, and *Clarity* for local contrast over a wider radius. **Threshold** leaves grain and noise alone, **limit** stops halos at strong edges, and **luma only** avoids colour fringes.
- **Edges:** neon edges, and **grow / shrink** (morphology): dilate grows bright areas, erode grows dark ones, outline keeps only the edges. *By brightness* moves whole pixels (no new colours). To remove small bright specks, chain an Erode and then a Dilate with the same radius; to fill small dark holes, the other way round.
- **Stylise:**
  - **Painterly (Kuwahara):** flat areas turn into brush strokes while edges stay sharp. **anisotropy** stretches the strokes along edges and flowing lines; **sharpness** makes the strokes crisper.
  - **Emboss:** raised relief lit from **light angle**, grey or over the original colours (**keep colour**).
  - **Sketch (line art):** ink lines on paper from the picture's edges, with hatching in the shadows, paper grain, and **boil** for a wobbly hand-drawn look.
  - **Riso print:** the picture separated into two or three spot inks (pink, blue and yellow to start), each screened as dots or grain and slightly out of register, on textured paper. Each ink has its own **angle** for the dot screen. **jitter** shifts the layers every frame.
- **Rhythm:** beat strobe / invert.
- **Text:** plain text and the sine scroller.
  - **Text** puts still text over the picture: titles, credits, greetings, a single word. Type it in the Inspector (Enter starts a new line) and pick a font: Orbitron, the pixel fonts **Press Start 2P** (8-bit arcade), **Silkscreen** and **Silkscreen Bold**, and **VT323** (terminal) are built in, or import your own in Assets.
    - **Placement:** **position** (0..1 of the screen), **size** (font size as a part of the screen height), **rotation**, and **align**, which also decides which part of the text sits at the position (its left edge, middle or right edge).
    - **Letters:** **letter spacing** and **line spacing**. **crisp pixels** keeps hard pixel edges when a pixel font is blown up big.
    - **Look:** **colour** at the top of each line and **bottom colour** at the bottom (a gradient when they differ), **opacity**, **outline** with its colour, and **shadow** (an x, y offset in text heights) with its colour.
    - **Animation:** **reveal** types the text on (keyframe it from 0 to 1: the next letter fades in as it goes, spaces count as pauses), or **type speed** types it by itself, so many letters a second after **type delay**. **blink** flashes it on and off.
    - For an old-computer look, put a [Retro machine](#retro-machine) after it. Wire a picture into its input to put the text over it; with nothing wired it is on black.
  - **Scroller:** the sine scroller. Its **mirror** adds a water-style reflection. **mirror offset** sets how far below the text the water line is (in text heights; raise it when a big wave dips the letters into their reflection, and raise **y** with it if the reflection goes off-screen), and **mirror fade** sets how far down the reflection reaches. **fade in** and **fade out** fade the letters where they enter and where they leave: the screen edges on a line, the ends of the arc on a circle (as a fraction of the path; they swap with a negative speed).
  - **Path → Circle** runs the text round a ring instead of across the screen. **centre** and **radius** place the ring (the middle of the letters sits on it), **arc** shows only part of it (180 = a half circle), and **arc position** says where that part is (90 = top, -90 = bottom; animate it to swing the arc round). **facing**: *Outward* letters stand on the ring and read clockwise; *Inward* letters hang inside it and read along the bottom. **squash** flattens the ring into an ellipse, like a ring seen at an angle.
  - Speed, loop, gap, size, wave (now along the ring, in and out), outline, shadow, rainbow and opacity all work on the ring. On a full ring the gap stretches a little so that a whole number of repeats fits round it with no seam; a text longer than the ring has a start and an end, which **fade in** / **fade out** soften. The mirror only applies to the line.
- **Compositing:** merge layers, blend / mask, displace by map, **transition**, **luma key**, **silhouette** and **chroma key**.
  - **Transition:** switches from the picture on **iChannel0** to the one on **iChannel1** as **progress** goes from 0 to 1 (keyframe it): crossfade, wipe, iris, blinds, noise dissolve, pixelate, slide, diamonds or clock. **angle** turns wipes, blinds and slides, **softness** blurs the edge, and **edge width** draws a coloured line along it.
  - **Luma key:** makes dark parts see-through (or bright ones, with **invert**), to merge the layer over others with *Normal + use alpha*. **show matte** shows the key in black and white while you tune it.
  - **Silhouette (shape only):** keeps only the shape of its input and drops its texture and shading. The shape comes from the input's alpha (the objects of a Render 3D, a keyed layer) or its brightness. **fill with** a colour, a picture on iChannel1, the original picture (a cut-out), or white on black (a mask for Blend / mask or Displace by map). **grow** fattens or thins the shape, **outline** draws a line round it, and with a transparent **background** its alpha is the shape, so Merge layers can put it over another scene. To fill a 3D figure with a pattern: Render 3D → Silhouette, fill with *Picture on iChannel1*, and wire the pattern into iChannel1.
  - **Chroma key:** removes a green or blue screen. Pick the **key colour**, then raise **tolerance** until the background is gone and **softness** until the edges look natural; **spill** takes the green cast off edges and hair, and **edge shrink** eats into the edge. **Output** gives the picture with alpha (put it over something with Merge layers, Normal + use alpha), the picture over iChannel1, or the matte itself (white = kept) to check the key.

- **3D passes:** depth of field, ambient occlusion, depth / height fog, velocity motion blur, object matte and selective bloom. They need a Render 3D: see [3D pass effects](#3d-pass-effects).

Order matters: CRT *after* bloom gives glowing scanlines, while bloom after CRT blurs them. Reorder with **↑ ↓** in the Outliner.

## 3D pass effects
These effects read a Render 3D's [extra outputs](05-3d.md#extra-outputs-passes) (depth, normals, object IDs, emission, motion). When you add one, it wires itself to the Render 3D at the bottom of the chain, or to the scene's first Render 3D, on **iChannel1** (and **iChannel2**). The picture still arrives on iChannel0, so they can go anywhere in the chain, but put them before effects that move pixels around (distortions, kaleidoscope), or the depth no longer lines up with the picture. Distances are in scene units: the default camera stands about 5 units from the centre.

- **Depth of field (bokeh):** everything at **focus** distance is sharp; it blurs with distance from there, reaching **max blur** (pixels at 1080p) at **range** units in front or behind. **near blur** at 0 keeps the foreground sharp. Bright spots become round bokeh discs, and **highlights** makes them stand out. Animate **focus** for a focus pull. **quality** trades smoothness for speed.
- **Ambient occlusion (SSAO):** soft shadows where surfaces meet, in creases and under objects. **radius** is how far around (in scene units) it looks for things that block light, and **strength** how dark it gets. Set **camera fov** to your camera's field of view (45 by default). **show AO only** shows just the shading, to tune it.
- **Depth / height fog:** fog that starts at **start** and thickens with **density**. **height falloff** above 0 makes it thin out above **base height**, for low mist over a floor. **background** is how foggy the empty background is, and **patchiness** with **drift speed** makes it drift. Unlike the Render 3D's own fog, it also covers the background picture, and it can be added after other effects.
- **Motion blur (velocity):** blurs moving objects along their motion, like a camera shutter. **shutter angle** 180° is the film look; 360° blurs twice as much. **fps** is the frame rate it is measured against, and **max length** caps the streaks. It needs no past frames, so it costs the same at any speed and seeks cleanly. To blur everything that changes, including deforms and shaders, use *Motion blur / echo* under Time instead.
- **Object matte:** picks objects by their **matte ID** (set on each object, under *Matte*); **up to ID** picks a range. **output**: *Cut out* keeps them with alpha (for Merge layers), *Mask* gives white on black (for Blend / mask), *Dim the rest*, or *Tint the picked*. **invert** picks everything else.
- **Selective bloom (emission):** a Bloom whose glow comes only from the Render 3D's **emission** output, so glowing materials, particles and lines bloom while bright lit surfaces and highlights stay clean. Any Bloom can do this: wire a Render 3D's emission into its **emission** input.

## LUTs
The **LUT** effect grades the picture with a colour lookup table, the kind colourists and cameras export.
1. Import the LUT in **Assets**: a `.cube` file (3D or 1D), or a PNG LUT (a 512×512 grid of 8×8 tiles, or a strip such as 256×16 or 1024×32).
2. Add the **LUT** effect. It picks the newest LUT in the project for **iChannel1**. To use another one, choose it for iChannel1 in the Inspector.

**amount** mixes with the original, **exposure** adjusts the picture before the lookup, and **input gamma** suits LUTs made for linear or log footage. If a PNG LUT looks wrong, try **flip green**. **show LUT** shows the lookup image itself, to check it loaded. If iChannel1 isn't a LUT, the effect passes the picture through unchanged.

## Retro machine
Shows the picture the way an old computer would: at its resolution, in its colours, with its limits. Put it at the end of a scene's chain (before CRT, which adds the tube on top), or on a linked node so every scene of a demo shares it.

| Machine | Screen | Colours |
|---|---|---|
| **Amiga OCS** | 320×256 | 32 picked per frame from 4096 |
| **Amiga AGA** | 320×256 | 256 picked per frame |
| **Atari ST / STE** | 320×200 | 16 picked per frame from 512 / 4096 |
| **C64 hires** | 320×200 | the C64's 16, 2 per 8×8 cell |
| **C64 multicolour** | 160×200, wide pixels | 3 per 4×8 cell plus one shared background |
| **C64 (no cells)** | 320×200 | the C64's 16 anywhere (looser than the real thing) |
| **ZX Spectrum** | 256×192 | 15, 2 per 8×8 cell, both bright or both normal: the famous colour clash |
| **Amstrad CPC mode 0 / 1** | 160×200 / 320×200 | 16 / 4 picked per frame from the CPC's 27 |
| **MSX 1** | 256×192 | 15, 2 per 8×1 line of a cell |
| **BBC Micro mode 2** | 160×256 | 8 |
| **PC CGA** | 320×200 | 4: cyan, magenta, white (or green, red, yellow) on black |
| **PC EGA** | 320×200 | 16 |
| **PC VGA mode 13h** | 320×200 | 256 picked per frame from 262144 |
| **Game Boy** | 160×144 | 4 greens |
| **Custom** | **size** below | **colours** at **bits per channel** below |

Machines that pick their colours do it afresh for every frame (median cut), rounded to the machine's colour depth or snapped to its hardware colours. **colours** uses fewer than the machine allows. For C64 multicolour, **background** is the colour all cells share: *Most common colour*, or a fixed one.

| Group | Settings |
|---|---|
| **Dither** | **pattern**: None, or an ordered (Bayer) 2×2, 4×4 or 8×8 pattern that mixes neighbouring colours to fake the missing ones. **amount** |
| **Picture** | **brightness**, **contrast** and **saturation**, applied before the colours are reduced. Old palettes are small: a little more contrast and saturation usually helps |
| **Screen** | **fit**: *Fill the frame* stretches the machine's pixels over the whole frame. *Machine screen shape* keeps its 4:3 screen (10:9 for the Game Boy), cropping the picture to fit, with black bars at the sides. *Machine screen with border* adds the border round the picture, as on a TV, in **border colour**. **amount** mixes with the original |

Everything is worked out from the frame alone, so it scrubs and exports exactly. For the full effect, design for the machine: big shapes and strong colours survive, fine gradients turn into dither.

## Merge layers
**Merge layers** plays up to four images on top of each other. For example: a Kaliset flight with a ring wormhole over it.

1. Add both shaders to the scene (**+ Add node**).
2. Add **Merge layers**. Wire Kaliset into **iChannel0** (the bottom layer) and the wormhole into **iChannel1**.
3. Wire Merge into **Output**.
4. For each layer, set:
   - **mode:** Off, Normal, Add, Screen, Multiply, Overlay, Difference, Lighten, Darken, Subtract.
   - **opacity**
   - **luma key:** dark parts become see-through, which is good for glowing shaders on black.
   - **use alpha:** cut the layer out by its alpha instead of its brightness. A Render 3D's alpha is where its objects are, so with **Normal** its objects cover the layers below, even black ones, and the empty space around them doesn't.
   - **zoom** and **offset**

Keyframe the opacities to crossfade inside one scene, or put a ∿ beat pulse on a layer for flashes.

**3D objects in their own layer.** To give some objects their own effects, put them in a second Render 3D with no background, and merge it over the rest with **Normal** + **use alpha**. Screen, Add and Lighten treat black as "nothing", so a hidden-line text with a black fill would show the layers below through its faces. Effects between the Render 3D and the Merge must pass the alpha on. Neon edges does. Most other effects output alpha 1, which makes the whole layer solid. In your own shader code, `#define KEEP_ALPHA` passes the alpha you write on to the next node.

## Masks
**Blend / mask** combines two images through a third:
- **iChannel0 (A)** shows where the mask is off.
- **iChannel1 (B)** shows where the mask is on.
- **iChannel2** is the mask itself.

Mask sources:
- **alpha of a Render 3D:** the shape of your 3D objects.
- **luminance:** bright areas.
- **B's alpha.**

Controls:
- blend mode: Normal, Add, Multiply, Screen, Overlay, Difference, Subtract, Lighten, Darken, Colour dodge
- opacity, invert, threshold, feather, grow/shrink and edge glow

The mask can also be B's or A's luminance, or off.

**Example: fire inside the letters, caustics outside.**
1. A 3D scene with text: its Render 3D has the letters.
2. Add a *Fire* shader and a *Water caustics* shader.
3. Blend / mask: caustics → iChannel0, fire → iChannel1, Render 3D → iChannel2, mask source *alpha*.

## Outer glow
**Outer glow** puts a halo around 3D objects. Add it right after a Render 3D.
- **Source:** it works from the objects' shape (Render 3D alpha) or from brightness. Dark and textured objects glow too, whereas Bloom only glows bright pixels.
- **Controls:** colour, intensity, radius, falloff, spread, inner glow, and **behind** (glow only around the objects, leaving them clean).
- **Colour:** a flat colour, or the image's own colours.
- **Animation:** swell on the beat, rainbow cycle, electric flicker.

Use Outer glow for neon outlines around a logo. Use the objects' own **glow** param when the surface itself should light up.

## Images on 3D objects
Mesh, 3D Text and Model nodes have an **image** input. Wire any image into it: a shader, a Scene Output, even the Render 3D itself.

| mapping | Result |
|---|---|
| **UV** | The image is wrapped using the object's texture coordinates |
| **Screen** | The object is a window into the image. Feed it the same image as the background and the letters look carved out of it. |
| **Refract** | Glass: bends what's behind |
| **Matcap (fake chrome)** | The *wired image* wrapped around the object like chrome. It doesn't reflect the scene: for that use **mirror** (below). |

Controls: **amount**, **glow** (0 = painted on and lit, 1 = shows the image as is), **bend** (how much Refract and Matcap bend the image), **scale**, **offset** and **scroll**.

Wiring the Render 3D into its own object's image gives an "infinite mirror" feedback.

## Mirrors
To make a floor or a wall reflect the rest of the scene, raise **mirror** in the object's **Material** settings (Mesh, Text, Model, Sweep, Lathe, Terrain, Trail, Morph, Metaballs, Cloth). Nothing needs to be wired in. The rest of the material decides how the reflection looks:
- **roughness** blurs it: 0 is a sharp mirror, a little gives a polished or wet floor, more gives frosted.
- **metalness** with the **colour**: a metal tints its reflection with its colour (a gold floor reflects gold) and reflects as strongly at every angle. Other surfaces reflect more at glancing angles than straight on, so a floor looks mirror-like towards the horizon and dimmer underfoot. At mirror 1 they are a full mirror everywhere.

The mirror is flat: on a Plane it is the plane itself, on other objects the flattest side of the object's box (the top of a flat box). Where it reflects only empty background, the surface keeps its own look, so a background image still shows. Each mirror costs one more render of the scene per frame, and mirrors don't show each other's reflections.

## Displace by map
Bends iChannel0 using iChannel1 as a distortion map. For example, feed a Render 3D of letters into iChannel1 and the scene behind refracts through invisible glass letters.

## Using another scene
**Scene Output** brings the finished picture of any other scene into this one: as a background, a texture on a 3D object, a merge layer or a mask.
