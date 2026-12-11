/**
 * Connections over WebSocket (standard API, available in browsers, Electron and Node): a guest
 * dialling a desktop host directly ("code@address"), or talking to a signalling relay.
 */
import type { JoinTarget } from "./codes.js";
import type { Rendezvous } from "./rendezvous.js";
import type { Transport } from "./transport.js";

export class WebSocketTransport implements Transport {
  private msgFns: ((t: string) => void)[] = [];
  private closeFns: ((r: string) => void)[] = [];
  private closed = false;
  constructor(private readonly ws: WebSocket) {
    ws.onmessage = (e) => {
      if (typeof e.data === "string") for (const f of this.msgFns) f(e.data);
    };
    ws.onclose = (e) => this.finish(e.reason || "connection closed");
    ws.onerror = () => this.finish("connection lost");
  }
  get open(): boolean {
    return !this.closed && this.ws.readyState === 1;
  }
  send(text: string): void {
    if (!this.open) throw new Error("connection closed");
    this.ws.send(text);
  }
  onMessage(fn: (t: string) => void): void {
    this.msgFns.push(fn);
  }
  onClose(fn: (r: string) => void): void {
    this.closeFns.push(fn);
  }
  close(reason = "closed"): void {
    try {
      this.ws.close(1000, reason.slice(0, 100));
    } catch {
      /* closed */
    }
    this.finish(reason);
  }
  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const f of this.closeFns) f(reason);
  }
}

/** Opens a WebSocket; rejects if it does not open in time. */
export function openWebSocket(url: string, timeoutMs = 5000): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      return reject(new Error(`Cannot connect to ${url}: ${(e as Error).message}`));
    }
    const t = setTimeout(() => {
      ws.close();
      reject(new Error(`No answer from ${url}`));
    }, timeoutMs);
    ws.onopen = () => {
      clearTimeout(t);
      resolve(ws);
    };
    ws.onerror = () => {
      clearTimeout(t);
      reject(new Error(`No answer from ${url}`));
    };
  });
}

/** Path of the lobby endpoint of a desktop host. */
export const LOBBY_PATH = "/modular-chess/lobby";

/** Dial-only route: "code@host:port" connects straight to a desktop host (LAN, VPN overlay, forwarded port). */
export class DirectRendezvous implements Rendezvous {
  readonly canHost = false;
  async listen(): Promise<never> {
    throw new Error("Direct addresses are for joining");
  }
  async dial(target: JoinTarget) {
    if (!target.address) throw new Error("");
    const host = target.address.includes(":") && !target.address.startsWith("[") && target.address.split(":").length > 2 ? `[${target.address.replace(/:(\d+)$/, "")}]:${/:(\d+)$/.exec(target.address)![1]}` : target.address;
    return new WebSocketTransport(await openWebSocket(`ws://${host}${LOBBY_PATH}`));
  }
}
