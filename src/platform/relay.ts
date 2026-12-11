/**
 * Optional signalling relay (self-hostable: `npm run relay`). It only introduces a guest to the
 * host of a lobby: it forwards one WebRTC connection offer and its answer, then forgets both. It
 * never carries games, chat or content. It sees: a hash of the lobby code (not the code), the
 * players' IP addresses and their connection offers (which contain network addresses).
 * Rate-limited per address; a code hash can be hosted by one connection at a time.
 */
import type { Server } from "node:http";
import { createWsServer, type WsConnection } from "./ws-server.js";

export const RELAY_PATHS = ["/", "/relay"];

export interface RelayOptions {
  /** Join attempts per address per minute. */
  joinsPerMinute?: number;
  log?: (line: string) => void;
}

export function createRelay(o: RelayOptions = {}): Server {
  const hosts = new Map<string, { conn: WsConnection; key: string }>();
  const waiting = new Map<string, WsConnection>();
  const attempts = new Map<string, number[]>();
  let n = 0;
  const limit = o.joinsPerMinute ?? 20;
  return createWsServer({
    paths: RELAY_PATHS,
    maxMessage: 64 * 1024,
    onConnection: (c) => {
      const connId = `c${++n}`;
      let hosting: string | null = null;
      const send = (to: WsConnection, m: unknown) => {
        try {
          to.send(JSON.stringify(m));
        } catch {
          /* gone */
        }
      };
      c.onMessage((text) => {
        let m: { t?: string; id?: string; key?: string; sdp?: string; to?: string };
        try {
          m = JSON.parse(text) as typeof m;
        } catch {
          return;
        }
        const id = typeof m.id === "string" && /^[0-9a-f]{8,64}$/.test(m.id) ? m.id : null;
        if (m.t === "host" && id && typeof m.key === "string" && m.key.length <= 100) {
          const cur = hosts.get(id);
          if (cur && cur.conn.open && cur.conn !== c) return send(c, { t: "error", e: "taken" });
          hosts.set(id, { conn: c, key: m.key });
          hosting = id;
          o.log?.(`host ${id.slice(0, 6)}… from ${c.remote}`);
          return send(c, { t: "hosting" });
        }
        if (m.t === "join" && id && typeof m.sdp === "string") {
          const now = Date.now();
          const recent = (attempts.get(c.remote) ?? []).filter((x) => now - x < 60_000);
          recent.push(now);
          attempts.set(c.remote, recent);
          if (recent.length > limit) return send(c, { t: "error", e: "too many attempts, wait a minute" });
          const h = hosts.get(id);
          if (!h || !h.conn.open) return send(c, { t: "error", e: "not found" });
          waiting.set(connId, c);
          c.onClose(() => waiting.delete(connId));
          return send(h.conn, { t: "offer", from: connId, sdp: m.sdp });
        }
        if (m.t === "answer" && hosting && typeof m.to === "string" && typeof m.sdp === "string") {
          const g = waiting.get(m.to);
          if (g) send(g, { t: "answer", sdp: m.sdp });
          waiting.delete(m.to);
        }
      });
      c.onClose(() => {
        if (hosting && hosts.get(hosting)?.conn === c) hosts.delete(hosting);
      });
    },
  });
}
