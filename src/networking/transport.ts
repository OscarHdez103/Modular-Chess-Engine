/**
 * The connection between a guest and the host: ordered, reliable text messages. Implementations:
 * WebRTC data channels (webrtc.ts), and an in-memory pair with simulated latency and outages for
 * tests (MemoryTransport). Independent of Electron and of the UI, so other clients (e.g. mobile)
 * can implement it.
 */
export interface Transport {
  send(text: string): void;
  onMessage(fn: (text: string) => void): void;
  /** Called once when the connection is lost or closed. */
  onClose(fn: (reason: string) => void): void;
  close(reason?: string): void;
  readonly open: boolean;
}

/** One side of an in-memory connection; `latencyMs`/`jitterMs` delay delivery (order kept). */
export class MemoryTransport implements Transport {
  private peer: MemoryTransport | null = null;
  private msgFns: ((t: string) => void)[] = [];
  private closeFns: ((r: string) => void)[] = [];
  private lastDelivery = 0;
  private jitterSeed = 7;
  open = true;
  latencyMs = 0;
  jitterMs = 0;
  /** Messages sent through this side (tests). */
  sent = 0;

  static pair(latencyMs = 0, jitterMs = 0): [MemoryTransport, MemoryTransport] {
    const a = new MemoryTransport();
    const b = new MemoryTransport();
    a.peer = b;
    b.peer = a;
    a.latencyMs = b.latencyMs = latencyMs;
    a.jitterMs = b.jitterMs = jitterMs;
    return [a, b];
  }

  send(text: string): void {
    if (!this.open) throw new Error("connection closed");
    const peer = this.peer!;
    this.sent++;
    // Jitter for simulations (not game randomness): a cheap deterministic sequence.
    this.jitterSeed = (this.jitterSeed * 1103515245 + 12345) >>> 0;
    const delay = this.latencyMs + ((this.jitterSeed >>> 8) / 0xffffff) * this.jitterMs;
    // Ordered delivery: never before the previous message.
    const at = Math.max(Date.now() + delay, this.lastDelivery);
    this.lastDelivery = at;
    // One queue per direction: timers with different delays may fire out of order, the queue never does.
    this.queue.push({ at, text });
    if (this.queue.length === 1) this.pump();
  }
  private queue: { at: number; text: string }[] = [];
  private pump(): void {
    const next = this.queue[0];
    if (!next) return;
    setTimeout(() => {
      const now = Date.now();
      while (this.queue.length && this.queue[0]!.at <= now + 1) {
        const m = this.queue.shift()!;
        const peer = this.peer!;
        if (peer.open) for (const f of peer.msgFns) f(m.text);
      }
      this.pump();
    }, Math.max(0, next.at - Date.now()));
  }
  onMessage(fn: (t: string) => void): void {
    this.msgFns.push(fn);
  }
  onClose(fn: (r: string) => void): void {
    this.closeFns.push(fn);
  }
  /** Closes after the messages already sent have arrived (like a real connection). */
  close(reason = "closed"): void {
    if (!this.open) return;
    const wait = Math.max(0, this.lastDelivery - Date.now()) + 1;
    this.open = false;
    setTimeout(() => {
      // Whatever is still queued arrives first (timers of different lengths may fire out of order).
      for (const m of this.queue.splice(0)) if (this.peer?.open) for (const f of this.peer.msgFns) f(m.text);
      this.shut(reason);
    }, wait);
  }
  private shut(reason: string): void {
    const fns = this.closeFns;
    this.closeFns = [];
    for (const f of fns) f(reason);
    if (this.peer && (this.peer.open || this.peer.closeFns.length)) {
      this.peer.open = false;
      this.peer.shut(reason);
    }
  }
  /** Simulates a dropped connection (both ends notice at once; messages in flight are lost). */
  drop(): void {
    this.open = false;
    this.queue = [];
    this.shut("connection lost");
  }
}
