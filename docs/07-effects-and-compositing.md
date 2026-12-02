# 7. Effects and compositing

## Effect chains
Effects are shader nodes that take an image on `iChannel0` and output a changed one. Add them with **+ Add effect** in the Outliner, which puts them on top of the chain, or with **+ Add node** in the Graph.

Available effects:
- **Look:** bloom, colour grade, vignette, film grain, duotone, outer glow.
- **Retro:** CRT, VHS tape, retro dither (Bayer, 1-bit or palettes), halftone, ASCII text mode, pixelate.
- **Glitch and motion:** glitch, RGB split, zoom blur, wave displace, feedback trails.
- **Geometry:** kaleidoscope, mirror.
- **Blur and sharpen:**
  - **Blur** has four modes: Gaussian, directional (motion, with an angle), tilt-shift (a sharp horizontal band, set by **focus position** and **focus size**) and lens (a sharp point, set by **focus centre**). **Radius** is in pixels at 1080p and can be keyframed up to 200 at almost no extra cost. **Bass blur** widens it on the bass.
  - **Sharpen / clarity** has two modes: *Sharpen* for fine detail, and *Clarity* for local contrast over a wider radius. **Threshold** leaves grain and noise alone, **limit** stops halos at strong edges, and **luma only** avoids colour fringes.
- **Edges:** neon edges.
- **Rhythm:** beat strobe / invert.
- **Text:** sine scroller. Its **mirror** adds a water-style reflection. **mirror offset** sets how far below the text the water line is (in text heights; raise it when a big wave dips the letters into their reflection, and raise **y** with it if the reflection goes off-screen), and **mirror fade** sets how far down the reflection reaches. **fade in** and **fade out** fade the letters where they enter and where they leave: the screen edges on a line, the ends of the arc on a circle (as a fraction of the path; they swap with a negative speed).
  - **Path → Circle** runs the text round a ring instead of across the screen. **centre** and **radius** place the ring (the middle of the letters sits on it), **arc** shows only part of it (180 = a half circle), and **arc position** says where that part is (90 = top, -90 = bottom; animate it to swing the arc round). **facing**: *Outward* letters stand on the ring and read clockwise; *Inward* letters hang inside it and read along the bottom. **squash** flattens the ring into an ellipse, like a ring seen at an angle.
  - Speed, loop, gap, size, wave (now along the ring, in and out), outline, shadow, rainbow and opacity all work on the ring. On a full ring the gap stretches a little so that a whole number of repeats fits round it with no seam; a text longer than the ring has a start and an end, which **fade in** / **fade out** soften. The mirror only applies to the line.
- **Compositing:** merge layers, blend / mask, displace by map.

Order matters: CRT *after* bloom gives glowing scanlines, while bloom after CRT blurs them. Reorder with **↑ ↓** in the Outliner.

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
| **Reflect** | Chrome / matcap look |

Controls: **amount**, **glow** (0 = painted on and lit, 1 = shows the image as is), **refraction**, **scale**, **offset** and **scroll**.

Wiring the Render 3D into its own object's image gives an "infinite mirror" feedback.

## Displace by map
Bends iChannel0 using iChannel1 as a distortion map. For example, feed a Render 3D of letters into iChannel1 and the scene behind refracts through invisible glass letters.

## Using another scene
**Scene Output** brings the finished picture of any other scene into this one: as a background, a texture on a 3D object, a merge layer or a mask.
