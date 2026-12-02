# 6. Vertex deforms

Meshes, 3D text and models can run a small GLSL function on every vertex. Use it to bend, ripple, explode or melt the shape in time with the music.

Select the object; its deform code opens in the **Shader** panel:

```glsl
[expose, range(0, 2), default(0.3)] uniform float pulse;

vec3 deform(vec3 p, vec3 n) {
  // p = vertex position, n = its normal; return the new position
  return p + n * uFFT.x * pulse;   // swell with the bass
}
```

- **Controls:** `[expose]` works exactly as in [shaders](04-shaders.md#making-controls-expose), so every value is animatable and modulatable.
- **Uniforms:** `uTime`, `uBeat`, `uFFT` and `uHit` are available.
- **Lighting:** normals are recomputed from the deformed shape, so ripples catch the light. Add `#define KEEP_NORMALS` to keep the original normals.

## Each letter or the whole thing
Each letter of a 3D Text is its own mesh, and so is each piece of a Model. On those, **Vertex deform → deform space** in the Inspector chooses what `p` is relative to:
- **Each letter / part** (the default): every letter or model piece is deformed on its own, around its own centre. A sine wave makes every letter ripple the same way.
- **Whole object**: one deform across the whole text or model, in the node's own space. A sine wave travels through the word from letter to letter, and a twist or bend acts on the whole logo.

Whole-object space ignores the node's own position, rotation and size, so the deform moves with the object. On a Mesh both settings are the same. In an [Array](05-3d.md#array), *Whole object* runs one deform across all the copies.

## Presets
**Deform presets…** in the Shader panel:

| Preset | Effect |
|---|---|
| Twist + noise | Twists around the vertical axis with noise |
| Sine wave / flag | Waves like a flag |
| Ripple | Rings spreading from the centre |
| **Beat explode** | Pushes the surface out on a trigger (below) |
| Spherize | Morphs toward a sphere |
| Bend | Bends along an axis |
| Squash and stretch | Cartoon bounce on the beat |
| Melt | Drips downward |
| Glitch slices | Offsets horizontal slices |
| Audio spikes | Spikes driven by the spectrum |
| Audio terrain | A landscape from the music (use a Plane) |
| Jelly wobble | Springy wobble |
| Voxelize | Snaps to blocks |
| Tornado spiral | Spirals upward |

Applying a preset replaces the deform code. Ctrl+Z undoes it.

### Beat explode
| Control | Meaning |
|---|---|
| **trigger** | What fires the burst. *Every beat (grid)*: each beat of the grid. *Hits (detected kicks)*: only real kicks above your [hit threshold](09-music-and-beats.md#hits). *Bass level*: follows the bass. *Off*: only **hold**. |
| **amount** | How far the surface pushes out |
| **decay** | How fast it snaps back |
| **jitter** | Random variation per piece |
| **bass** | Adds the bass level on top |
| **hold** | A constant push; keyframe it for a slow build |

If things fire more often than the music seems to, switch **trigger** to *Hits* and tune the threshold on the Timeline.

On 3D text, the **scatter** param in the Text node's Animation section is a different effect: it moves whole letters, not the surface. Keyframe it, or modulate it with ∿.

## More vertices: detail and subdivision
A deform can only move vertices that exist. A cube has 8 corners, so a ripple won't show on it.
- **Mesh:** raise **detail** (0–6). Each step doubles the segments.
- **Text and Model:** **Subdivision → detail** (0 = the original mesh). Each step halves the longest edge. No cracks open, and textures, colours, skinning and morph targets are kept.
- **smooth:** rounds the new vertices onto a curved surface, like a subdivision surface on low-poly models.

Both rebuild the geometry, so set them once rather than animating them. Very high levels on big models are capped to keep the frame rate.
