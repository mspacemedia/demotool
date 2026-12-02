// Real-time tempo + beat phase from an onset-strength signal (spectral flux of the low end).
// Fed once per frame; keeps ~8 s of history at 100 Hz, estimates the period by autocorrelation
// (with a gentle preference for dance tempos) and the phase with a comb over the recent onsets.

const RATE = 100; // envelope slots per second
const HISTORY = 8; // seconds

export interface TempoEstimate {
  bpm: number;
  /** clock time of the most recent beat */
  beatTime: number;
  /** 0..1, how clearly periodic the signal is */
  confidence: number;
}

export class BeatTracker {
  private env = new Float32Array(RATE * HISTORY);
  private lastSlot = -1;
  minBpm = 80;
  maxBpm = 175;

  /** Add the onset strength measured at clock time t (seconds). */
  feed(t: number, strength: number): void {
    const slot = Math.floor(t * RATE);
    if (this.lastSlot < 0) this.lastSlot = slot - 1;
    const n = this.env.length;
    // clear skipped slots (frame gaps), then keep the strongest value per slot
    for (let s = this.lastSlot + 1; s <= slot && s - this.lastSlot <= n; s++) this.env[((s % n) + n) % n] = 0;
    const i = ((slot % n) + n) % n;
    if (slot > this.lastSlot) this.env[i] = strength;
    else this.env[i] = Math.max(this.env[i], strength);
    this.lastSlot = Math.max(this.lastSlot, slot);
  }

  reset(): void {
    this.env.fill(0);
    this.lastSlot = -1;
  }

  /** Current estimate, or null when there isn't enough rhythmic signal. */
  estimate(): TempoEstimate | null {
    if (this.lastSlot < 0) return null;
    const n = this.env.length;
    // unroll the ring buffer oldest -> newest, remove the mean (half-wave rectified)
    const x = new Float32Array(n);
    let mean = 0;
    for (let k = 0; k < n; k++) {
      const v = this.env[(((this.lastSlot - n + 1 + k) % n) + n) % n];
      x[k] = v;
      mean += v;
    }
    mean /= n;
    let energy = 0;
    for (let k = 0; k < n; k++) {
      x[k] = Math.max(0, x[k] - mean);
      energy += x[k] * x[k];
    }
    if (energy < 1e-9) return null;

    const minLag = Math.floor((60 / this.maxBpm) * RATE);
    const maxLag = Math.ceil((60 / this.minBpm) * RATE);
    const ac = (lag: number) => {
      let s = 0;
      for (let k = lag; k < n; k++) s += x[k] * x[k - lag];
      return s / (n - lag);
    };
    const scores: number[] = [];
    let best = -1;
    let bestLag = minLag;
    let sum = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      const bpm = (60 * RATE) / lag;
      // a beat lag also correlates at twice the lag; a soft prior centred on 125 BPM picks between octaves
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 125) / 0.7, 2));
      const sc = (ac(lag) + 0.5 * ac(lag * 2)) * (0.6 + 0.4 * prior);
      scores.push(sc);
      sum += sc;
      if (sc > best) (best = sc), (bestLag = lag);
    }
    const avg = sum / scores.length;
    const confidence = best > 0 ? Math.max(0, Math.min(1, (best - avg) / best)) : 0;
    // parabolic refinement around the best lag
    const i = bestLag - minLag;
    let lag = bestLag;
    if (i > 0 && i < scores.length - 1) {
      const a = scores[i - 1], b = scores[i], c = scores[i + 1];
      const d = a - 2 * b + c;
      if (d < 0) lag = bestLag + (0.5 * (a - c)) / d;
    }
    // fine search: fractional period and phase whose comb (all beats in the window) collects the most
    // onset energy; slightly blurred so frame-rate jitter of the onsets doesn't matter
    const blur = new Float32Array(n);
    for (let k = 0; k < n; k++) blur[k] = x[k] + 0.6 * ((x[k - 1] ?? 0) + (x[k + 1] ?? 0)) + 0.25 * ((x[k - 2] ?? 0) + (x[k + 2] ?? 0));
    const at = (pos: number) => {
      const i0 = Math.floor(pos);
      const fr = pos - i0;
      return (blur[i0] ?? 0) * (1 - fr) + (blur[i0 + 1] ?? 0) * fr;
    };
    const comb = (period: number, off: number) => {
      let s = 0;
      for (let pos = n - 1 - off; pos >= 0; pos -= period) s += at(pos);
      return s;
    };
    let period = lag;
    let bestOff = 0;
    let bestComb = -1;
    for (let p = lag - 1.5; p <= lag + 1.5; p += 0.05) {
      for (let off = 0; off < p; off += 0.5) {
        const s = comb(p, off);
        if (s > bestComb) (bestComb = s), (bestOff = off), (period = p);
      }
    }
    const beatTime = (this.lastSlot - bestOff) / RATE;
    return { bpm: (60 * RATE) / period, beatTime, confidence };
  }
}
