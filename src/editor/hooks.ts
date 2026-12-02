import { useEffect, useState } from 'react';
import { onTime, transport } from './runtime';

/** Current playhead time, re-rendering at most `hz` times per second. */
export function useTime(hz = 15): number {
  return useTransport(hz).t;
}

/** Playhead time + play state, re-rendering at most `hz` times per second. */
export function useTransport(hz = 15): { t: number; playing: boolean } {
  const [state, setState] = useState(() => ({ t: transport.time(), playing: transport.isPlaying }));
  useEffect(() => {
    let last = 0;
    return onTime((now) => {
      const wall = performance.now();
      if (wall - last < 1000 / hz) return;
      last = wall;
      const playing = transport.isPlaying;
      setState((prev) => (prev.t === now && prev.playing === playing ? prev : { t: now, playing }));
    });
  }, [hz]);
  return state;
}

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m.toString().padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
}
