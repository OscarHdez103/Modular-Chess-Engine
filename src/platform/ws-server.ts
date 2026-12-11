/**
 * A small WebSocket server (RFC 6455, text messages only) on Node's own http module — enough for
 * the desktop lobby endpoint and the optional signalling relay, without adding a dependency.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import type { Transport } from "../networking/transport.js";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export class WsConnection implements Transport {
  private msgFns: ((t: string) => void)[] = [];
  private closeFns: ((r: string) => void)[] = [];
  private buf = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentBytes = 0;
  private closed = false;

  constructor(
    private readonly socket: Duplex,
    readonly remote: string,
    private readonly maxMessage: number,
  ) {
    socket.on("data", (d: Buffer) => this.onData(d));
    socket.on("close", () => this.finish("connection closed"));
    socket.on("error", () => this.finish("connection lost"));
  }

  get open(): boolean {
    return !this.closed;
  }
  onMessage(fn: (t: string) => void): void {
    this.msgFns.push(fn);
  }
  onClose(fn: (r: string) => void): void {
    this.closeFns.push(fn);
  }
  send(text: string): void {
    if (this.closed) throw new Error("connection closed");
    this.frame(0x1, Buffer.from(text, "utf8"));
  }
  close(reason = "closed"): void {
    if (this.closed) return;
    const r = Buffer.from(reason.slice(0, 100), "utf8");
    const p = Buffer.alloc(2 + r.length);
    p.writeUInt16BE(1000, 0);
    r.copy(p, 2);
    try {
      this.frame(0x8, p);
      this.socket.end();
    } catch {
      /* gone */
    }
    this.finish(reason);
  }

  private frame(op: number, payload: Buffer): void {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), bigLen(n)]);
    this.socket.write(Buffer.concat([head, payload]));
  }

  private onData(d: Buffer): void {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0]!, b1 = this.buf[1]!;
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const big = this.buf.readBigUInt64BE(2);
        if (big > BigInt(this.maxMessage)) return this.close("message too large");
        len = Number(big);
        off = 10;
      }
      if (!masked) return this.close("protocol error"); // clients must mask
      if (len > this.maxMessage) return this.close("message too large");
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4);
      const payload = Buffer.from(this.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i & 3]!;
      this.buf = this.buf.subarray(off + 4 + len);
      if (op === 0x8) return this.close("closed by peer");
      if (op === 0x9) {
        this.frame(0xa, payload);
        continue;
      }
      if (op === 0xa) continue;
      if (op === 0x1 || op === 0x2 || op === 0x0) {
        this.fragments.push(payload);
        this.fragmentBytes += payload.length;
        if (this.fragmentBytes > this.maxMessage) return this.close("message too large");
        if (fin) {
          const whole = Buffer.concat(this.fragments);
          this.fragments = [];
          this.fragmentBytes = 0;
          const text = whole.toString("utf8");
          for (const f of this.msgFns) f(text);
        }
      }
    }
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {
      /* gone */
    }
    for (const f of this.closeFns) f(reason);
  }
}

function bigLen(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

export interface WsServerOptions {
  /** Accepted paths. */
  paths: string[];
  maxMessage?: number;
  onConnection: (c: WsConnection, path: string, req: IncomingMessage) => void;
}

/** Starts an http server that upgrades the given paths to WebSockets. */
export function createWsServer(o: WsServerOptions): Server {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" });
    res.end("Modular Chess\n");
  });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex) => {
    const url = (req.url ?? "/").split("?")[0]!;
    const key = req.headers["sec-websocket-key"];
    if (!o.paths.includes(url) || typeof key !== "string" || String(req.headers.upgrade).toLowerCase() !== "websocket") {
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    const accept = createHash("sha1").update(key + GUID).digest("base64");
    socket.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${accept}`, "", ""].join("\r\n"));
    const remote = String(req.socket.remoteAddress ?? "?");
    o.onConnection(new WsConnection(socket, remote, o.maxMessage ?? 64 * 1024 * 1024), url, req);
  });
  return server;
}
