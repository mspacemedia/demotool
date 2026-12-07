# 8. Animation

Every value with a control (sliders, colours, positions, shader `[expose]` uniforms, effect settings, master volume) can be animated in two ways, and you can combine them:
1. **Keyframes:** values you set at points in time.
2. **Modulators (∿):** values driven by the music.

## Keyframes
In the Inspector, each param has a key button:

| Button | Meaning | Click it to… |
|---|---|---|
| ◇ | Static | add a key at the playhead |
| ◈ | Animated, no key here | add a key at the playhead |
| ◆ | Key at the playhead | remove that key |

**Auto-key:** once a param is animated, changing its value (in the Inspector or the Viewport) sets a key at the playhead.

**A typical move:**
1. Put the playhead where the move starts and click ◇ on *position*.
2. Move the playhead to where it ends.
3. Drag the object or change the numbers. A second key is set.

Use **Previous keyframe** and **Next keyframe** in the transport bar, or press `[` and `]`, to pause on the selected node’s keys. A selection without node keys uses the scene’s keys. In Curves, the buttons and shortcuts follow the displayed curves.

**Keys belong to the scene.** They're stored relative to the scene's start, so moving a clip moves its animation with it. A scene used by two clips animates the same way in both. Master Audio/Video keys are in song time.

### Copy values between nodes

Select the source node and position the playhead where you want to sample its values. Click **Copy values** in the Inspector, or press Ctrl/Cmd+C with the node's parameters focused. Select the destination node, move the playhead if needed, then click **Paste keys…** or press Ctrl/Cmd+V. Choose the matching parameters to key and confirm. The paste uses the playhead time shown in the dialog and takes one undo step.

Right-click the node heading for the same commands. Right-click a parameter label to copy just that value or open the paste checklist with that parameter selected. The snapshot uses the values shown in the Inspector, including their keyframed values at the source playhead. Music and signal modulation continue to run on the destination.

## Curves
The **Curves** panel shows the selected param's keyframes. Click an animated param's name to open it. Enable **All components** to see its animated axes or color channels together.

| Action | How |
|---|---|
| Add a key to the chosen curve | Double-click empty space |
| Select several keys | Drag a box from empty space. Hold Shift to add to the selection, or Ctrl/Cmd-click to toggle individual keys. |
| Select every key on the displayed curves | Click **Select all**, or press Ctrl/Cmd+A with the plot focused |
| Move the selected keys together | Drag a selected key. Hold Shift to skip time snapping. |
| Change easing | Pick **Step**, **Linear**, **Smooth**, or **Ramp** from **Ease**. Each change affects the segment from a selected key to its next key. |
| Cycle one key's easing | Right-click the key |
| Delete selected keys | Press Del with the plot focused |

The Curves panel scrolls and zooms in sync with the timeline.

## Modulators

Click **∿** next to a param to drive it from the music.

| Source | Behaviour |
|---|---|
| **Bass / Low-mid / High-mid / Treble** | Follows that frequency band's level |
| **Beat pulse** | Jumps to 1 on each grid beat and decays |
| **Bar pulse** | Same, once per bar |
| **Hits** | Jumps to 1 on each detected kick above the [hit threshold](09-music-and-beats.md#hits) |
| **LFO** | Smooth wave, with a period in beats |
| **Saw** | Ramp, with a period in beats |
| **Tracker notes** | Jumps to 1 on each note of a tracker module, optionally only one **channel** and/or **instrument**. See [tracker sync](09-music-and-beats.md#tracker-sync). |
| **Tracker pattern start** | Jumps to 1 each time the module starts a new pattern |
| **Signal node** | Follows a [signal node](#signal-nodes) of the same scene: pick the node (and the lane, for the step sequencer) |

The result is **base value + amount × source**:
- The base is the static value or the keyframed curve, so keyframes and modulation combine.
- A **negative amount** dips instead of pushing.
- **Sharpness** (on pulses and hits) sets how punchy the decay is.

Modulation is calculated from the song position, so it's identical in playback and export.

**Recipes:**
- **Pump on kicks:** scale → ∿ Hits, amount 0.2, sharpness 4.
- **Strobe:** Master Video fade → ∿ Beat pulse, amount 1, high sharpness.
- **Breathing camera:** camera FOV → ∿ LFO, period 8 beats.
- **Filter sweep:** Master Audio low-pass → keyframes over 16 bars.

## Signal nodes
Signal nodes make control values instead of pictures. Add them from the Graph's **Add node → Signals**, then click **∿** on any param of the same scene, choose **Signal node**, and pick the node. One signal can drive as many params as you like. The Inspector shows each signal's current value.

| Node | What it gives |
|---|---|
| **Frequency band** | The level of any range of the music (**low** to **high** Hz). **floor** ignores quiet parts, **gain** and **power** shape it, **release** lets it fall slowly after a peak. |
| **Envelope** | Attack, hold and decay, started by a **trigger**: every beat, every bar, every N beats (with an **offset**, e.g. 0.5 for off-beats), each hit, or a frequency band rising above a **threshold**. Times in seconds or beats. |
| **Sample & hold** | A new random value between **min** and **max** at each trigger (same triggers as Envelope). **levels** rounds to a few values; **glide** slides between them; **seed** picks another sequence. |
| **Step sequencer** | 16 steps × 4 lanes on the beat grid. Click a step to switch it on, Shift+click for half level, scroll to set the level, right-click to clear. **steps per beat**, **swing**, and a **shape**: gate, decaying pulse, or hold. Each lane is its own output (pick the lane in the modulator). |
| **Euclidean rhythm** | **pulses** spread as evenly as possible over **steps**, turned by **rotation**: 3 in 8 is the tresillo, 5 in 8 the cinquillo. |
| **LFO** | Sine, triangle, square, saw up / down, random steps or smooth random, with a **period** in beats and a **phase**. |
| **Combine (math)** | Two signals wired into **a** and **b** (or constants), added, subtracted, multiplied, the larger or smaller, mixed or their difference; then **scale**, **offset** and an optional clamp to 0..1. |
| **MIDI input** | A knob, fader, key or the pitch bend of a MIDI controller. Click **Connect MIDI** (Chrome or Edge), then **Learn** and move the control. |
| **OSC input** | A number from TouchOSC, Max, Ableton, a phone… See [OSC](#osc). **input min / max** map the incoming range to 0..1. |

Everything except live MIDI and OSC is calculated from the song position, like the other modulators, so it is the same when playing, seeking and exporting. Signal node settings can themselves be keyframed or modulated (even by another signal node).

Frequency band, Envelope and Sample & hold can **listen to** the soundtrack or a stem: see [Stems](09-music-and-beats.md#stems).

### Recording live input
MIDI and OSC are live: the editor and VJ mode follow the controller, but the HTML player and video export can't. To keep a performance:
1. Tick **● record** on the MIDI or OSC node.
2. Play. While the transport runs, every move is written into the keys of the node's **value** (replacing the keys in the time you play over).
3. Stop, and untick **record**. The player and export play the recorded keys; untick **live** to hear them in the editor too, or edit them like any other keys.

A take is one undo step.

### OSC
Browsers can't receive OSC (it travels over UDP), so a small bridge passes it on:
1. In a terminal in the project folder: `npm run osc-bridge`. It listens for OSC on UDP port **9000** (`npm run osc-bridge -- 7000` for another port) and talks to the editor on this computer only.
2. Point your OSC app at this computer's IP address, port 9000.
3. On the OSC input node, click **Learn** and move a control, or type the **address** (e.g. `/1/fader1`). **argument** picks which number of the message to use.

## The timeline
- **Tracks:** scene clips on top, audio clips below them.
- **Waveform strip:** shows the music, plus [hits](09-music-and-beats.md#hits) when enabled.
- **Ruler:** bars and beats, counted from 1. Controls measured in seconds (**s**) count from the start of their scene's clip, so at 120 BPM in 4/4 a value of 6 s falls on bar 4. Hover over or drag one of those controls in the Inspector and the Timeline draws a line where that time falls in each clip of the scene, labelled with its bar and beat. The line is dashed orange when the time is outside the clip (a **start at** past the clip's end never happens). Lengths that run from another time, such as a Stagger's **duration** after its **start**, show as a shaded span. Controls that are a moment in the scene (Physics **start at**, a Stagger's **start** and **outro at**, a text's **delay**) have sliders that span the scene's clip: the far left is where the clip starts and the far right where it ends, so dragging sweeps the line across the clip. The number box still takes any time.

### Clips

| Action | How |
|---|---|
| Add | **+ clip** on a scene card, or double-click an empty lane (adds the current scene) |
| Move | drag (vertically to change track) |
| Select several | Ctrl+click clips, Ctrl+drag a box over empty lanes, or Ctrl+A for all. Dragging any selected clip moves them all, keeping their spacing and tracks. The Inspector shows the one you clicked last. |
| Trim | drag the edges. Trimming the left edge changes the **in-point**, so the content stays where it was. |
| Ripple trim | switch on **Ripple** under the timeline (or hold Ctrl while trimming): the clips after it move with it on all tracks, so the gaps stay. That includes clips overlapping its end (a crossfade on another track); clips that sit inside it (an overlay title) or began before it stay put. Trimming the left edge then keeps the clip's start and pulls (or pushes) everything after it. Audio clips never move, so check the sync with the music afterwards. |
| Free placement | hold Shift (otherwise moves snap to beats) |
| Delete | select, then Delete (all selected clips) |
| Zoom / scroll | Ctrl+wheel / wheel or Alt+drag |

### Blend modes

Select a scene clip and choose **Blend Mode** in the Inspector. **Normal** shows the higher clip. **Alpha Over** uses the clip's transparency. **Add**, **Screen**, and **Multiply** combine its colours with the tracks below it.

For standalone titles, enable **Transparent Background** on a **2D Text** node with no image input and wire its image to **Output**. Put the base clip on a lower track, place the title clips above, and choose **Alpha Over** on each title clip. Use **Crossfade** for their entry and exit. The title clip's start, length and in-point control when its scene animation plays.

### Transitions
Select a clip to set its **Transition in** and **Transition out** in the Inspector, with a length:
- **cut**
- **crossfade:** with the clip below, or with black if there is none
- **fade to / from black**
- **wipe**
- **flash**
- **zoom**

Scenes are prepared before they first play: the editor draws each one once ahead of time (one scene a frame, starting with the next clip, half a second after your last edit), so a transition into a scene you haven't played yet doesn't catch. On a timeline with blend modes, every clip gets its own copy of its scene, prepared the same way.

### The end of the production
The production ends at the **end of the last clip**: the dashed green **END** line. Exports stop there, with a short audio fade, even if the music runs longer.
