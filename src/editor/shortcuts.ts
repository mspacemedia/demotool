// Every keyboard shortcut, grouped by where it works: shown by the shortcuts overlay (? or F1) and kept in step
// with docs/12-shortcuts.md. The handlers live with their panels; this is the reference list.
export interface ShortcutGroup {
  title: string;
  items: [keys: string, action: string][];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'Everywhere',
    items: [
      ['Space', 'Play / pause'],
      ['Home', 'Go to start'],
      ['[ / ]', 'Previous / next keyframe'],
      ['Ctrl+Z', 'Undo'],
      ['Ctrl+Shift+Z / Ctrl+Y', 'Redo'],
      ['Ctrl+S', 'Save to the project file'],
      ['Ctrl+Shift+S', 'Save as…'],
      ['Ctrl+O', 'Open a project file'],
      ['? / F1', 'This list'],
    ],
  },
  {
    title: 'Graph',
    items: [
      ['Right-click / Tab', 'Add a node at the mouse'],
      ['Drag a wire to empty space', 'Add a node that fits, already wired'],
      ['Ctrl+C / Ctrl+V', 'Copy / paste nodes'],
      ['Shift-drag / Ctrl-click', 'Select several'],
      ['Del / Backspace', 'Delete selected'],
      ['Right-click or double-click a wire', 'Disconnect it'],
    ],
  },
  {
    title: 'Shader',
    items: [
      ['Ctrl+Enter / Ctrl+S', 'Recompile now'],
      ['Right-click a number', 'Turn it into a control'],
    ],
  },
  {
    title: 'Inspector',
    items: [
      ['Ctrl+C', 'Copy parameter values'],
      ['Ctrl+V', 'Paste values as keys'],
      ['Click a control’s name', 'Show its curve'],
      ['Double-click an axis letter', 'Reset that axis'],
    ],
  },
  {
    title: 'Timeline and Curves',
    items: [
      ['Shift while dragging', 'Don’t snap to beats'],
      ['Ctrl+wheel', 'Zoom'],
      ['Wheel / Alt+drag', 'Scroll'],
      ['Delete', 'Delete the selected clips or keys'],
      ['Ctrl+click a clip', 'Add it to the selection, or take it out'],
      ['Ctrl+drag an empty lane', 'Box-select clips'],
      ['Ctrl+A (Timeline)', 'Select all clips'],
      ['Ctrl while trimming', 'Ripple on / off for this drag'],
      ['Drag an audio clip’s top corner', 'Fade in / out'],
      ['Double-click a lane', 'Add a clip'],
      ['Double-click (Curves)', 'Add a key'],
      ['Ctrl+A (Curves)', 'Select all keys'],
      ['Right-click a key', 'Cycle interpolation'],
    ],
  },
  {
    title: 'Viewport (3D)',
    items: [
      ['Middle-drag / Alt+drag', 'Orbit'],
      ['Shift+middle-drag', 'Pan'],
      ['Wheel', 'Zoom'],
      ['Numpad 0', 'Scene camera ⇄ free view'],
      ['Numpad 1 / 3 / 7', 'Front / right / top'],
      ['F / Numpad .', 'Frame selected'],
      ['G / R / S', 'Move / rotate / scale'],
      ['…then X / Y / Z', 'Lock to an axis'],
      ['Alt+G / R / S', 'Clear position / rotation / scale'],
      ['Shift+D', 'Duplicate'],
      ['X / Delete', 'Delete'],
      ['H / Alt+H', 'Hide / unhide all'],
      ['Shift+A', 'Add menu'],
    ],
  },
  {
    title: 'Viewport paths (2D Path, 3D Spline)',
    items: [
      ['P', 'Pen: click = corner, drag = smooth'],
      ['Shift+P', 'Pencil (2D freehand)'],
      ['Click the first point', 'Close the path'],
      ['Enter / Esc / right-click', 'Finish the path'],
      ['Drag a point / handle', 'Move it'],
      ['Alt+drag a handle', 'Break the point'],
      ['Alt+drag / Alt+click a 2D point', 'Smooth handles / sharp corner'],
      ['Double-click the line', 'Add a point'],
      ['Delete / X', 'Remove selected points'],
      ['Shift+click / Ctrl+A', 'Add to selection / all points'],
      ['Ctrl while dragging', 'Snap'],
    ],
  },
  {
    title: 'Library',
    items: [
      ['Type', 'Search'],
      ['Arrow keys', 'Move between cards'],
      ['Enter', 'Use the selected item'],
      ['Tab / Shift+Tab', 'Next / previous tab'],
    ],
  },
  {
    title: 'VJ mode',
    items: [
      ['1–9, 0', 'Queue a scene'],
      ['Shift+1–9, 0', 'Cut to a scene'],
      ['Space / Enter', 'Take'],
      ['Esc', 'Cancel a waiting take'],
      ['B', 'Blackout'],
      ['T', 'Tap tempo'],
      ['R', 'Resync downbeat'],
    ],
  },
];
