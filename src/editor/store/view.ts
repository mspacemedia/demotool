import { create } from 'zustand';

/** Shared horizontal view for the timeline and curve editor, so time lines up between them. */
export interface ViewState {
  start: number; // seconds at the left edge
  pxPerSec: number;
  follow: boolean; // auto-scroll with the playhead while playing
  metronome: boolean;
  /** draw detected hits in the timeline waveform strip */
  showHits: boolean;
  /** trimming a clip moves every clip after it (all tracks); Ctrl while dragging does the opposite */
  ripple: boolean;
  /** a seconds control being hovered or dragged in the Inspector: the Timeline marks where that time falls */
  timeMark: TimeMark | null;
  setTimeMark(m: TimeMark | null): void;
  setView(v: Partial<Pick<ViewState, 'start' | 'pxPerSec'>>): void;
  set(v: Partial<Pick<ViewState, 'follow' | 'metronome' | 'showHits' | 'ripple'>>): void;
}

/** A time in a scene's own seconds (from the start of its clips); `from` makes it a span starting there. */
export interface TimeMark {
  scope: string;
  label: string;
  at: number;
  from?: number;
}

export const useView = create<ViewState>()((set) => ({
  timeMark: null,
  setTimeMark: (timeMark) => set({ timeMark }),
  start: 0,
  pxPerSec: 40,
  follow: true,
  metronome: false,
  showHits: true,
  ripple: false,
  setView: (v) =>
    set((s) => ({
      start: Math.max(0, v.start ?? s.start),
      pxPerSec: Math.min(2000, Math.max(2, v.pxPerSec ?? s.pxPerSec)),
    })),
  set: (v) => set(v),
}));

/** Zoom keeping time `anchorT` under the same pixel. */
export function zoomAt(anchorT: number, factor: number): void {
  const v = useView.getState();
  const px = (anchorT - v.start) * v.pxPerSec;
  const pxPerSec = Math.min(2000, Math.max(2, v.pxPerSec * factor));
  v.setView({ pxPerSec, start: anchorT - px / pxPerSec });
}
