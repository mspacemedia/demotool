// The guided tour: one step per part of the editor. `target` is a CSS selector; `panel` is opened first.
export interface TourStep {
  title: string;
  body: string;
  target?: string;
  panel?: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to demotool',
    body: 'A quick round of the editor: where things are and how they fit together. Use the arrow keys or the buttons; Esc ends the tour at any time.',
  },
  {
    title: 'Your projects',
    target: '[data-tour="file"]',
    body: 'Everything you make is kept in this browser automatically (the name and "Saved" next to this menu). File ▸ Save (Ctrl+S) also writes a .demo.zip to your disk, and File ▸ Projects lists all of them.',
  },
  {
    title: 'Scenes',
    target: '.scenes-panel',
    panel: 'scenes',
    body: 'A production is made of scenes, like shots in a film: a shader, a 3D world, or both with effects on top. Add, rename and reorder them here. Project settings and notes are at the bottom.',
  },
  {
    title: 'Timeline',
    target: '.timeline-wrap',
    panel: 'timeline',
    body: 'Clips put scenes in time. Drag clips to move or trim them, double-click an empty lane to add one, and give a clip a transition into the next. Music goes on the audio tracks below.',
  },
  {
    title: 'Viewport',
    target: '.viewport',
    panel: 'viewport',
    body: 'The production as it plays. For 3D scenes, switch to the free view to look around; Shift+A adds objects, and G / R / S move, rotate and scale the selected one.',
  },
  {
    title: 'Graph',
    target: '.node-graph',
    panel: 'graph',
    body: 'Each scene is a graph of nodes: generators and 3D objects on the left, effects in the middle, the Output on the right. Drag wires between ports; "+ Add node" opens the library of presets, effects and objects.',
  },
  {
    title: 'Outliner',
    target: '.outliner',
    panel: 'outliner',
    body: 'The same scene as a list: the effect chain from source to output, and the 3D objects. "+ Add effect" is the quickest way to put a look on a scene.',
  },
  {
    title: 'Inspector',
    target: '.inspector:not(.scenes-panel)',
    panel: 'inspector',
    body: 'The controls of the selected node. ◇ sets a keyframe at the playhead, ∿ drives a control from the music (bass, beat, LFO…), ↺ resets it. Every control can be animated.',
  },
  {
    title: 'Shader',
    target: '.shader-editor',
    panel: 'shader',
    body: 'Live GLSL, Shadertoy style: edits show at once. Write [expose] above a uniform to give it a control in the Inspector, or right-click a number to turn it into one. Paste Shadertoy code and it is converted.',
  },
  {
    title: 'Curves',
    target: '.curve-editor',
    panel: 'curves',
    body: 'The keyframes of a control as curves: drag keys, change their easing, select several. Click a control’s name in the Inspector to show its curve here.',
  },
  {
    title: 'Play and the beat grid',
    target: '.toolbar .transport',
    body: 'Space plays and pauses. The beat grid (BPM, offset, Tap, Detect) next to it keeps keys, snapping and beat-driven effects in time with the music.',
  },
  {
    title: 'Music',
    target: '[data-tour="music"]',
    body: 'Load a track (or a tracker module): the tempo is detected automatically, and the music drives modulators, uFFT and the beat in shaders.',
  },
  {
    title: 'Export',
    target: '[data-tour="export"]',
    body: 'Render a video (MP4 / WebM), a single HTML file that plays anywhere, or a Windows .exe for a demo party.',
  },
  {
    title: 'That’s it',
    body: 'The start screen (click the ▚ demotool logo) has starter projects to learn from, and Help has the shortcuts and the full manual. Have fun!',
  },
];
