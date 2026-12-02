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

**Keys belong to the scene.** They're stored relative to the scene's start, so moving a clip moves its animation with it. A scene used by two clips animates the same way in both. Master Audio/Video keys are in song time.

## Curves
The **Curves** panel shows the selected param's keyframes. Click an animated param's name to open it.

| Action | How |
|---|---|
| Add a key | double-click |
| Move keys | drag |
| Change interpolation | right-click a key: step → linear → smooth → ramp |
| Delete | select and press Del |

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

## The timeline
- **Tracks:** scene clips on top, audio clips below them.
- **Waveform strip:** shows the music, plus [hits](09-music-and-beats.md#hits) when enabled.
- **Ruler:** bars and beats.

### Clips

| Action | How |
|---|---|
| Add | **+ clip** on a scene card, or double-click an empty lane (adds the current scene) |
| Move | drag (vertically to change track) |
| Trim | drag the edges. Trimming the left edge changes the **in-point**, so the content stays where it was. |
| Free placement | hold Shift (otherwise moves snap to beats) |
| Delete | select, then Delete |
| Zoom / scroll | Ctrl+wheel / wheel or Alt+drag |

Where clips overlap, the higher track is shown.

### Transitions
Select a clip to set its **Transition in** and **Transition out** in the Inspector, with a length:
- **cut**
- **crossfade:** with the clip below, or with black if there is none
- **fade to / from black**
- **wipe**
- **flash**
- **zoom**

### The end of the production
The production ends at the **end of the last clip**: the dashed green **END** line. Exports stop there, with a short audio fade, even if the music runs longer.
