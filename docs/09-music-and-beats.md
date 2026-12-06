# 9. Music, beats and hits

## Adding music
- **Load music** in the toolbar, or **+ Import** in Assets and then **+ timeline**.
- Formats: whatever your browser decodes (mp3, wav, ogg, flac, m4a/aac), plus tracker modules (see below).
- The first track goes at 0:00 and sets the beat grid. Later tracks go at the playhead on the first free audio track.

### Tracker modules
**.mod**, **.xm**, **.s3m**, **.it** and the other formats [libopenmpt](https://lib.openmpt.org/libopenmpt/) plays (.mptm, .669, .med, .okt, .mtm, .ult, .umx and more) load like any other music. Amiga-style names such as `mod.spacedebris` work too.
- The module is rendered once, when it loads, and then it's an ordinary audio clip: waveform, hits, `uFFT`, modulators, scrubbing and the video export all work as usual, and everything hears exactly the same audio.
- The song plays once, without its loop. To loop it, put a second clip after the first.
- **No tempo detection needed:** the first module sets the beat grid from its own speed and tempo, starting on a downbeat. libopenmpt counts beats as the module's rows per beat (4 for .mod and most .xm). A song at speed 3 shows twice the BPM; press **÷2** if you prefer the slower count.
- **HTML / .exe export:** the tracker player (about 2 MB) goes into the file only when the music includes a module. The module itself is usually only a few hundred KB, so a module plus the player can be smaller than an mp3 of the same song.
- **VJ mode:** **File** plays modules too, looped.

### Tracker sync
A module stores its notes, so sync doesn't have to guess from the sound: it knows exactly when the snare was struck, on which channel and with which instrument.
- **∿ modulators:** choose **Tracker notes** as the source, then a **channel** and/or an **instrument**. The lists show only what actually plays, with note counts and the module's instrument names (for example `02 snare (48)`). **Tracker pattern start** pulses on each new pattern, which is handy for scene-wide changes.
- **Per scene and per param:** every modulator has its own filter, so one scene can flash on the snare while another bounces on the bass channel, and in one scene the camera can shake on the kick while the text glows on the lead.
- **Hits:** set **from** to **tracker notes** in the Hits strip to take the project's hits from the module, filtered the same way. Everything that uses hits follows: `uHit` in shaders, the **Hits** modulator, particle **burst on hit** and physics pushes.
- **Timing:** events are in song time and follow the clip: move, trim or repeat the module's clip and the sync moves with it. Notes are exact to within about 3 ms.
- Notes count as they're written in the pattern. A note delayed by an effect (such as EDx) syncs to the start of its row.

### Audio clips
Audio clips behave like scene clips: drag to move, drag the edges to trim. Select one to set, in the Inspector:
- start, in-point, length and track
- **gain** in dB
- **fade in / out:** in the Inspector, or drag the small amber handle at a clip's top-left / top-right corner on the timeline inwards (snaps to beats; Shift = free; the length shows while you drag)
- **⤨ Crossfade from …:** when a clip overlaps another, this sets matching equal-power fades over the overlap, for a DJ-style mix.

All clips are mixed into one soundtrack. Playback, beat detection, `uFFT`, modulators and exports all use that same mix.

### Master audio
**Scenes → Master → Audio** has **volume**, **low-pass**, **high-pass** and **resonance**. Keyframe them for filter sweeps, drops and fade-outs.

### Stems
Mark an audio clip **analysis only** (in the Inspector) to mute it: it is not heard or exported, but signal nodes can listen to it. All analysis-only clips on one timeline track form one **stem**. Separate your track into drums, bass, vocals… with any stem-splitting tool, put each stem on its own track under the full mix, and set Frequency band, Envelope or Sample & hold nodes to **listen to** a stem. A vocal stem can then light the picture only when the singer sings, and a drum stem gives clean triggers even in a busy mix. Analysis-only clips are drawn in amber on the Timeline. They do go into the HTML export (the player needs them to calculate the same signals).

## The beat grid
When music loads, its **tempo** and **first downbeat** are detected. The grid drives:
- the bar/beat ruler and snapping,
- `uBeat` in shaders,
- Beat pulse and Bar pulse modulators and Beat-explode's grid trigger,
- the metronome.

### Checking and fixing the beat grid
1. Turn on **♩** (metronome) and play. The click should land on the kick.
2. If it doesn't:

| Problem | Fix |
|---|---|
| Clicks twice per kick (double time) | **÷2** |
| Clicks every other kick (half time) | **×2** |
| Steady but slightly early or late | **‹ ›** nudges 10 ms; or play to a downbeat, pause, and press **⤓ here** |
| Tempo is wrong | **Tap** along, or type the BPM |
| Drifts over time | The track's tempo isn't constant; split it into sections, or rely on [hits](#hits) |
| Something else looks wrong | **Detect** runs the analysis again |

**Offset** is the time of the first downbeat, and **beats per bar** is usually 4.

## Hits
The grid ticks on every beat whether or not the music hits there, through breakdowns and fills. **Hits** are the moments the music *actually* hits. Use them when visuals should pulse on real kicks only.

### Tuning hits
The strip above the Timeline has:
- **show:** draws hits on the waveform strip.
- **from** (when the music includes a tracker module): **the sound** (detected, as below) or **tracker notes** (exact; pick a channel and/or instrument instead of listen and threshold). See [tracker sync](#tracker-sync).
- **listen:** which part of the sound to watch:
  - **kick** (35–120 Hz): best for four-to-the-floor
  - **bass** (35–300 Hz)
  - **full range:** snares and claps too
- **threshold** (0–1): how strong a hit must be, relative to the recent loudest one. It's independent of volume.
- **count:** the number of hits and hits per minute.

The waveform strip shows:
- **amber bars:** hit strength over time,
- a **red dashed line:** the threshold,
- **a tick** on each hit that counts.

**How to tune:**
1. Set listen to **kick**.
2. Raise the threshold until hats, bass notes and fills no longer get ticks.
3. Lower it if real kicks are missed.
4. On a steady four-to-the-floor track, hits per minute should be close to the BPM.

### Using hits
- **Modulator:** ∿ → **Hits**, with **sharpness** for the decay.
- **In GLSL:** `uHit` is 1 at a hit and decays to 0, in shaders and vertex deforms.
- **Beat explode** deform: trigger → *Hits*.

The hit settings are saved with the project, so the video export and HTML player pulse on exactly the same moments. VJ mode starts from the same settings.
