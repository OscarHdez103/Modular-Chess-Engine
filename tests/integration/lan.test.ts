/**
 * Real sockets on this machine: the desktop lobby endpoint (WebSocket), LAN discovery by code
 * hash, joining by "code@address", and the optional relay's signalling (spec §28).
 */
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { NodeLanBridge } from "../../src/platform/lan.js";
import { createRelay } from "../../src/platform/relay.js";
import { LanRendezvous } from "../../src/networking/routes.js";
import { CompositeRendezvous } from "../../src/networking/rendezvous.js";
import { DirectRendezvous, openWebSocket } from "../../src/networking/websocket.js";
import { LobbyPeer } from "../../src/networking/lobby.js";
import { codeId, parseJoinInput } from "../../src/networking/codes.js";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { runtimeWith } from "../helpers.js";

const until = async (fn: () => boolean, ms = 15000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((f) => f()));

describe("desktop LAN hosting", () => {
  it("guests find the host by code (discovery) or connect to code@address, over real WebSockets", async () => {
    const port = 47700 + Math.floor(Math.random() * 200);
    const discoveryPort = port + 300;
    const bridge = () => new NodeLanBridge({ port, discoveryPort, discoveryTargets: ["127.0.0.1"], bindAddress: "127.0.0.1" });
    const { runtime, registry } = await runtimeWith({});
    const lanHost = new LanRendezvous(bridge());
    const host = await LobbyPeer.host({ runtime, registry, profile: { name: "Host", avatar: "♔" }, rendezvous: lanHost, hostOptions: { access: { locked: false, approval: false } } });
    cleanup.push(() => host.leave());
    const code = host.host!.code;
    expect(host.listening!.routes.some((r) => r.kind === "lan" && r.share === code)).toBe(true);
    // 1) The code alone: LAN discovery answers with the port.
    const guestA = await LobbyPeer.join({ runtime: new Runtime({ sources: [] }), registry: null, profile: { name: "Ann", avatar: "♘" }, rendezvous: new CompositeRendezvous([new DirectRendezvous(), new LanRendezvous(bridge())]) }, { code });
    cleanup.push(() => guestA.leave());
    await until(() => !!guestA.guest?.connected);
    // 2) code@address: straight to the endpoint.
    const direct = host.listening!.routes.find((r) => r.kind === "direct");
    const target = parseJoinInput(direct ? direct.share.replace(/@[^:]+:/, "@127.0.0.1:") : `${code}@127.0.0.1:${port}`)!;
    const guestB = await LobbyPeer.join({ runtime: new Runtime({ sources: [] }), registry: null, profile: { name: "Bo", avatar: "♗" }, rendezvous: new DirectRendezvous() }, target);
    cleanup.push(() => guestB.leave());
    await until(() => !!guestB.guest?.connected && host.host!.participants.size === 3);
    // Content travels over the socket too.
    await until(() => guestB.guest!.content.size === 1);
    // A second host for the same code on this network is refused (no two hosts).
    await expect(new LanRendezvous(bridge()).listen(code, "k", () => undefined)).rejects.toThrow(/already hosts/);
  }, 30000);
});

describe("signalling relay", () => {
  it("introduces a guest to the host of a code hash; refuses a second host and unknown codes", async () => {
    const relay = createRelay({ joinsPerMinute: 5 });
    await new Promise<void>((r) => relay.listen(0, "127.0.0.1", () => r()));
    cleanup.push(() => relay.close());
    const url = `ws://127.0.0.1:${(relay.address() as AddressInfo).port}/relay`;
    const id = codeId("K7QM-2XRA");
    const host = await openWebSocket(url);
    const hostMsgs: { t: string; from?: string; sdp?: string }[] = [];
    host.onmessage = (e) => hostMsgs.push(JSON.parse(String(e.data)));
    host.send(JSON.stringify({ t: "host", id, key: "secret" }));
    await until(() => hostMsgs.some((m) => m.t === "hosting"));
    const other = await openWebSocket(url);
    const otherMsgs: { t: string; e?: string }[] = [];
    other.onmessage = (e) => otherMsgs.push(JSON.parse(String(e.data)));
    other.send(JSON.stringify({ t: "host", id, key: "secret" }));
    await until(() => otherMsgs.length > 0);
    expect(otherMsgs[0]).toEqual({ t: "error", e: "taken" });
    const guest = await openWebSocket(url);
    const guestMsgs: { t: string; sdp?: string; e?: string }[] = [];
    guest.onmessage = (e) => guestMsgs.push(JSON.parse(String(e.data)));
    guest.send(JSON.stringify({ t: "join", id, sdp: "offer-sdp" }));
    await until(() => hostMsgs.some((m) => m.t === "offer"));
    const offer = hostMsgs.find((m) => m.t === "offer")!;
    expect(offer.sdp).toBe("offer-sdp");
    host.send(JSON.stringify({ t: "answer", to: offer.from, sdp: "answer-sdp" }));
    await until(() => guestMsgs.length > 0);
    expect(guestMsgs[0]).toEqual({ t: "answer", sdp: "answer-sdp" });
    guest.send(JSON.stringify({ t: "join", id: codeId("ZZZZ-ZZZZ"), sdp: "x" }));
    await until(() => guestMsgs.length > 1);
    expect(guestMsgs[1]).toEqual({ t: "error", e: "not found" });
    for (let i = 0; i < 5; i++) guest.send(JSON.stringify({ t: "join", id, sdp: "x" }));
    await until(() => guestMsgs.some((m) => m.e?.includes("too many")));
    for (const s of [host, other, guest]) s.close();
  });
});
