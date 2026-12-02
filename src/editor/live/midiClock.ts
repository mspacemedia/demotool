// MIDI clock (24 ticks a beat) from a DAW, drum machine or DJ mixer: the tempo and the beat phase to lock the VJ
// beat clock to. A straight line fitted through the recent tick times smooths out the timing jitter of MIDI.

const TICKS_PER_BEAT = 24;
/** ticks the fit looks back over (two beats) */
const WINDOW = 48;

export class MidiClock {
  /** the clock is ticking (and not stopped) */
  running = false;
  /** the sender pressed Start (or sent a song position): tick 0 is a downbeat, so bars line up too */
  positioned = false;
  /** ticks since tick 0 (the one after Start) */
  private count = 0;
  private times: number[] = [];
  private idx: number[] = [];
  private nextCount = 0;
  lastTickAt = -Infinity;

  /** A clock tick at time t (seconds). */
  tick(t: number): void {
    this.count = this.nextCount++;
    this.times.push(t);
    this.idx.push(this.count);
    if (this.times.length > WINDOW) (this.times.shift(), this.idx.shift());
    // a long gap (a jump, or the clock coming back): start the fit afresh
    if (this.times.length >= 2 && t - this.times[this.times.length - 2] > 0.5) {
      this.times = [t];
      this.idx = [this.count];
    }
    this.lastTickAt = t;
    this.running = true;
  }

  /** Start: the next tick is the first beat of a bar. */
  start(): void {
    this.nextCount = 0;
    this.times = [];
    this.idx = [];
    this.positioned = true;
    this.running = true;
  }

  /** Continue from where it stopped (or from the last song position). */
  resume(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  /** Song position pointer: in sixteenth notes (6 ticks each). */
  songPosition(sixteenths: number): void {
    this.nextCount = sixteenths * 6;
    this.times = [];
    this.idx = [];
    this.positioned = true;
  }

  /** Receiving a clock right now (ticks in the last half second). */
  live(now: number): boolean {
    return this.running && now - this.lastTickAt < 0.5;
  }

  /**
   * The tempo, and the time of beat 0 (tick 0), from the recent ticks; null until there are enough of them.
   */
  lock(): { bpm: number; anchor: number } | null {
    const n = this.times.length;
    if (n < 12) return null;
    // least-squares t = a + b·i
    let si = 0, st = 0;
    for (let k = 0; k < n; k++) (si += this.idx[k]), (st += this.times[k]);
    const mi = si / n, mt = st / n;
    let num = 0, den = 0;
    for (let k = 0; k < n; k++) {
      const di = this.idx[k] - mi;
      num += di * (this.times[k] - mt);
      den += di * di;
    }
    if (den <= 0) return null;
    const b = num / den;
    if (!(b > 0)) return null;
    const bpm = 60 / (TICKS_PER_BEAT * b);
    if (bpm < 20 || bpm > 400) return null;
    return { bpm, anchor: mt - b * mi };
  }
}

/** The beat clock's anchor that follows the MIDI clock: its beat 0 when positioned, else the beat nearest `current`. */
export function clockAnchor(lock: { bpm: number; anchor: number }, positioned: boolean, current: number): number {
  if (positioned) return lock.anchor;
  const beat = 60 / lock.bpm;
  return lock.anchor - Math.round((lock.anchor - current) / beat) * beat;
}
