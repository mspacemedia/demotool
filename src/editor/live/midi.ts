// Web MIDI input for MIDI signal nodes: the latest value of every CC, held note and pitch bend, per channel
// (and "any channel"). Values only exist once a control has moved, so a node keeps its keyed value until then.

import { MidiClock } from './midiClock';

export type MidiKind = 0 | 1 | 2 | 3; // CC, note velocity, note gate, pitch bend (see MIDI_KINDS in signals.ts)

export interface MidiTouch {
  kind: MidiKind;
  channel: number;
  number: number;
}

type Status = 'off' | 'pending' | 'on' | 'unsupported' | 'denied';

class MidiInput {
  status: Status = 'off';
  /** MIDI clock from any input (tempo and beat phase for the VJ beat clock) */
  readonly clock = new MidiClock();
  devices: string[] = [];
  private cc = new Map<string, number>();
  private notes = new Map<string, number>();
  private bend = new Map<number, number>();
  private learner: ((t: MidiTouch) => void) | null = null;
  private listeners = new Set<() => void>();

  /** Ask the browser for MIDI access (once; safe to call again). */
  async enable(): Promise<void> {
    if (this.status === 'on' || this.status === 'pending') return;
    const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccess> };
    if (!nav.requestMIDIAccess) return this.set('unsupported');
    this.set('pending');
    try {
      const access = await nav.requestMIDIAccess();
      const hook = () => {
        this.devices = [];
        access.inputs.forEach((input) => {
          this.devices.push(input.name ?? 'MIDI input');
          input.onmidimessage = (e) => this.message(e.data, (performance.timeOrigin + e.timeStamp) / 1000);
        });
        this.notify();
      };
      access.onstatechange = hook;
      hook();
      this.set('on');
    } catch {
      this.set('denied');
    }
  }

  private set(s: Status) {
    this.status = s;
    this.notify();
  }

  private notify() {
    for (const l of this.listeners) l();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The next control touched is passed to fn (MIDI learn). */
  learn(fn: ((t: MidiTouch) => void) | null): void {
    this.learner = fn;
    if (fn) void this.enable();
  }

  get learning(): boolean {
    return !!this.learner;
  }

  private touch(t: MidiTouch) {
    if (!this.learner) return;
    const fn = this.learner;
    this.learner = null;
    fn(t);
    this.notify();
  }

  /** One MIDI message; at = when it arrived (seconds, on the VJ beat clock's time line). */
  message(data: Uint8Array | null | undefined, at = (performance.timeOrigin + performance.now()) / 1000): void {
    if (!data || !data.length) return;
    // system real-time / common: clock, start, continue, stop, song position
    const st = data[0];
    if (st === 0xf8) return this.clock.tick(at);
    if (st === 0xfa) return this.clock.start();
    if (st === 0xfb) return this.clock.resume();
    if (st === 0xfc) return this.clock.stop();
    if (st === 0xf2 && data.length >= 3) return this.clock.songPosition(data[1] | (data[2] << 7));
    if (st >= 0xf0 || data.length < 2) return;
    const type = data[0] & 0xf0;
    const ch = (data[0] & 0x0f) + 1;
    if (type === 0xb0) {
      const v = (data[2] ?? 0) / 127;
      this.cc.set(`${ch}:${data[1]}`, v);
      this.cc.set(`0:${data[1]}`, v);
      this.touch({ kind: 0, channel: ch, number: data[1] });
    } else if (type === 0x90 && (data[2] ?? 0) > 0) {
      const v = data[2] / 127;
      this.notes.set(`${ch}:${data[1]}`, v);
      this.notes.set(`0:${data[1]}`, v);
      this.touch({ kind: 1, channel: ch, number: data[1] });
    } else if (type === 0x80 || type === 0x90) {
      this.notes.set(`${ch}:${data[1]}`, 0);
      this.notes.set(`0:${data[1]}`, 0);
    } else if (type === 0xe0) {
      const v = (((data[2] ?? 0) << 7) | data[1]) / 16383;
      this.bend.set(ch, v);
      this.bend.set(0, v);
      this.touch({ kind: 3, channel: ch, number: 0 });
    }
  }

  /** Current value 0..1 of a control, or undefined if it hasn't sent anything yet. */
  value(kind: number, channel: number, number: number): number | undefined {
    const key = `${channel}:${number}`;
    if (kind === 0) return this.cc.get(key);
    if (kind === 1) return this.notes.get(key);
    if (kind === 2) {
      const v = this.notes.get(key);
      return v === undefined ? undefined : v > 0 ? 1 : 0;
    }
    return this.bend.get(channel);
  }
}

export const midi = new MidiInput();
