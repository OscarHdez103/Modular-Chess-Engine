/**
 * LAN hosting for desktop (Node): the lobby endpoint (WebSocket) and discovery broadcasts. A
 * discovery query carries only a hash of the lobby code; hosts answer with their port. Nothing
 * leaves the local network.
 */
import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";
import type { AddressInfo } from "node:net";
import { DEFAULT_LOBBY_PORT, DISCOVERY_PORT } from "../networking/codes.js";
import type { IncomingConnection } from "../networking/rendezvous.js";
import type { LanBridge, LanListening } from "../networking/routes.js";
import { LOBBY_PATH } from "../networking/websocket.js";
import { createWsServer } from "./ws-server.js";

export interface NodeLanOptions {
  /** First port tried for the lobby endpoint (next ones if taken). */
  port?: number;
  discoveryPort?: number;
  /** Where discovery queries are sent (default: broadcast on every network). */
  discoveryTargets?: string[];
  /** Address the lobby endpoint listens on (default: all). */
  bindAddress?: string;
}

/** This device's IPv4 addresses on its networks (loopback excluded). */
export function localAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.family === "IPv4" && !i.internal) out.push(i.address);
  return out;
}

function broadcastTargets(): string[] {
  const out = new Set<string>(["255.255.255.255"]);
  for (const list of Object.values(networkInterfaces()))
    for (const i of list ?? []) {
      if (i.family !== "IPv4" || i.internal) continue;
      const a = i.address.split(".").map(Number);
      const m = i.netmask.split(".").map(Number);
      out.add(a.map((x, k) => (x & m[k]!) | (~m[k]! & 255)).join("."));
    }
  return [...out];
}

export class NodeLanBridge implements LanBridge {
  constructor(private readonly o: NodeLanOptions = {}) {}

  async listen(id: string, accept: (c: IncomingConnection) => void): Promise<LanListening> {
    const server = createWsServer({ paths: [LOBBY_PATH], maxMessage: 1024 * 1024, onConnection: (c) => accept({ transport: c, remote: c.remote }) });
    let port = this.o.port ?? DEFAULT_LOBBY_PORT;
    for (let tries = 0; ; tries++) {
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, this.o.bindAddress ?? "0.0.0.0", () => {
            server.off("error", reject);
            resolve();
          });
        });
        break;
      } catch (e) {
        if (tries > 20 || (e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw new Error(`Cannot listen on the network: ${(e as Error).message}`);
        port = port === 0 ? 0 : port + 1;
      }
    }
    port = (server.address() as AddressInfo).port;
    // Discovery answers.
    let udp: Socket | null = createSocket({ type: "udp4", reuseAddr: true });
    udp.on("message", (msg, rinfo) => {
      const [kind, qid] = msg.toString("utf8").split(" ");
      if (kind === "MCQ1" && qid === id) udp?.send(`MCA1 ${id} ${port}`, rinfo.port, rinfo.address);
    });
    udp.on("error", () => undefined);
    await new Promise<void>((resolve) => {
      udp!.bind(this.o.discoveryPort ?? DISCOVERY_PORT, () => resolve());
      udp!.once("error", () => resolve());
    });
    return {
      port,
      addresses: localAddresses(),
      stop: () => {
        server.close();
        server.closeAllConnections?.();
        try {
          udp?.close();
        } catch {
          /* closed */
        }
        udp = null;
      },
    };
  }

  discover(id: string, timeoutMs = 800): Promise<{ address: string; port: number }[]> {
    return new Promise((resolve) => {
      const found = new Map<string, { address: string; port: number }>();
      const s = createSocket({ type: "udp4", reuseAddr: true });
      const done = () => {
        try {
          s.close();
        } catch {
          /* closed */
        }
        resolve([...found.values()]);
      };
      s.on("error", done);
      s.on("message", (msg, rinfo) => {
        const [kind, aid, port] = msg.toString("utf8").split(" ");
        if (kind === "MCA1" && aid === id && Number(port) > 0) found.set(`${rinfo.address}:${port}`, { address: rinfo.address, port: Number(port) });
      });
      s.bind(0, () => {
        try {
          s.setBroadcast(true);
        } catch {
          /* not allowed */
        }
        const q = Buffer.from(`MCQ1 ${id}`);
        const targets = this.o.discoveryTargets ?? broadcastTargets();
        for (const t of targets) s.send(q, this.o.discoveryPort ?? DISCOVERY_PORT, t, () => undefined);
        setTimeout(done, timeoutMs);
      });
    });
  }
}
