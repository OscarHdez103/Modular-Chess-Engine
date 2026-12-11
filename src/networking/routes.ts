/**
 * Concrete ways to find a lobby by its code (see rendezvous.ts for the overview).
 *
 * LAN: a desktop host listens on the local network (WebSocket) and answers discovery
 * broadcasts that carry only a hash of the code. The listening and broadcasting are done by the
 * platform (Electron main process / Node: platform/lan.ts) behind the LanBridge interface.
 *
 * Relay: an optional signalling relay chosen by the players (tools/signal-server.mjs, or any
 * compatible one) only introduces guest and host (it sees the hash of the code, the players' IP
 * addresses and their WebRTC connection offers); the game itself then runs peer-to-peer.
 */
import { codeId, type JoinTarget } from "./codes.js";
import type { IncomingConnection, Listening, Rendezvous, RouteInfo } from "./rendezvous.js";
import type { Transport } from "./transport.js";
import { rtcAnswer, rtcOffer, type IceServerSetting } from "./webrtc.js";
import { LOBBY_PATH, openWebSocket, WebSocketTransport } from "./websocket.js";

export interface LanListening {
  port: number;
  /** This device's addresses on its networks (shown for direct joining). */
  addresses: string[];
  stop(): void;
}

/** Implemented by the platform: listen for guests and answer/send discovery broadcasts. */
export interface LanBridge {
  listen(id: string, accept: (c: IncomingConnection) => void): Promise<LanListening>;
  discover(id: string, timeoutMs?: number): Promise<{ address: string; port: number }[]>;
}

export class LanRendezvous implements Rendezvous {
  readonly canHost = true;
  private mine = new Set<string>();
  constructor(private readonly bridge: LanBridge) {}

  async listen(code: string, _hostKey: string, accept: (c: IncomingConnection) => void): Promise<Listening> {
    const id = codeId(code);
    if (!this.mine.has(id)) {
      const others = await this.bridge.discover(id, 400).catch(() => []);
      if (others.length) throw new Error("Another device on this network already hosts this lobby");
    }
    const l = await this.bridge.listen(id, accept);
    this.mine.add(id);
    const routes: RouteInfo[] = [{ kind: "lan", share: code, detail: "Friends on the same network: the code is enough" }];
    for (const a of l.addresses) routes.push({ kind: "direct", share: `${code}@${a.includes(":") ? `[${a}]` : a}:${l.port}`, detail: "Direct: VPN overlays, or this port forwarded on your router" });
    return {
      routes,
      stop: () => {
        this.mine.delete(id);
        l.stop();
      },
    };
  }

  async dial(target: JoinTarget): Promise<Transport> {
    if (target.address) throw new Error("");
    const found = await this.bridge.discover(codeId(target.code), 900);
    for (const f of found) {
      try {
        const host = f.address.includes(":") ? `[${f.address}]` : f.address;
        return new WebSocketTransport(await openWebSocket(`ws://${host}:${f.port}${LOBBY_PATH}`, 3000));
      } catch {
        /* next */
      }
    }
    throw new Error("No lobby with this code on this network");
  }
}

type RelayMsg = { t: "hosting" } | { t: "error"; e: string } | { t: "offer"; from: string; sdp: string } | { t: "answer"; sdp: string };

/** ICE servers, fixed or fetched when a connection is made (e.g. short-lived relay passes). */
export type IceSource = IceServerSetting[] | ((lobbyId: string) => Promise<IceServerSetting[]>);

export class RelayRendezvous implements Rendezvous {
  readonly canHost = true;
  constructor(
    readonly url: string,
    private readonly ice: IceSource = [],
    /** What hosts share for this route (default: an mchess:// link naming the relay). */
    private readonly shareFor?: (code: string) => RouteInfo,
  ) {}

  private async iceServers(lobbyId: string): Promise<IceServerSetting[]> {
    try {
      return typeof this.ice === "function" ? await this.ice(lobbyId) : this.ice;
    } catch {
      return [];
    }
  }

  /** The lobby (hash of its code) and role travel in the address so a service can route them. */
  private address(id: string, role: "host" | "guest"): string {
    return `${this.url}${this.url.includes("?") ? "&" : "?"}id=${id}&role=${role}`;
  }

  async listen(code: string, hostKey: string, accept: (c: IncomingConnection) => void): Promise<Listening> {
    const id = codeId(code);
    const ws = await openWebSocket(this.address(id, "host"), 8000);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("The relay did not answer")), 6000);
      ws.onmessage = (e) => {
        const m = parse(e.data);
        if (m?.t === "hosting") {
          clearTimeout(t);
          resolve();
        } else if (m?.t === "error") {
          clearTimeout(t);
          reject(new Error(m.e === "taken" ? "Another device already hosts this lobby" : `Relay: ${m.e}`));
        }
      };
      ws.send(JSON.stringify({ t: "host", id, key: hostKey }));
    });
    ws.onmessage = (e) => {
      const m = parse(e.data);
      if (m?.t !== "offer") return;
      void this.iceServers(id).then((ice) => rtcAnswer(m.sdp, ice)).then(({ sdp, transport }) => {
        if (ws.readyState === 1) ws.send(JSON.stringify({ t: "answer", to: m.from, sdp }));
        transport.then((tr) => accept({ transport: tr, remote: `relay:${m.from}` })).catch(() => undefined);
      });
    };
    const ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: "ping" })), 25_000);
    ws.onclose = () => clearInterval(ping);
    return {
      routes: [this.shareFor?.(code) ?? { kind: "relay", share: `mchess://join/${code}?relay=${encodeURIComponent(this.url)}`, detail: "Through your signalling relay (works across the internet when the devices can reach each other)" }],
      stop: () => {
        clearInterval(ping);
        ws.close();
      },
    };
  }

  async dial(target: JoinTarget): Promise<Transport> {
    if (target.address) throw new Error("");
    if (target.relay && target.relay !== this.url) return new RelayRendezvous(target.relay, this.ice, this.shareFor).dial({ code: target.code });
    const id = codeId(target.code);
    const ws = await openWebSocket(this.address(id, "guest"), 8000);
    try {
      const offer = await rtcOffer(await this.iceServers(id));
      const answer = await new Promise<string>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("The lobby did not answer")), 15_000);
        ws.onmessage = (e) => {
          const m = parse(e.data);
          if (m?.t === "answer") {
            clearTimeout(t);
            resolve(m.sdp);
          } else if (m?.t === "error") {
            clearTimeout(t);
            reject(new Error(m.e === "not found" ? "No lobby with this code was found" : `Relay: ${m.e}`));
          }
        };
        ws.send(JSON.stringify({ t: "join", id: codeId(target.code), sdp: offer.sdp }));
      });
      return await offer.complete(answer);
    } finally {
      ws.close();
    }
  }
}

function parse(d: unknown): RelayMsg | null {
  if (typeof d !== "string" || d.length > 64 * 1024) return null;
  try {
    return JSON.parse(d) as RelayMsg;
  } catch {
    return null;
  }
}

/**
 * The project's connection service (worker/): introductions by code at `<service>/relay`, relay
 * passes at `<service>/turn` (only for a lobby that is open). `service` is an https origin. It never
 * hosts or sees games.
 */
export function onlineRendezvous(service: string): RelayRendezvous {
  const base = service.replace(/\/+$/, "");
  const ws = base.replace(/^http/, "ws");
  const cache = new Map<string, { at: number; ice: IceServerSetting[] }>();
  return new RelayRendezvous(
    `${ws}/relay`,
    async (lobbyId) => {
      const hit = cache.get(lobbyId);
      if (hit && Date.now() - hit.at < 30 * 60_000) return hit.ice;
      const r = await fetch(`${base}/turn?id=${lobbyId}`);
      const data = (await r.json()) as { iceServers?: IceServerSetting[]; relay?: boolean };
      const ice = data.iceServers ?? [];
      if (data.relay) cache.set(lobbyId, { at: Date.now(), ice });
      return ice;
    },
    (code) => ({ kind: "relay", share: code, detail: "Online: friends with the app anywhere join with this code" }),
  );
}
