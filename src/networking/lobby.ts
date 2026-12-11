/**
 * One player's side of a lobby, whatever their role (spec §28). Hosts listen for the lobby code;
 * guests dial it. When a connection drops, guests dial the same code again (automatic
 * reconnection); if the host is gone, the deputy takes over with the backup it was given and the
 * others reach the new host through the same code (host migration). A host can also hand the lobby
 * over on purpose. Only the deputy ever takes over, and only after the old host stopped
 * answering and no other host answers for the code — so two hosts cannot appear at once.
 */
import type { ContentRegistry } from "../content/registry.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { JoinTarget } from "./codes.js";
import { LobbyGuest } from "./guest.js";
import { LobbyHost, type HostOptions } from "./host.js";
import type { ProfileCard } from "./protocol.js";
import type { Listening, Rendezvous } from "./rendezvous.js";

export type PeerStatus = "connecting" | "connected" | "pending" | "reconnecting" | "taking-over" | "ended";

export interface PeerOptions {
  runtime: Runtime;
  /** Local content (needed to host; a guest that takes over keeps playing the received rules). */
  registry: ContentRegistry | null;
  profile: ProfileCard;
  rendezvous: Rendezvous;
  /** Bots, bot offers, timing for the host role (also used after taking over). */
  hostOptions?: Partial<Omit<HostOptions, "runtime" | "registry" | "profile">>;
  /** Reconnection: delays between attempts (ms) and how long to keep trying. */
  retryDelaysMs?: number[];
  giveUpAfterMs?: number;
  /** How long the deputy tries the old host before taking over (ms). */
  deputyGraceMs?: number;
  now?: () => number;
}

export class LobbyPeer {
  host: LobbyHost | null = null;
  guest: LobbyGuest | null = null;
  status: PeerStatus = "connecting";
  /** Why the lobby ended for this player (kicked, closed, not found…). */
  endReason: string | null = null;
  target: JoinTarget;
  listening: Listening | null = null;
  /** Why this host could not listen on any route (it can still invite with manual codes). */
  listenError: string | null = null;
  private listeners = new Set<() => void>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Called when this player became the host (after a host change) or a guest again. */
  onRoleChange: ((role: "host" | "guest") => void) | null = null;

  private constructor(private readonly o: PeerOptions, target: JoinTarget) {
    this.target = target;
  }

  get role(): "host" | "guest" {
    return this.host ? "host" : "guest";
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed(): void {
    for (const f of this.listeners) f();
  }

  /** Creates a lobby and starts accepting friends with its code. */
  static async host(o: PeerOptions): Promise<LobbyPeer> {
    const host = new LobbyHost({ runtime: o.runtime, registry: o.registry, profile: o.profile, ...(o.now ? { now: o.now } : {}), ...o.hostOptions });
    const peer = new LobbyPeer(o, { code: host.code });
    try {
      await peer.becomeHost(host);
    } catch (e) {
      // No route here (e.g. a browser without a relay): the lobby still works with manual invitations.
      peer.listenError = (e as Error).message;
      peer.adopt(host);
    }
    return peer;
  }

  /** Joins with a connection made another way (manual WebRTC invitation). */
  static joinWith(o: PeerOptions, code: string, t: import("./transport.js").Transport): LobbyPeer {
    const peer = new LobbyPeer(o, { code });
    peer.guest = peer.newGuest(code);
    peer.guest.connect(t);
    return peer;
  }

  /** Joins a lobby by code (or code@address / link). */
  static async join(o: PeerOptions, target: JoinTarget): Promise<LobbyPeer> {
    const peer = new LobbyPeer(o, target);
    peer.guest = peer.newGuest(target.code);
    const t = await o.rendezvous.dial(target); // the first attempt reports its error to the caller
    peer.guest.connect(t);
    return peer;
  }

  private newGuest(code: string, token?: string): LobbyGuest {
    const g = new LobbyGuest({ runtime: this.o.runtime, profile: this.o.profile, code, ...(token ? { token } : {}), canHost: this.o.rendezvous.canHost, ...(this.o.now ? { now: this.o.now } : {}) });
    g.on("lobby", () => {
      this.status = g.pending ? "pending" : g.connected ? "connected" : this.status;
      this.changed();
    });
    g.on("closed", () => this.lost(g));
    return g;
  }

  private async becomeHost(host: LobbyHost): Promise<void> {
    this.listening = await this.o.rendezvous.listen(host.code, host.hostKey, (c) => host.accept(c));
    host.share = this.listening.routes.map((r) => r.share);
    this.adopt(host);
  }
  private adopt(host: LobbyHost): void {
    this.host = host;
    host.onCodeChanged = (code) => void this.relisten(code);
    this.target = { code: host.code };
    this.status = "connected";
    host.subscribe(() => this.changed());
    this.changed();
  }

  private async relisten(code: string): Promise<void> {
    const host = this.host;
    if (!host) return;
    this.listening?.stop();
    if (this.listenError) return;
    this.listening = await this.o.rendezvous.listen(code, host.hostKey, (c) => host.accept(c));
    host.share = this.listening.routes.map((r) => r.share);
    this.target = { code };
    this.changed();
  }

  /** The connection to the host ended: decide between giving up, reconnecting and taking over. */
  private lost(g: LobbyGuest): void {
    if (this.stopped || this.guest !== g) return;
    const bye = g.goodbye;
    if (bye?.code && bye.code !== "moved") return this.end(bye.reason);
    if (bye?.code === "moved" && bye.to === g.you && g.backup) {
      void this.takeOver(g);
      return;
    }
    this.status = "reconnecting";
    this.changed();
    const started = Date.now();
    const delays = this.o.retryDelaysMs ?? [300, 700, 1500, 2500, 4000, 5000];
    let attempt = 0;
    const deputyGrace = this.o.deputyGraceMs ?? 3500;
    const tryAgain = async () => {
      this.retryTimer = null;
      if (this.stopped || this.guest !== g) return;
      try {
        const t = await this.o.rendezvous.dial({ ...this.target, code: g.code });
        if (this.stopped || this.guest !== g) return t.close("unused");
        g.connect(t); // the welcome (lobby event) marks the peer connected
        return;
      } catch {
        /* nobody answered */
      }
      if (g.backup && g.isDeputy && Date.now() - started >= deputyGrace) {
        if (await this.takeOver(g)) return;
      }
      if (Date.now() - started > (this.o.giveUpAfterMs ?? 180_000)) return this.end("The host is gone and the lobby could not be continued. Your game was saved.");
      this.retryTimer = setTimeout(() => void tryAgain(), delays[Math.min(attempt++, delays.length - 1)]);
    };
    this.retryTimer = setTimeout(() => void tryAgain(), bye?.code === "moved" ? 150 : delays[0]);
  }

  /** The deputy becomes the host with its backup. Fails (and keeps reconnecting) if someone else answers for the code. */
  private async takeOver(g: LobbyGuest): Promise<boolean> {
    const backup = g.backup;
    if (!backup || !g.you) return false;
    this.status = "taking-over";
    this.changed();
    let host: LobbyHost | null = null;
    try {
      host = new LobbyHost({ runtime: this.o.runtime, registry: this.o.registry, profile: this.o.profile, ...(this.o.now ? { now: this.o.now } : {}), ...this.o.hostOptions }, { backup, selfId: g.you, content: g.content });
      await this.becomeHost(host);
    } catch {
      host?.vanish();
      this.host = null;
      this.status = "reconnecting";
      this.changed();
      return false;
    }
    // Keys this player held cannot unlock their own backup (they never hold both).
    this.guest = null;
    this.onRoleChange?.("host");
    this.changed();
    return true;
  }

  /** Hands the lobby to another participant; this player stays as a guest. */
  async handOver(to: string): Promise<void> {
    const host = this.host;
    if (!host) throw new Error("Only the host can hand the lobby over");
    const token = host.myToken;
    await host.transferHost(to);
    this.listening?.stop();
    this.listening = null;
    this.host = null;
    const g = this.newGuest(host.code, token ?? undefined);
    this.guest = g;
    this.onRoleChange?.("guest");
    // Reconnect to the new host as soon as it answers.
    g.goodbye = { reason: "moved", code: "moved" };
    this.lost(g);
  }

  private end(reason: string): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.status = "ended";
    this.endReason = reason;
    this.changed();
  }

  /** Leaves (guest) or closes (host) the lobby. */
  leave(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.host?.close();
    this.guest?.leave();
    this.listening?.stop();
    this.status = "ended";
    this.changed();
  }

  /** Tests: this device disappears without a word. */
  vanish(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.host?.vanish();
    this.listening?.stop();
  }
}
