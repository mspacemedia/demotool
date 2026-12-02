# 10. VJ mode

VJ mode turns your scenes into live channels for playing visuals to a DJ or band. There's no timeline: a scene plays until you switch to another one, for as long as the night lasts.

Switch with **Create | VJ** in the toolbar. Create mode's layout is untouched and comes back when you switch back.

![VJ mode: preview, TAKE, program, scene deck, live sliders, beat scope](images/vj.png)

## The screen

| Area | What it is |
|---|---|
| **Preview** (left monitor) | The scene you've queued; it's not on air yet |
| **Program** (right monitor) | What the audience sees |
| **TAKE** and transitions | Put Preview on air |
| **Scene deck** | One card per scene |
| **Live sliders** (right) | Tweak the selected scene's controls live |
| **Audio bar / beat scope** | Input, levels, tempo, beat tuning |

## Setting up for a gig
1. **Connect the audio.** Pick an input in the audio bar:
   - the default input or a chosen device: line-in, an audio interface fed from the mixer's booth/record out, or a mic,
   - a loopback device (VB-Cable, BlackHole) to take audio from software on the same computer,
   - an **audio file**, to rehearse at home,
   - the **project's music**.

   The audio is only analysed, never played back. Echo cancelling, noise suppression and auto-gain are off.
2. **Open the output.** Press **▣ Open output**.
   - A window opens with its own renderer at full resolution.
   - In Chrome, allow *window placement* and it opens on the second screen (the projector). Otherwise drag it there.
   - Double-click it or press **F** for fullscreen.
3. **Lock the tempo** (see below).
4. **Prepare your scenes** in Create mode beforehand. Order them in the Scenes tab, since keys 1–9 and 0 follow that order.

## Playing

| Action | How |
|---|---|
| Queue a scene into Preview | click its card, or press 1–9 / 0 |
| Put it on air | **TAKE** or Space |
| Take straight from the deck | double-click a card |
| Cut immediately | Shift+click a card, or Shift+number |
| Cancel a waiting take | Esc |
| Fade to black and back | **B** |
| Blend by hand | the **crossfader**. Let go past halfway and Preview stays on air. |

**Transitions:** cut, crossfade, fade through black, wipe, flash or zoom, lasting a set number of beats.

**Quantize:** TAKE can wait for the **next bar** or **next beat**, so changes land on the music. The button counts down while it waits ("TAKE in 1.2s"); click it again or press Esc to cancel.

**Scene time:** when a scene goes on air, its time starts from zero.
- Keyframed animation loops over whole bars.
- Shader time wraps every ~30 minutes on a bar line, so shaders stay smooth all night.

## Live sliders
The panel on the right lists the nodes that make the selected scene's picture. Pick one and move its sliders, on air or in preview.
- **Tweaks are a live layer.** They change what's shown but never the saved scene, so Create mode is unaffected.
- Tweaked sliders and scene cards show an amber **●**.
- **Revert** drops the tweaks.
- **Save to scene** writes them into the project (one undo step).
- Keyframes, modulators, code and text can only be edited in Create mode.

Tweaks last until you leave VJ mode or reload the page. Use Save to scene to keep them.

## Tempo and beat sync
Everything beat-driven (`uBeat`, pulses, quantized takes) follows the live tempo.
- **Auto:** tracks the tempo from the input's kicks. The dot shows confidence: green is locked.
- **Tap** (T): tap along. This switches Auto off.
- **MIDI clock:** follow the clock of a DAW, drum machine or DJ mixer (24 ticks a beat, over any MIDI input the browser can see). Tempo and beat lock to it exactly; when the sender presses Start (or sends a song position), its first beat is also the first beat of the bar. The dot turns green while the clock is coming in. Ticking on, it wins over Auto; when it stops, the tempo stays where it was. Ableton Live, Bitwig, Traktor, Elektron boxes and most drum machines can send it. Needs Chrome or Edge.
- **Resync** (R): press on a downbeat to re-align bar 1.
- **÷2 / ×2:** fix double or half time. Auto keeps following at the new tempo.
- **Range:** limits the tempos Auto may choose, e.g. house/techno 110–140, DnB 155–185. This stops it jumping to half or double time.
- **‹ ›:** nudge the beat phase by 10 ms.
- **Offset (ms):** delays the visuals to match the sound system's or the projector's latency.

### Beat scope
The beat scope shows the last 4 seconds:
- **amber bars:** detected hits,
- **dashed line:** the threshold,
- **vertical lines:** the beat clock, with downbeats brighter.

**In sync:** the lines sit on the amber hits.
- A line between every pair of hits means double time: press ÷2.
- Lines a bit before or after the hits: nudge ‹ ›, or press Resync on a downbeat.

**listen** and **threshold** work as in [Create mode](09-music-and-beats.md#tuning-hits). They control which hits drive `uHit` and the Hits modulator live.

## Tips
- **Performance:** the Preview and Program monitors are small to save GPU time, and the output window does the full-resolution render. Close other heavy tabs.
- **Variety:** build a few variations of each look with **⧉ duplicate** and different settings, so you can switch between them in one key.
- **Shared looks:** use [linked nodes](03-scenes-and-graph.md#copy-and-paste-nodes-between-scenes) for a CRT or colour grade shared by all scenes. Tweak it once in Create and every scene follows.
- **Rehearse:** play the set's music from a file input before the gig.
