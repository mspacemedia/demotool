// OSC input for OSC signal nodes. Browsers can't receive UDP, so `npm run osc-bridge` (scripts/osc-bridge.mjs)
// listens for OSC on UDP and passes each message on over a local WebSocket as JSON { a: address, v: [numbers] }.
// The desktop app runs the bridge itself, started on the first connect.

export const OSC_BRIDGE_URL = 'ws://127.0.0.1:8765';

/** What the desktop app offers the editor (electron/preload.cjs); undefined in the browser. */
export const desktop = (globalThis as { demotoolDesktop?: { platform: string; startOscBridge(): Promise<boolean> } }).demotoolDesktop;

type Status = 'off' | 'connecting' | 'on' | 'closed';

class OscInput {
  status: Status = 'off';
  private ws: WebSocket | null = null;
  private values = new Map<string, number[]>();
  private listeners = new Set<() => void>();
  private learner: ((address: string) => void) | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private bridgeStarted = false;
  /** addresses seen, newest first (for picking one) */
  recent: string[] = [];

  connect(): void {
    if (this.ws && (this.status === 'on' || this.status === 'connecting')) return;
    if (desktop && !this.bridgeStarted) {
      // the desktop app's own bridge: start it, then connect
      this.bridgeStarted = true;
      this.set('connecting');
      desktop.startOscBridge().then(
        () => this.connect(),
        () => this.connect(),
      );
      return;
    }
    this.set('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(OSC_BRIDGE_URL);
    } catch {
      return this.set('closed');
    }
    this.ws = ws;
    ws.onopen = () => this.set('on');
    ws.onclose = () => {
      this.ws = null;
      this.set('closed');
      // keep trying quietly while something uses OSC
      if (this.retry === null) this.retry = setTimeout(() => ((this.retry = null), this.connect()), 3000);
    };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { a: string; v: unknown[] };
        if (typeof m.a !== 'string' || !Array.isArray(m.v)) return;
        this.values.set(m.a, m.v.map((x) => Number(x)));
        if (this.recent[0] !== m.a) {
          this.recent = [m.a, ...this.recent.filter((x) => x !== m.a)].slice(0, 20);
          this.notify();
        }
        if (this.learner) {
          const fn = this.learner;
          this.learner = null;
          fn(m.a);
          this.notify();
        }
      } catch {
        /* not ours */
      }
    };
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

  learn(fn: ((address: string) => void) | null): void {
    this.learner = fn;
    if (fn) this.connect();
  }

  get learning(): boolean {
    return !!this.learner;
  }

  /** The latest number at an address (argument index), or undefined if nothing has arrived. */
  value(address: string, arg: number): number | undefined {
    const v = this.values.get(address);
    if (!v) return undefined;
    const x = v[Math.min(Math.max(0, arg), v.length - 1)];
    return Number.isFinite(x) ? x : undefined;
  }
}

export const osc = new OscInput();
