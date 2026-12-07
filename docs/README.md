# demotool user manual

demotool is a browser-based tool for making demoscene-style productions: real-time visuals cut to music. You can:
- build scenes from shaders, 3D objects, 2D vector shapes and effects,
- animate everything against a soundtrack,
- export the result as a video, a single HTML file or a Windows .exe,
- or play your scenes **live** alongside a DJ in VJ mode.

It runs entirely in your browser on Three.js / WebGL2. Nothing is uploaded anywhere: your music, models and projects stay on your machine.

## Contents

| # | Chapter | What's in it |
|---|---|---|
| 1 | [Getting started](01-getting-started.md) | Install, first run, a five-minute first production |
| 2 | [The interface](02-interface.md) | Toolbar, panels, layout, selection, undo |
| 3 | [Scenes and the node graph](03-scenes-and-graph.md) | Scenes, the Graph, nodes, wires, the Outliner, copy/paste between scenes |
| 4 | [Shaders](04-shaders.md) | Live GLSL coding, `[expose]` controls, built-in uniforms, presets, Shadertoy code |
| 5 | [3D scenes](05-3d.md) | Render 3D, meshes, 3D text, models, lights, camera, the Blender-style viewport |
| 6 | [Vertex deforms](06-vertex-deforms.md) | Deform shaders, presets, subdivision |
| 7 | [Effects and compositing](07-effects-and-compositing.md) | Effect chains, merge layers, masks, outer glow, image maps on 3D |
| 8 | [Animation](08-animation.md) | Keyframes, curves, ∿ modulators, the timeline, transitions |
| 9 | [Music, beats and hits](09-music-and-beats.md) | Audio clips, beat detection, the beat grid, hits, master audio |
| 10 | [VJ mode](10-vj-mode.md) | Playing scenes live: preview/program, take, live audio, beat tracking, output window |
| 11 | [Saving and exporting](11-saving-and-exporting.md) | Autosave, project files, video, HTML player, Windows .exe |
| 12 | [Keyboard shortcuts](12-shortcuts.md) | Every shortcut in one place |
| 13 | [Troubleshooting and FAQ](13-troubleshooting.md) | Common problems and fixes |
| 14 | [2D motion graphics](14-2d-motion.md) | Render 2D, vector shapes, text outlines, Group 2D, the Duplicator, effectors, shape modifiers, Follow and Connect chains, 2D physics with ropes and pins |

## Ideas that run through everything

- **Everything is animatable.** Every slider, colour and number can be keyframed or driven by the music. See [Animation](08-animation.md).
- **A scene is a node graph.** Shaders, 3D renders and effects are nodes wired into an Output. See [Scenes and the node graph](03-scenes-and-graph.md).
- **Time drives everything.** A frame depends only on the song position. Playback, the video export and the HTML player therefore show exactly the same picture at the same moment.
- **Bring your own media.** The tool ships no music or models. Load your own; they're stored in your browser with the project.
