# 3. Scenes and the node graph

## Scenes
A **production** is a list of scenes placed as clips on a timeline. A **scene** is one look: a tunnel, a title, a fractal flight. One scene can be used by several clips.

Manage scenes in the **Scenes** tab:

![The Scenes tab](images/scenes.png)

| Control | Use |
|---|---|
| **+ Shader…** | New scene from a shader preset (a fullscreen effect) |
| **+ 3D** | New 3D scene: a shader backdrop, camera, lights and 3D text |
| **+ 2D** | New 2D scene: a Render 2D with a title and a ring of stars (see [2D motion graphics](14-2d-motion.md)) |
| click a card | Make it the current scene (Graph, Outliner and Viewport follow) |
| edit the name in the current card | Rename |
| **+ clip** | Place a clip of this scene on the timeline at the playhead |
| **↑ ↓** | Reorder scenes (also the order of keys 1–9 in VJ mode) |
| **⧉** | Duplicate the scene (an independent copy) |
| **✕** | Delete the scene and its clips (undoable) |

Each card shows how many clips and nodes the scene has.

**Master** has two nodes that act on the whole production rather than one scene:
- **Audio:** volume, low-pass, high-pass and resonance on the final mix.
- **Video:** a fade to a colour over the final picture.

Click one to open its controls in place. Both are keyframed in song time.

**Production** holds the title, author and length used by the exports.

## The node graph
Every scene is a graph of nodes. Open the **Graph** tab (next to Shader) to see it. The picture is whatever is wired into the **Output** node.

![The Graph panel](images/graph.png)

### Preview the camera or a node

Click **Preview** in the Graph toolbar to open the inset. **Camera output** shows the final picture at the playhead, even while the Viewport is in Free view. **Selected node** follows the Graph selection and shows that node’s image before downstream effects. It also works on unwired image-producing nodes. For a Render 3D node, choose a pass from the output menu. The Viewport keeps its current mode and the graph wiring stays in place.

### Ports and wires
Ports are coloured by type, and a wire only connects matching colours:

| Type | Carries | Example |
|---|---|---|
| **image** | a picture (a texture) | Shader → Output |
| **object** | a 3D object | 3D Text → Render 3D |
| **camera** | a camera | Camera → Render 3D |
| **field** (cyan) | a field's shape and effects | Field → Array, Particles, Cloth or Render 3D |
| **spline** (pink) | a path through points | Spline → Sweep, Lathe, Camera, Follow path or a 2D Path |
| **value** (yellow) | a control value | LFO → Combine |
| **shape** (orange) | 2D vector shapes | Rectangle → Duplicator → Render 2D, or into Extrude 2D |
| **effector** (gold) | per-copy animation | Stagger → Duplicator |

- **Connect:** drag from an output port (right) to an input port (left).
- **Disconnect:** right-click a wire, double-click it, or hover it and click **×**.
- **Move a wire:** drag its end onto another port, or off into empty space to unplug it.
- **Feedback:** a loop is allowed. The node reads the *previous* frame of whatever feeds it, which gives trails and echoes.

### Nodes

**Image nodes**

| Node | What it does |
|---|---|
| **Shader** | A GLSL fragment shader; any of the presets, or your own code. Inputs `iChannel0–3` take other images. Effects are shader nodes too. |
| **Image** | A picture from Assets (PNG, JPG, WebP, GIF, AVIF, or HDR / EXR). `.cube` colour LUTs import as images too, for the LUT effect. See [Image node](#image-node). |
| **Render 3D** | Renders the 3D objects wired into it through a camera, with lights, fog and tone mapping. Its alpha marks where objects are, which is useful as a mask. Its extra outputs (depth, normal, id, emission, motion) feed the [3D pass effects](07-effects-and-compositing.md#3d-pass-effects). |
| **Render 2D** | Draws the 2D shapes wired into it, with a 2D camera and a background. See [2D motion graphics](14-2d-motion.md). |
| **Scene Output** | The finished picture of *another* scene, e.g. as a background or texture |
| **Bloom** | Glow around bright areas |
| **Merge layers** | Stacks up to four images with blend modes. See [compositing](07-effects-and-compositing.md#merge-layers). |
| **Text** | Still text over its input: titles, credits, pixel fonts, typewriter. See [Text](07-effects-and-compositing.md#effect-chains) |
| **Scroller** | Classic sine text scroller over its input |

**2D nodes** (orange): Rectangle, Ellipse, Polygon, Star, Line, Path (drawn with the pen), Text shape, Group 2D, Duplicator, the modifiers Trim path, Round corners, Offset path, Outline stroke, Boolean, Resample and Warp, the chains Follow and Connect, the physics nodes Physics 2D, Rope 2D, Pin 2D and Body 2D, and the effectors Stagger, Noise, Oscillator, Random, Steps, Look at, Spring, Spectrum, Beat and Signal. See [2D motion graphics](14-2d-motion.md).

**3D nodes:** Camera, Light, Mesh, 3D Text, Model, Array, Particles, Field, Spline, Sweep, Lathe, Terrain, Trail, Morph, Metaballs, Fracture, Cloth, Follow path, Extrude 2D (2D shapes made solid). See [3D scenes](05-3d.md).

**Signal nodes** (yellow): control values, not pictures: frequency band, envelope, sample & hold, step sequencer, Euclidean rhythm, LFO, combine, MIDI and OSC input. They drive params through the ∿ modulator (source *Signal node*), and the yellow **value** ports wire signals into Combine. See [signal nodes](08-animation.md#signal-nodes).

**Add a node** with **+ Add node** in the Graph bar. It opens the [library](02-interface.md#the-library) with three tabs: nodes and 3D (shader, Render 3D, images, camera, mesh, text, light, array, particles, models, signals, other scenes), scene presets and effects.

### Image node
Shows an image asset. Import the file in **Assets**, then add it with **+ Add node → Image → <name>**, or with **+ Background image…** in the Outliner of a 3D scene. Pick or change the file in the Inspector. Wire its output anywhere an image goes: the Output, a Render 3D background, a 3D object's image input, a shader's `iChannel`, Merge layers or a mask.

Every setting can be keyframed and modulated:

| Group | Settings |
|---|---|
| **Placement** | **fit**: Cover (fill the screen and crop), Contain (whole image with bars), Stretch, or Original pixels (the image's own size, as seen at 1080p). **zoom**, **offset** (in screen heights), **angle** |
| **Motion** | **scroll** (offset per second) and **spin** (degrees per second). For smooth speed changes, keyframe offset or angle instead. |
| **Sampling** | **tile**: None (the background colour fills the rest), Repeat or Mirror. **pixelated**: sharp square pixels for pixel art. |
| **Look** | **tint**, **brightness** (the exposure for HDR files; above 1 glows with Bloom), **contrast**, **saturation**, **opacity**, **background** colour |

Outside the image, the alpha is 0, so a Contain or zoomed-out image layers cleanly in Merge layers or over a 3D scene.

### Graph controls

| Action | How |
|---|---|
| Select several | Shift-drag a box, or Ctrl-click |
| Delete | Del or Backspace |
| Pan / zoom | drag the background / wheel |
| Tidy | **Tidy** re-arranges the graph left to right |
| Inspect | click a node, and its controls appear in the Inspector |

A node with a GLSL error shows a red mark. The error is listed in the Shader panel, and the last working version keeps running.

## The Outliner
The Outliner is a simpler, list-shaped view of the same graph:
- **Image chain:** the source and the effects applied on top of it, in order. Use **↑ ↓** to reorder effects and ✕ to remove one.
- **+ Add effect:** appends an effect to the top of the chain.
- **+ Text / + Mesh / + Light:** adds 3D objects. If the scene is a plain shader scene, a Render 3D is created first and the shader becomes its background.

Use whichever view you like; both edit the same scene.

## Copy and paste nodes between scenes
To keep a look consistent across scenes, for example the same CRT or colour grade or logo on every scene:

1. In the Graph, select one or more nodes and press **Copy** (Ctrl+C).
2. Press **Paste…** (Ctrl+V). A dialog opens.
3. Tick the scenes to paste into (**All**, **All others** or **None** to start).
4. Choose a mode:
   - **🔗 Linked:** every copy, and the original, share one set of settings. Change any of them and all the others follow, in one undo step. This covers params, code, ∿ modulators and text. **Keyframes stay per scene**, so each scene can still animate the node differently.
   - **⧉ Copy:** independent nodes that only start with the same settings.
5. Press **Paste**.

Where pasted nodes go:
- Effects are inserted on top of each scene's chain, just before Output.
- 3D objects are wired into the scene's Render 3D, which is created if needed.
- Anything else is added unwired.

Linked nodes show **🔗** in the graph. The Inspector shows **🔗 N scenes**; hover it to see which scenes. **Unlink** makes one copy independent again and keeps its current settings.

The clipboard lasts until you reload the page.
