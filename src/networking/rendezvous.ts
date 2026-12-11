/**
 * How guests find a lobby from its code (spec §28 "one reusable lobby code"). A rendezvous turns a
 * code into a connection to whoever currently hosts that lobby — which is what makes automatic
 * reconnection and host migration possible: guests simply dial the same code again.
 *
 * Routes (combinable, tried in order):
 *  - LAN: a desktop host listens on the local network and answers discovery broadcasts (no
 *    internet, no third party).
 *  - Direct: a code with an address connects to that host:port (LAN, VPN overlays such as
 *    Tailscale/ZeroTier, or a port forwarded on the host's router).
 *  - Relay (optional): a small signalling relay the players choose (self-hostable,
 *    tools/signal-server.mjs) introduces guest and host; the game then runs peer-to-peer.
 *  - Manual (fallback): the copy/paste WebRTC invitation and reply codes (webrtc.ts).
 */
import type { JoinTarget } from "./codes.js";
import { MemoryTransport, type Transport } from "./transport.js";

export interface IncomingConnection {
  transport: Transport;
  /** Where it comes from (rate limiting); opaque. */
  remote: string;
}

export interface Listening {
  stop(): void;
  /** Ways friends can reach this lobby (shown by the host). */
  routes: RouteInfo[];
}

export interface RouteInfo {
  kind: "lan" | "direct" | "relay" | "memory";
  /** Text to share, e.g. the code alone or code@address. */
  share: string;
  detail: string;
}

export interface Rendezvous {
  /** Whether this device can host (and so can take over as host). */
  readonly canHost: boolean;
  /** Accepts guests for this code. Fails when another host already answers for it (prevents two hosts). */
  listen(code: string, hostKey: string, accept: (c: IncomingConnection) => void): Promise<Listening>;
  /** Connects to the current host of this lobby; rejects when nobody answers. */
  dial(target: JoinTarget): Promise<Transport>;
}

/** Tries several rendezvous in turn (dial: first that answers; listen: all that can). */
export class CompositeRendezvous implements Rendezvous {
  constructor(private readonly parts: Rendezvous[]) {}
  get canHost(): boolean {
    return this.parts.some((p) => p.canHost);
  }
  async listen(code: string, hostKey: string, accept: (c: IncomingConnection) => void): Promise<Listening> {
    const ok: Listening[] = [];
    const errors: string[] = [];
    for (const p of this.parts.filter((x) => x.canHost)) {
      try {
        ok.push(await p.listen(code, hostKey, accept));
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (!ok.length) throw new Error(errors.join("; ") || "This device cannot host lobbies here");
    return { stop: () => ok.forEach((l) => l.stop()), routes: ok.flatMap((l) => l.routes) };
  }
  async dial(target: JoinTarget): Promise<Transport> {
    const errors: string[] = [];
    for (const p of this.parts) {
      try {
        return await p.dial(target);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    throw new Error(errors.filter(Boolean).join("; ") || "No lobby with this code was found");
  }
}

/** In-memory rendezvous for tests: a shared "network" with simulated latency and outages. */
export class MemoryNetwork {
  private hosts = new Map<string, { hostKey: string; accept: (c: IncomingConnection) => void; device: string }>();
  latencyMs = 0;
  jitterMs = 0;
  /** Devices currently cut off from the network (all their connections drop). */
  private offline = new Set<string>();
  private links: { a: string; b: string; t: [MemoryTransport, MemoryTransport] }[] = [];

  device(name: string, canHost = true): Rendezvous {
    const net = this;
    return {
      canHost,
      async listen(code, hostKey, accept) {
        const cur = net.hosts.get(code);
        if (cur && cur.device !== name && !net.offline.has(cur.device)) throw new Error("Another device already hosts this lobby");
        net.hosts.set(code, { hostKey, accept, device: name });
        return { stop: () => net.hosts.get(code)?.device === name && net.hosts.delete(code), routes: [{ kind: "memory", share: code, detail: "test network" }] };
      },
      async dial(target) {
        if (net.offline.has(name)) throw new Error("offline");
        const h = net.hosts.get(target.code);
        if (!h || net.offline.has(h.device)) throw new Error("No lobby with this code was found");
        const [mine, theirs] = MemoryTransport.pair(net.latencyMs, net.jitterMs);
        net.links.push({ a: name, b: h.device, t: [mine, theirs] });
        h.accept({ transport: theirs, remote: name });
        return mine;
      },
    };
  }

  /** Cuts a device off: its connections drop and it cannot be reached until `restore`. */
  disconnect(name: string): void {
    this.offline.add(name);
    for (const l of this.links) if (l.a === name || l.b === name) l.t.forEach((t) => t.drop());
  }
  restore(name: string): void {
    this.offline.delete(name);
  }
  hostOf(code: string): string | null {
    const h = this.hosts.get(code);
    return h && !this.offline.has(h.device) ? h.device : null;
  }
}
