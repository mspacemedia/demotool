# 14. 2D motion graphics

Besides shaders and 3D, a scene can be built from **2D vector shapes**: rectangles, ellipses, stars, lines, text outlines and paths. You can copy them with a **Duplicator** and draw them in a **Render 2D** node. This is the procedural motion-design way of working, as in Cavalry or After Effects shape layers. Every setting is a param, so all of it can be keyframed or driven by the music.

Start with **+ 2D** in the Scenes panel. It makes a scene with a Render 2D, a title and a ring of stars. You can also add a **Render 2D** from the library (**+ Add node** → *Image* group) to any scene; the scene's picture then becomes its background.

Two starters on the start screen show it off: **Kinetic type** staggers a word in letter by letter over a breathing dot grid while a path draws itself on, and **Physics & chains** drops balls onto a pinned rope, with a spinning star and plexus lines between neighbours. Each has notes in the Scenes panel saying what to try.

![Kinetic type starter](images/2d-kinetic.png)

![Physics & chains starter](images/2d-physics.png)

## How the nodes fit together

```
Rectangle ─┐
Star ──────┼─► Duplicator ─► Render 2D ─► (effects) ─► Output
           │                     ▲
Text shape ┴──────────► Group 2D ┘
```

- **Shape** nodes output orange **shape** wires.
- **Group 2D** and **Duplicator** take shapes in and put shapes out, so they nest. You can group duplicators and duplicate groups.
- **Render 2D** draws everything wired into its **shapes** input. Later wires draw on top. Its output is an ordinary image, so effects, Merge, masks and image maps on 3D objects all work with it.

When a shape node is selected, adding a **Group 2D** or **Duplicator** wraps it: the new node takes its place in the wiring. When a Group or Duplicator is selected, a new shape goes into it. Otherwise a new shape goes into the scene's Render 2D.

## Space and units

Positions and sizes are **reference pixels of a 1920 × 1080 frame**: the origin is the centre of the picture, x goes right and y goes **up**. A 100 px square is the same part of the picture at any output size, so a design made in a small viewport exports identically at 4K. Angles are in degrees, counter-clockwise.

## Render 2D

| Group | Settings |
|---|---|
| **Look** | **background** colour (used when no image is wired into *background*); **transparent**: no background, only the shapes with see-through around them, for layering with Merge; **antialias**: off, 4× or 8× multisampling |
| **Camera** | **pan** (the point in the middle of the picture), **zoom**, **roll** |

Colours are drawn exactly as picked; there is no tone mapping. A **brightness** above 1 on a shape glows with a Bloom effect. The output alpha is 1 where shapes are, so a Render 2D can drive a [mask](07-effects-and-compositing.md#masks).

## Shapes

| Node | Own settings |
|---|---|
| **Rectangle** | **size**, **corner radius** (clamped to half the short side, so a large radius makes a pill) |
| **Ellipse** | **radius** (x, y), **start / end angle** for a pie slice, **hole** for a ring. With a hole and less than a full turn you get an arc band. |
| **Polygon** | **sides**, **radius** |
| **Star** | **points**, **radius**, **inner radius** (depth of the points) |
| **Line** | **from**, **to** (open: drawn with its stroke) |
| **Path** | a Bezier path you draw: anchor points, each with an **in** and **out** handle (relative to the point), joined by curves. **closed** joins the end back to the start (turn **fill** on to fill it); **detail** sets how finely curves are drawn. Draw and edit it in the Viewport (see [Drawing paths](#drawing-paths)). Every point and handle is a param, so keying them morphs the shape. Wire a [Spline](05-3d.md#splines) into its `spline` input to draw that instead (**pixels per unit** scales its x / y, **samples** sets the smoothness). |
| **Text shape** | text and font (in the Inspector, the same fonts as 3D Text), **font size**, **tracking**, **line height**, **align**. Letters are true outlines: they can be filled with gradients, stroked and dashed, and their holes stay holes. **per letter** makes every letter its own shape around its own centre: wire it into a Group 2D with effectors to animate the letters one by one. |

Every shape has the same **Transform** and **style** groups:

| Group | Settings |
|---|---|
| **Transform** | **position**, **rotation**, **scale** (x, y), **size** (uniform), **pivot** (the point it turns and scales around, in its own space), **visible** |
| **Fill** | **fill** on/off, **colour**, **opacity**, **gradient** (none, linear or radial) with **colour 2**, **opacity 2**, **angle** (linear), **centre** (radial) and **spread**. Gradients stretch across the shape's own size. |
| **Stroke** | **stroke** on/off, **colour**, **opacity**, **width**, **join** (miter, round, bevel), **cap** (butt, round, square), **dash** and **gap** (dash 0 = solid), **dash offset** (animate it for marching ants) |
| **Layer** | **opacity**, **brightness**, **blend** (normal, add, screen, multiply, subtract) with the shapes drawn before it |

Fills use the even-odd rule: a path inside another one is a hole.

## Moving shapes in the Viewport
Click a shape in the Viewport to select it. A click picks what is wired into the Render 2D, so a click on one copy of a Duplicator selects the Duplicator. **Ctrl+click** or double-click picks the shape node inside it (the Rectangle the Duplicator copies, a Path inside a Group). The selection shows a box:

| Do | To |
|---|---|
| Drag the shape (or anything in the box) | Move it (changes its **position**) |
| Drag a corner | Scale it about its position |
| Drag the round knob | Turn it about its position |
| Hold **Ctrl** | Snap: 10 px, 0.1 of the scale, 15° |

Like every edit, a drag sets a key at the playhead when the param is animated. Moving a shape inside a Group or Duplicator moves it in that node's space, so all its copies move together.

## Drawing paths
The Viewport has path tools next to the gizmo buttons: **⬚** edit, **✒** pen (**P**) and **✎** pencil (**Shift+P**). They work on the Render 2D the Viewport shows.

**Pen.** Click to put down a corner point; click and drag to pull out smooth handles (the drag sets the direction the curve leaves the point). Click the first point to close the path, or press **Enter**, **Esc** or right-click to finish it open. With nothing to continue, the first click makes a new **Path** node wired into the scene's Render 2D. To carry on an open path, click one of its end points with the pen. Clicking the line of the selected path with the pen adds a point there.

**Pencil.** Drag to draw freehand. When you let go, the stroke becomes a Path with as few smooth points as keep its shape; ending near where you started closes and fills it.

**Editing.** Select a Path (click its line in the Viewport, or select it in the Graph) and its points show:

| Do | To |
|---|---|
| Drag a point | Move it (Shift+click picks several to move together, **Ctrl+A** picks all) |
| Drag a handle | Bend the curve. The opposite handle turns with it (a smooth point) |
| **Alt**+drag a handle | Break the point: the handles move on their own |
| **Alt**+drag a point | Pull out new smooth handles; **Alt**+click makes it a sharp corner |
| Double-click the line | Add a point there, keeping the curve's shape |
| **Delete** / **X** | Remove the selected points |
| Hold **Ctrl** | Snap to a 10 px grid |

**Convert to path.** A Rectangle, Ellipse, Polygon, Star or Line has a **Convert to path** button in the Inspector. It turns the node into a Path with the same outline, in place: the wires, look, transform and their keys stay, and its points become editable. Sharp corners stay corners and curves get smooth points (a full ellipse becomes four). Its own shape settings (size, radius, points…) go, so convert when the shape is how you want it. An ellipse with a hole is two outlines and can't be converted.

Edits are one undo step each, and like the 3D gizmos they set a key at the playhead when the point is already animated, so you can morph a path by moving the playhead and dragging. The Inspector's **Points** row adds or removes the last point and **⇄** reverses the path's direction (handy before a Trim path or Along path). Inserting or removing a point keeps the other points' keyframes with them.

## Group 2D
Draws the shapes wired into it in order, moved, turned and scaled together (its own **Transform**), and faded by its **opacity**. [Effectors](#effectors) wired into its **effectors** input act on each shape around its own centre: shape 1 is copy 1, and so on. Use this for the letters of a per-letter Text shape.

## Duplicator

The Duplicator makes copies of the shapes wired into its **shapes** input. With several shapes wired in, **shape order** picks one per copy: cycle (1, 2, 3, 1, 2…), random, or in blocks (1, 1, 2, 2…).

| Group | Settings |
|---|---|
| **Distribution** | **Linear** (count, spacing), **Grid** (grid counts, spacing; filled row by row from the top left), **Radial** (radius, arc, start angle), **Along path**, **Random (in a box)** (area), **Inside shape**, **Shape corners**. **center** centres lines and grids on the position; **align** turns copies with the circle or the path. |
| **Path** | Along path, Inside shape and Shape corners use the shape wired into the **path** input, as it sits in the Render 2D (its own transform included). **path start / end** set where the first and last copies sit, and **path offset** slides all of them along it. Animate path offset to make the copies travel. On a closed path the copies wrap round. |
| **Random** | **min distance** keeps random and inside-shape copies apart. When no more fit, you get fewer copies than *count*. |
| **Per copy** | **step rotation** (copy n turns n times it), **step scale**, **fade along** (opacity from the first copy to the last) |
| **Random** | **position**, **rotation** and **scale** jitter per copy, from the **seed** (the same every time) |
| **Animation** | **reveal**: the fraction of copies shown, growing in one after another; **reverse order** reveals from the last copy back to the first. **time offset**: copy n plays the copied shapes' own animation n times this much later (keyframes and modulators of the shapes), so a keyed spin or colour change runs along the copies. |

The Duplicator has its own **Transform** and **opacity** as well, applied to all copies. It makes at most 5000 copies. Copies of the same shape draw together in one batch, so thousands are cheap.

Within a batch, all the fills are drawn before all the strokes. Overlapping copies with outlines show their outlines on top of the neighbouring fills.

## Shape modifiers

Modifiers take shapes in and put changed shapes out: wire a shape (or a Group, or a Duplicator) into the **shapes** input. When a shape is selected, adding a modifier wraps it, like a Group. Every modifier has an **on** switch for comparing with and without it. Copies of one shape are modified once and still draw as one batch.

| Modifier | What it does | Settings |
|---|---|---|
| **Trim path** | keeps part of each outline, as an open line: animate **end** from 0 to 1 to draw a shape on | **start**, **end**, **offset** (slides the visible part round; closed outlines wrap, so animating it makes a running line), **paths**: *each path* trims every outline the same way, *all paths as one* draws them one after another (letters written in order) |
| **Round corners** | rounds every corner with an arc | **radius** (limited by half the neighbouring edges) |
| **Offset path** | grows (or shrinks) filled outlines; holes shrink as the outline grows | **amount** (px; negative shrinks), **join** (miter, round, bevel) |
| **Outline stroke** | the stroke, dashes included, becomes a filled shape in the stroke's colour | (the shape's own stroke settings) |
| **Boolean** | combines everything in **shapes** (A) with everything in **b** (B), where they sit in the Render 2D | **operation**: union, subtract (A minus B), intersect, exclude. The result takes the look of A's first shape and has its own **Transform** and **opacity**. |
| **Resample** | evenly spaced points along the outlines: big spacing gives a low-poly look | **spacing** |
| **Warp** | bends outlines | **mode** (*wave* travelling along **direction**, *noise*, *twist* round the centre, *bulge*), **amount**, **wavelength**, **speed**, **phase**, **radius** (twist / bulge), **detail** (long edges are split into pieces this long so they can bend), **seed** |

Modifiers work on outlines in the shape's own space, so a Warp on a shape inside a Duplicator bends every copy the same way. Put the Duplicator into the Warp instead to bend the whole set of copies. Offset, Outline stroke and Boolean output filled outlines; a Trim path outputs open lines, so give the shape a stroke.

## Chains

| Node | What it does | Settings |
|---|---|---|
| **Follow** | links trail behind a **leader** shape through time: each link sits where the leader was a moment earlier. Animate the leader (keys, modulators, effectors) for snakes, tentacles and comet tails. The links are the shapes wired into **shapes** (several are taken in turn). | **count**, **delay** (seconds between links), **smoothing** (rounder, lazier paths), **align to motion** (turn links along their direction of travel), **turn with leader**, **taper** (size of the last link), **tail opacity**, plus its own Transform and opacity |
| **Connect** | lines through the wired shapes (one point per copy, so wire a Duplicator into it). The shapes stay as they are: Connect draws over them. | **mode**: *line through them* (in copy order; **closed**, **smooth** with **tension**), *plexus* (lines between neighbours closer than **max distance**, at most **max links** each, nearest first), *lines to a point* (a ray from every shape to **target**). **fade by distance** makes longer lines fainter. Stroke settings set the line's look. |

When a shape is selected, adding a **Follow** wraps it and makes it the leader as well: the shape is then both the link and the thing being followed. Rewire **leader** to another shape to have the links follow that instead. Adding a **Connect** while a shape or Duplicator is selected draws lines through it.

Follow reads the leader at past moments, so it is exact when you scrub: no simulation, the same at every frame.

## Physics

A **Physics 2D** node makes the shapes wired into it fall, bounce, stack and collide. Its output is the moved shapes: wire it into the Render 2D (or into a Group, Connect…), so everything after it sees the simulated motion. Select a shape, a Group or a Duplicator and add a Physics 2D to wrap it.

```
Duplicator ─┐
Rope 2D ────┤
Pin 2D ─────┼─► Physics 2D ─► Render 2D
Body 2D ────┘      ▲   ▲
Shelf (rectangle) ─┘   └─ Field (push / attract)
```

- **shapes**: the bodies. Each shape (each copy of a Duplicator, each letter of a per-letter Text) becomes a body, starting where it is at the **start at** time. Before that time the shapes stay where their own animation puts them. From then on the simulation moves them, so animate a shape's entrance before **start at** and let physics take over. Each body keeps the size, rotation and outline it had at that moment. A letter that was still scaled to nothing when physics started stays invisible, so set **start at** after the intro has finished. Colours and opacity keep animating. To let animation keep changing a body's shape while it falls (a Warp, a Trim, a scale), turn on **live outlines**. The colliders are then remade from the shapes' current outline and size 30 times a second, so a word that is still warped when physics starts settles flat once the warp eases off. It is exact when scrubbing and exporting, but slower with long texts or many copies, so it is off by default. Only rotation and position stay with the simulation.
- **colliders**: obstacles that never fall: floors, ramps, bowls, letters to bounce off. Their outlines collide exactly, concave ones included. If they are animated (keys, modulators, effectors), they move and push the bodies along. They are drawn too.
- **fields**: [Fields](05-3d.md) push and attract the bodies (their **push** and **attract** settings; **field unit** sets how many pixels a field unit is).

| Group | Settings |
|---|---|
| **Simulation** | **on**, **start at**, **speed** (slow motion below 1), **gravity** (px/s²; 0, 0 floats), **iterations** (more = stiffer stacks and chains) |
| **Bodies** | **shapes are** dynamic or static, **collider** (auto: circles and upright rectangles exactly, anything else as its convex hull; or force circle / box / hull), **density**, **bounce**, **friction**, **damping** (air drag), **start velocity** and **random velocity**, **start spin** and **random spin**, **no rotation**, **live outlines** (see below) |
| **Walls** | **floor**, **sides**, **ceiling**, **bounds** (the box the walls make, centred on the origin: 1920 × 1080 is the frame), their **bounce** and **friction** (colliders use them too) |
| **Forces** | **field unit**, **beat kick** (velocity every body gets on each beat, **kick every** beat / 2 beats / bar / half beat, **kick random** varies it per body) |

Body colours, gradients and other looks can keep animating while the bodies move. Animating a body's size doesn't change its collider, which is made at the start.

### Rope 2D

A chain of links from **from** to **to**, joined end to end and pinned there (**pin start**, **pin end**). **slack** above 1 makes the rope longer than the gap, so it starts sagging. **joints**: pin joints give stiff links, springs make it stretchy (**stiffness**, **damping**). **draw as**: the links, a smooth line through them (**line width** and the stroke colour), or both. The links are rounded bars (**link width** and the fill), or the shapes wired into the rope (each wired shape is one link, taken in turn). Links of ropes pass through each other unless **links collide** is on; they always hit other bodies.

Wire the rope into a Physics 2D. Put it in a Duplicator first (and the Duplicator into the Physics 2D) to make many ropes, a curtain or a bead garland.

### Pin 2D

Joins shapes to the world or to another shape: wire the shapes into **shapes** and, optionally, another shape into **to**. Then wire the Pin 2D (not the shapes) into the Physics 2D: shapes wired into *to* come out of the pin too.

| Setting | |
|---|---|
| **joint** | *pin*: it swings round the point; *spring*: pulled back towards it; *rope*: free, but never farther than the length |
| **pins** | the first shape only, or every shape (every copy of a Duplicator hangs on its own pin) |
| **anchor** | the point on the shape, in its own space (0, 50 is 50 px above its centre) |
| **pin in place** | fixed in the world where the anchor is when the simulation starts; off: at **target** |
| **to anchor** | the point on the shape wired into *to* |
| **start length**, **length** | spring rest length / rope length (on: the distance at the start) |
| **stiffness**, **damping** | spring strength and settling |

### Body 2D

Gives the shapes wired through it their own physics settings, so different shapes in one Physics 2D world can bounce, slide and weigh differently. Wire a shape into a Body 2D and the Body 2D into the Physics 2D's **shapes**. Use one Body 2D per kind of shape, e.g. a bouncy ball, heavy letters that don't bounce, and an ice block with no friction. Shapes not wired through one use the Physics 2D node's settings.

Its controls are the Physics 2D **Bodies** settings (**shapes are**, **collider**, **density**, **bounce**, **friction**, **damping**, start and random velocity and spin, **no rotation**) plus **beat kick ×**, which scales the Physics 2D beat kick for these shapes (0 = not kicked). Rope links and pinned shapes always stay dynamic.

Wired into **colliders**, a Body 2D sets that surface's **bounce** and **friction** in place of the walls' settings, so one ramp can be slippery and another one sticky. When two things touch, their bounces and their frictions are averaged, so a bouncy ball bounces less on a dead floor than on a bouncy one.

### Exactness

The simulation runs in fixed steps of scene time from **start at**, and the shapes' and the node's keys and modulators are read at each step's own time. Snapshots let it seek back without starting over. Scrubbing, playback and video export therefore give the same frames. Edits to anything that moves the bodies (not colours) start the simulation over. The 2D physics engine (Rapier, about 3.4 MB) loads the first time a Physics 2D node is used, and HTML exports include it only when the project has one.

## Effectors

Effectors are like Cavalry's behaviours. Each copy gets its own **value** from an effector: a noise, a wave, a random number, a staggered ramp, the music… That value then drives the effector's amounts. Wire effectors into a Duplicator's or a Group 2D's **effectors** input. Several effectors apply in **wire order**, each one on top of the result of the ones before it.

When a Duplicator or Group 2D is selected, a new effector wires itself into it. With nothing selected, it goes into the scene's only Duplicator.

### What every effector has

| Group | Settings |
|---|---|
| **Effect** | **strength** (key it to fade the effect in and out); **mode**: *Add* moves / turns / scales copies from where they are by *amount × value*, *Set* makes them take the values instead (blended by the strength); **move** (x, y), **turn**, **scale** (x, y: 1 = twice the size at value 1, -1 = shrink to nothing), **opacity** (-1 = invisible at value 1), **tint** colour and **tint amount**, **time shift** (Duplicator only: the copied shapes' own animation, this many seconds later at value 1) |
| **Falloff** | **first → last**: the weight of the first copy and of the last, blended between. (1, 1) gives all copies the same weight; (0, 1) makes the effect grow along the copies. A [Field](05-3d.md) wired into the **falloff** input limits the effect to the field's shape (sphere, box, linear ramp, noise, radial wave). Its own strength, softness and invert apply too. **field unit** sets how many pixels one field unit is (default 100: a field of size 1.5 covers 150 px). |

Fields here keep working as in 3D: animate their position to sweep an effect across the copies.

### The effectors

| Effector | Value per copy | Own settings |
|---|---|---|
| **Stagger** | 1 before the copy's turn, falling to 0 as it arrives, so the amounts say where copies **come in from**. Default: up from below, growing and fading in. | **start** (scene time), **duration** of each copy, **spread** (from the first copy starting to the last), **order** (first to last, last to first, from the middle copy out, from the ends in, random, out from a point, in towards a point; the point orders go by distance on screen from **origin**, up to **reach**), **ease** (linear, ease out/in/in-out, back overshoot, elastic, bounce), **outro** to leave again the same way from **outro at** |
| **Noise** | smooth noise, -1 to 1, different for x, y, turn… | **size** (copies closer than this move alike), **speed**, **by** position on screen or copy number, **seed** |
| **Oscillator** | a wave, -1 to 1 | **wave** (sine, triangle, saw, square), **frequency** (Hz), **per copy** (how far behind each copy is, in waves: a wave runs along the copies), **phase**, **circular** (y a quarter wave behind x: copies go round in circles) |
| **Random** | a random number per copy, -1 to 1 (or 0 to 1 with **positive only**) | **seed**, **changes** per second (blended smoothly; 0 = fixed) |
| **Steps** | up to four **values**, taken in turn | **steps** used, **every** (copies per step), **shift** (animate it to make the pattern walk) |
| **Look at** | turns every copy towards **target** | **offset** (-90 points a shape's top at the target) |
| **Spring** | the values of the effector wired into its **effector** input, followed by a damped spring: lag, overshoot, wobble | **stiffness**, **damping** (below 1 overshoots). Adding a Spring while an effector is selected wraps it. |
| **Spectrum** | the music's level in a frequency band, 0 to 1: the first copy the lowest, the last the highest (log scale) | **from**, **to** (Hz), **gain**. A Linear Duplicator of bars with *scale y* makes an equaliser. |
| **Beat** | a kick of 1 on every beat, decaying | **every** (beat, 2 beats, bar, half beat), **decay**, **ripple** (delay from the first copy to the last, in beats: the kick runs along the copies) |
| **Signal** | any [signal node](08-animation.md#signal-nodes) wired into its **signal** input (LFO, envelope, sequencer, MIDI…) | **delay per copy**: each copy follows the signal this much later, an echo along the copies |

Effectors are pure functions of time, like everything else here. Scrubbing, playback and export therefore show exactly the same motion, including Spring wobbles and time offsets.
