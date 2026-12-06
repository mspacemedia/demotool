# 2. The interface

![layout](images/layout.png)

## Toolbar

From left to right:

| Control | Use |
|---|---|
| **Create \| VJ** | Switches between building a production (Create) and playing scenes live ([VJ mode](10-vj-mode.md)) |
| **Logo** | Back to the [start screen](01-getting-started.md) |
| **File ▾** | Home, New project, Open file… (Ctrl+O), Projects… (your project library), Save (Ctrl+S), Save as… (Ctrl+Shift+S), Download .demo.zip. See [Saving](11-saving-and-exporting.md). |
| **View ▾** | Show, hide and reset panels. The panel layout is remembered between visits. |
| **Help ▾** | Take the tour, Keyboard shortcuts (? or F1), the user manual, the start screen |
| **Project title** | Click to rename. A • means changes not yet written to the project file; "Saved" means the browser library copy is up to date. |
| **↶ ↷** | Undo / redo |
| **⏮ ▶** | Go to start (Home); play / pause (Space) |
| **bar.beat** | Current position in bars and beats |
| **Follow** | Keep the timeline scrolled to the playhead while playing |
| **BPM** | Tempo of the beat grid |
| **Offset** | Time of the first downbeat (bar 1) |
| **÷2 ×2** | Halve or double the tempo |
| **‹ ›** | Nudge the grid 10 ms earlier or later |
| **⤓ here** | Put a downbeat at the playhead |
| **Beats per bar** | Usually 4 |
| **Tap** | Tap along to set the tempo |
| **Detect** | Re-run tempo and downbeat detection on the music |
| **♩** | Metronome click, to check the grid by ear |
| **Load music** | Add an audio file as a clip |
| **⇪ Export** | Render a video, or export an HTML player or Windows .exe |

## Panels

Panels are dockable tabs. Drag a tab to move it, drag it to an edge to split, or drop it on another group to stack it.

**View ▾** in the toolbar lists every panel. Open panels have a tick. Click a closed panel to bring it back (it returns to its usual place), click an open one to bring it to the front, or use its ✕ to close it. **Reset layout** puts every panel back where it started.

The default layout:

| Panel | What it's for |
|---|---|
| **Viewport** | The picture at the playhead. For 3D scenes it's also a Blender-style editor: select, move, rotate, add objects. See [3D scenes](05-3d.md#the-viewport). |
| **Timeline** | Scene clips and audio clips over time, the beat grid, the waveform and hits. See [Animation](08-animation.md#the-timeline). |
| **Curves** | Keyframe curves of the selected param. |
| **Shader** | Code of the selected shader node, or the vertex deform of the selected 3D object. Recompiles as you type. |
| **Graph** | The node graph of the current scene. |
| **Story** | All the project's text (Text, 3D Text and Scroller nodes) as one plain-text document, in timeline order, like a layout program's story editor. Type straight into it; click a text's label to select its node and jump to its scene. Find (Enter / F3 for the next match) and Replace all, which is one undo step. Show all scenes, just the current one, or **Timeline**: only the text that actually plays. Linked copies show once. **Copy** and **Export .txt** take the texts shown, with scene headings and labels (¶ switches them off for just the text). Edit that anywhere and bring it back with **Paste** or **Import…**: with headings each text finds its node by scene and label, without them the texts go in order; you see how many change before anything does, and it is one undo step. |
| **Inspector** | Every control of the selected node, clip or audio clip. |
| **Scenes** | The list of scenes, plus Master audio/video and the production's title, author and length. |
| **Outliner** | A tree view of the current scene: its image chain, effects, 3D objects. Quick buttons to add effects, text, meshes and lights. |
| **Assets** | Imported music, images, fonts and models. |

## Selecting things
- **Click a scene** in Scenes to make it current. The Graph, Outliner and Viewport follow, and the playhead shows that scene if it has a clip.
- **Click a node** in the Graph or Outliner, or an object in the Viewport, to show its controls in the Inspector.
- **Click a clip** on the Timeline to show its timing and transitions.
- **Click Master → Audio or Video** in Scenes to edit the master volume and filters, or the master fade, right there.

## The library
**+ Shader…**, **+ Add node**, **+ Add effect**, **Presets…** and **Deform presets…** all open the same library window. It shows a card with a preview for every item.
- **Tabs** (where there is more than one) switch between scenes and generators, effects, nodes and 3D, and vertex deforms. **Tab** / **Shift+Tab** also switch.
- **Chips** under the tabs filter by group, for example 3D, Audio, Blur & sharpen or Retro.
- **Search** as you type. Words match the name, the description and the group. The other tabs show how many matches they have.
- **Hover** a card, or select it with the arrow keys, and its preview plays. Effects are previewed on the same sample frame, so you can compare them. Deforms bend a turning cube.
- **Click** a card or press **Enter** to use it. **Esc** closes the window.
- Items you used recently appear first, under **Recent**.

## Inspector controls

Every param row has:

| Symbol | Meaning |
|---|---|
| ◇ | Static value. Click to add a keyframe at the playhead. |
| ◈ | Animated, but no key at the playhead. Editing the value adds one (auto-key). |
| ◆ | A key sits at the playhead. Click to remove it. |
| ∿ | Add or edit a music [modulator](08-animation.md#modulators). |
| ↺ | Reset to default (removes keys and modulators too). |

Clicking the name of an animated param opens its curve in the Curves panel. With the keyboard, Tab to the name and press Enter.

- **ⓘ** next to a name shows what the control does: hover it, or Tab to it.
- **Search**: nodes with many controls have a search box at the top. It matches names, section titles and descriptions, and opens the sections it finds.
- **Colours** have a picker and a text field. Type `#ff8800`, `f80` or `1, 0.5, 0`. Values above 1 are brighter than white and glow with Bloom.

Vector params (position, rotation, scale, colours) show one field per axis. Drag the **X / Y / Z** letter left and right to scrub the value. Long node panels are split into collapsible sections.

## Undo
- **Ctrl+Z** undoes and **Ctrl+Shift+Z** (or Ctrl+Y) redoes, in every panel.
- A whole drag is one step, and repeated typing in one field is merged into one step.
- The code editor has its own text undo while it's focused.

## Notifications
Results and errors show briefly in the bottom corner: saved, opened, exported, or what went wrong. Deleting a scene, a node or an asset shows **Undo** there too (Ctrl+Z works as well).

## Graph quick-add
Right-click empty space in the Graph, or press Tab while it has focus, to add a node where the mouse is. Drag a wire from a port and let go over empty space: the library opens with the nodes that fit, and the new node arrives already wired.

## Pointer and keyboard focus
Shortcuts apply to the panel under focus: click in the Graph before pressing Ctrl+C, or hover the Viewport before pressing G/R/S. Space always plays and pauses, except while you're typing in a text field.
