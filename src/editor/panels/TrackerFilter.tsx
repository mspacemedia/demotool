import { useEffect, useReducer } from 'react';
import { hitData, trackerState } from '../runtime';

/** Re-render when the music (and so the tracker events) changes. */
export function useTrackerSync() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    hitData.listeners.add(force);
    return () => void hitData.listeners.delete(force);
  }, []);
  return trackerState.sync;
}

/**
 * Channel + instrument pickers for tracker sync. Only channels and instruments that actually play are listed,
 * with how many notes each plays, so the snare is easy to find.
 */
export function TrackerFilter({ channel, instrument, onChange }: { channel: number; instrument: number; onChange: (patch: { channel?: number; instrument?: number }) => void }) {
  const sync = useTrackerSync();
  if (!sync) return <span className="muted small">load a tracker module (.mod, .xm, .s3m, .it) as music</span>;
  const name = (i: number) => sync.instruments[i - 1] || '';
  return (
    <>
      <label title="Only notes on this channel (track) of the module">
        channel
        <select value={channel} onChange={(e) => onChange({ channel: Number(e.target.value) })}>
          <option value={0}>any</option>
          {sync.channelsUsed.map(([c, n]) => (
            <option key={c} value={c}>
              {c} ({n} notes)
            </option>
          ))}
          {channel > 0 && !sync.channelsUsed.some(([c]) => c === channel) && <option value={channel}>{channel} (silent)</option>}
        </select>
      </label>
      <label title="Only notes played with this instrument (or sample), on any channel unless one is picked">
        instrument
        <select value={instrument} onChange={(e) => onChange({ instrument: Number(e.target.value) })}>
          <option value={0}>any</option>
          {sync.instrumentsUsed.map(([i, n]) => (
            <option key={i} value={i}>
              {String(i).padStart(2, '0')} {name(i)} ({n})
            </option>
          ))}
          {instrument > 0 && !sync.instrumentsUsed.some(([i]) => i === instrument) && <option value={instrument}>{String(instrument).padStart(2, '0')} {name(instrument)} (unused)</option>}
        </select>
      </label>
    </>
  );
}
