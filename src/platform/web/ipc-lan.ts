/** Renderer side of desktop LAN hosting: the main process listens; connections are relayed over IPC. */
import type { IncomingConnection } from "../../networking/rendezvous.js";
import type { LanBridge, LanListening } from "../../networking/routes.js";
import type { Transport } from "../../networking/transport.js";

export interface LanIpc {
  lanListen(id: string): Promise<{ lid: string; port: number; addresses: string[] }>;
  lanStop(lid: string): Promise<void>;
  lanSend(conn: string, text: string): void;
  lanClose(conn: string, reason: string): void;
  lanDiscover(id: string, ms: number): Promise<{ address: string; port: number }[]>;
  onLanEvent(fn: (e: { kind: "open" | "msg" | "close"; lid?: string; conn: string; remote?: string; text?: string; reason?: string }) => void): void;
}

class IpcTransport implements Transport {
  msgFns: ((t: string) => void)[] = [];
  closeFns: ((r: string) => void)[] = [];
  closed = false;
  constructor(
    private readonly ipc: LanIpc,
    readonly conn: string,
  ) {}
  get open(): boolean {
    return !this.closed;
  }
  send(text: string): void {
    if (this.closed) throw new Error("connection closed");
    this.ipc.lanSend(this.conn, text);
  }
  onMessage(fn: (t: string) => void): void {
    this.msgFns.push(fn);
  }
  onClose(fn: (r: string) => void): void {
    this.closeFns.push(fn);
  }
  close(reason = "closed"): void {
    if (!this.closed) this.ipc.lanClose(this.conn, reason);
    this.finish(reason);
  }
  finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const f of this.closeFns) f(reason);
  }
}

export class IpcLanBridge implements LanBridge {
  private conns = new Map<string, IpcTransport>();
  private accepts = new Map<string, (c: IncomingConnection) => void>();
  constructor(private readonly ipc: LanIpc) {
    ipc.onLanEvent((e) => {
      if (e.kind === "open" && e.lid) {
        const t = new IpcTransport(ipc, e.conn);
        this.conns.set(e.conn, t);
        this.accepts.get(e.lid)?.({ transport: t, remote: e.remote ?? "lan" });
      } else if (e.kind === "msg") {
        const t = this.conns.get(e.conn);
        if (t && !t.closed) for (const f of t.msgFns) f(e.text ?? "");
      } else if (e.kind === "close") {
        this.conns.get(e.conn)?.finish(e.reason ?? "closed");
        this.conns.delete(e.conn);
      }
    });
  }
  async listen(id: string, accept: (c: IncomingConnection) => void): Promise<LanListening> {
    const r = await this.ipc.lanListen(id);
    this.accepts.set(r.lid, accept);
    return { port: r.port, addresses: r.addresses, stop: () => void this.ipc.lanStop(r.lid).then(() => this.accepts.delete(r.lid)) };
  }
  discover(id: string, timeoutMs = 800) {
    return this.ipc.lanDiscover(id, timeoutMs);
  }
}
