import { detectBeats } from '../../engine/beat';

self.onmessage = (e: MessageEvent<{ samples: Float32Array; sampleRate: number; beatsPerBar: number }>) => {
  const { samples, sampleRate, beatsPerBar } = e.data;
  self.postMessage(detectBeats(samples, sampleRate, beatsPerBar));
};
