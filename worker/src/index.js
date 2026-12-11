/**
 * Modular Chess connection service (Cloudflare Workers free plan). It does not host the game:
 * players run the app on their own devices; this only helps two apps find each other.
 *
 *  /relay       introduces players by lobby code (WebSocket). It forwards one WebRTC connection
 *               offer and its answer, then forgets both: games, chat and content never pass here.
 *               One Durable Object per lobby-code hash; the code itself never reaches the service.
 *  /turn?id=…   short-lived passes for Cloudflare's TURN relay, only for a lobby that is open right
 *               now (a host is connected), so players behind mobile-network NAT can connect.
 *               Without TURN keys: Cloudflare's free STUN only.
 *  /health      status.
 *
 * It depends only on the small, stable connection protocol, so it rarely needs updating when the
 * game changes. Limits: join attempts per address and per lobby, relay passes per address and per
 * day, message sizes. On the free plan, exceeding Cloudflare's limits makes requests fail — it
 * never bills.
 */
import { DurableObject } from "cloudflare:workers";

const ID = /^[0-9a-f]{8,64}$/;
const STUN_ONLY = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
/** Relay passes: per address per hour, and for everyone per day (protects the free TURN allowance). */
const TURN_PER_HOUR = 30;
const TURN_PER_DAY = 2000;
const passLog = new Map();
let dayCount = { day: "", n: 0 };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/relay") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket expected", { status: 426 });
      const id = url.searchParams.get("id") ?? "";
      if (!ID.test(id)) return new Response("Bad lobby id", { status: 400 });
      return env.LOBBIES.get(env.LOBBIES.idFromName(id)).fetch(request);
    }
    if (url.pathname === "/turn") return turn(request, env, url);
    if (url.pathname === "/health") return json({ ok: true, turn: !!(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) });
    return new Response("Modular Chess connection service. Open the Modular Chess app to play.", { status: 404, headers: { "content-type": "text/plain" } });
  },
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" } });
}

async function turn(request, env, url) {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return json({ iceServers: STUN_ONLY, relay: false });
  // Passes only for a lobby that has a host right now (not for anyone who finds the address).
  const id = url.searchParams.get("id") ?? "";
  if (!ID.test(id)) return json({ iceServers: STUN_ONLY, relay: false, note: "no lobby" });
  const open = await env.LOBBIES.get(env.LOBBIES.idFromName(id)).fetch("https://lobby/open");
  if (!open.ok) return json({ iceServers: STUN_ONLY, relay: false, note: "no open lobby" });
  const ip = request.headers.get("CF-Connecting-IP") ?? "?";
  const now = Date.now();
  const recent = (passLog.get(ip) ?? []).filter((t) => now - t < 3600_000);
  const day = new Date().toISOString().slice(0, 10);
  if (dayCount.day !== day) dayCount = { day, n: 0 };
  if (recent.length >= TURN_PER_HOUR || dayCount.n >= TURN_PER_DAY) return json({ iceServers: STUN_ONLY, relay: false, note: "limit reached" });
  recent.push(now);
  passLog.set(ip, recent);
  dayCount.n++;
  let data;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ ttl: 4 * 3600 }),
    });
    if (!r.ok) return json({ iceServers: STUN_ONLY, relay: false, note: `turn ${r.status}` });
    data = await r.json();
  } catch {
    return json({ iceServers: STUN_ONLY, relay: false, note: "turn unavailable" });
  }
  // Browsers block port 53; leave those addresses out.
  const servers = (data.iceServers ?? []).map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) }));
  return json({ iceServers: servers, relay: true });
}

/** One lobby (by code hash): at most one host; guests' offers are forwarded to it. */
export class LobbyRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.attempts = new Map();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/open") {
      const hosted = this.ctx.getWebSockets("host").some((w) => w.readyState === 1 && w.deserializeAttachment()?.hosting);
      return new Response(null, { status: hosted ? 204 : 404 });
    }
    if (request.headers.get("Upgrade") !== "websocket") return new Response(null, { status: 426 });
    const role = url.searchParams.get("role") === "host" ? "host" : "guest";
    const ip = request.headers.get("CF-Connecting-IP") ?? "?";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const tag = role === "host" ? "host" : `g${crypto.randomUUID().slice(0, 12)}`;
    this.ctx.acceptWebSocket(server, [tag]);
    server.serializeAttachment({ role, ip, tag });
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, m) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      /* gone */
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > 64 * 1024) return;
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    const me = ws.deserializeAttachment() ?? {};
    if (m.t === "ping") return;
    if (m.t === "host" && me.role === "host" && typeof m.key === "string" && m.key.length <= 100) {
      const others = this.ctx.getWebSockets("host").filter((w) => w !== ws && w.readyState === 1);
      if (others.length) {
        this.send(ws, { t: "error", e: "taken" });
        return ws.close(1000, "taken");
      }
      ws.serializeAttachment({ ...me, key: m.key, hosting: true });
      return this.send(ws, { t: "hosting" });
    }
    if (m.t === "join" && me.role === "guest" && typeof m.sdp === "string") {
      const now = Date.now();
      const recent = (this.attempts.get(me.ip) ?? []).filter((t) => now - t < 60_000);
      recent.push(now);
      this.attempts.set(me.ip, recent);
      if (recent.length > 20) return this.send(ws, { t: "error", e: "too many attempts, wait a minute" });
      const host = this.ctx.getWebSockets("host").find((w) => w.readyState === 1 && w.deserializeAttachment()?.hosting);
      if (!host) return this.send(ws, { t: "error", e: "not found" });
      return this.send(host, { t: "offer", from: me.tag, sdp: m.sdp });
    }
    if (m.t === "answer" && me.hosting && typeof m.to === "string" && typeof m.sdp === "string") {
      const guest = this.ctx.getWebSockets(m.to)[0];
      if (guest) this.send(guest, { t: "answer", sdp: m.sdp });
    }
  }

  async webSocketClose(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      /* closed */
    }
  }
}
