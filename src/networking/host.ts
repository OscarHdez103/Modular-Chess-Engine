/**
 * The host of a private lobby (spec §28). The host's own GameSession is the referee: guests send
 * requests, the host validates them exactly like local input, applies them and sends every
 * participant its own view. Only the host needs the content packs; guests receive the game's rule
 * snapshot as session content. Clocks are timed by each player's own device: a guest reports its
 * thinking time with each action, so latency is never charged; the host only times out a player
 * who stops answering.
 *
 * Joining: one reusable lobby code (codes.ts) — checked here, whatever route brought the
 * connection — with rate limiting, optional approval, locking, kicking (with a ban) and
 * regeneration (the old code stops working at once). Host migration: the host keeps a deputy
 * (the next participant in join order who can host) supplied with everything needed to carry on
 * (`standby`); in games with hidden information the deputy's copy is sealed and another
 * participant holds the key (seal.ts).
 */
import type { JsonObject, JsonValue } from "../core/json.js";
import type { ContentRegistry } from "../content/registry.js";
import type { RuleSnapshot } from "../content/snapshot.js";
import { resumeSession, type Runtime } from "../runtime/bootstrap.js";
import type { GameSession } from "../session/session.js";
import type { GameState } from "../state/types.js";
import { normalizeGameOptions } from "../session/options.js";
import { seatRulesFromState, shuffled, type SeatRule } from "../session/seats.js";
import { LobbyActivities } from "./activity.js";
import { hashText, NET_LIMITS, pack, randomToken, unpack } from "./codec.js";
import { newLobbyCode, secretHash } from "./codes.js";
import { parseGuestMessage, PROTOCOL_VERSION, type AutofillConfig, type ChatLine, type GuestMessage, type HostMessage, type LobbyBackup, type LobbySettings, type LobbyView, type ParticipantView, type ProfileCard, type SeatOccupant, type SeatView } from "./protocol.js";
import type { IncomingConnection } from "./rendezvous.js";
import { newSealKey, seal, unseal } from "./seal.js";
import type { Transport } from "./transport.js";
import { hasHiddenInformation, viewFor, visualVisibleTo } from "./view.js";

export interface BotAssignment {
  profile: string;
  elo?: number | "max";
  label: string;
}

/** A bot the host can put in seats (compatibility is decided by the app). */
export interface BotOffer {
  profile: string;
  label: string;
  eloMin?: number;
  eloMax?: number;
}

export interface HostOptions {
  runtime: Runtime;
  registry: ContentRegistry | null;
  profile: ProfileCard;
  lobbyName?: string;
  /** Starts bots for bot seats of a new game; returns a function that stops them. */
  attachBots?: (session: GameSession, bots: Record<string, BotAssignment>) => (() => void) | void;
  /** Bots compatible with a gamemode (autofill and random bots). */
  botOffers?: (session: GameSession) => BotOffer[];
  /** Grace before a silent remote player's clock is run out by the host (ms). */
  graceMs?: number;
  /** Monotonic time source. */
  now?: () => number;
  /** How long a lobby code admits new players (ms; reconnections always work). Default 24 h. */
  codeTtlMs?: number;
  /** Seed of the host's own random choices (tests). */
  seed?: number;
  /** Lobby access at creation (default: locked, asking the host). */
  access?: { locked: boolean; approval: boolean };
}

interface Participant {
  id: string;
  profile: ProfileCard;
  /** Reconnection token (null for participants restored from a backup: only the hash is known). */
  token: string | null;
  tokenHash: string;
  ready: boolean;
  transport: Transport | null;
  contentHash: string | null;
  latencyMs?: number;
  /** Rate limiting: message timestamps of the last second. */
  recent: number[];
  order: number;
  canHost: boolean;
  pending: boolean;
}

const LIMITS = { participants: 16, badCodesPerRemote: 5, badCodesTotal: 30, windowMs: 60_000, messagesPerSecond: 60 };

export class LobbyHost {
  readonly lobbyId: string;
  hostId: string;
  epoch: number;
  code: string;
  codeIssuedAt: number;
  hostKey: string;
  readonly participants = new Map<string, Participant>();
  seats: SeatView[] = [];
  /** Every player of the current settings with who may play it (hidden and nobody players included). */
  seatRules: SeatRule[] = [];
  settings!: LobbySettings;
  chat: ChatLine[] = [];
  results: LobbyView["results"] = [];
  phase: "lobby" | "game" = "lobby";
  session: GameSession | null = null;
  gameId: string | null = null;
  gamesPlayed = 0;
  /** New players cannot join by themselves (with approval on, they ask the host). */
  locked = true;
  /** New players wait for the host's approval. */
  approval = true;
  /** Routes friends can use (set by whoever listens; shown to participants). */
  share: string[] = [];
  readonly activity: LobbyActivities;
  /** Called after a guest's action (or a host-side timeout) changed the running game, so the host's own view can refresh. */
  remoteApplied: (() => void) | null = null;
  /** Called when the code changes (the app re-registers it on its routes). */
  onCodeChanged: ((code: string) => void) | null = null;
  /** Messages of the protocol (tests, diagnostics). */
  log: string[] = [];
  /** The game is waiting for its key holder (after a host change with hidden information). */
  awaitingKey: { gameId: string; holder: string } | null = null;

  private snapshot: RuleSnapshot | null = null;
  private content: { hash: string; text: string; chunks: string[] } | null = null;
  private seq = 0;
  private lastSig = "";
  private turn = { key: "", startedAt: 0, pausedMs: 0, disconnectedAt: null as number | null };
  private stopBots: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private readonly now: () => number;
  private seedCounter = 0;
  /** Last visual (presentation seq) sent to each participant. */
  private readonly visualSent = new Map<string, number>();
  private nextOrder = 0;
  private banned = { identities: new Set<string>(), tokenHashes: new Set<string>() };
  private failures: { remote: string; at: number }[] = [];
  private gameKey: { gameId: string; key: string; holder: string | null } | null = null;
  private sealedFor: LobbyBackup["game"] = null;
  private backupSeq = 0;
  private activityTimer: ReturnType<typeof setTimeout> | null = null;
  private rngSeed: number;
  private pendingSealed: { backup: NonNullable<LobbyBackup["game"]> } | null = null;

  constructor(private readonly o: HostOptions, restore?: { backup: LobbyBackup; selfId: string; content: Map<string, RuleSnapshot> }) {
    this.now = o.now ?? (() => (typeof globalThis.performance !== "undefined" ? performance.now() : Date.now()));
    this.rngSeed = o.seed ?? (globalThis.crypto.getRandomValues(new Uint32Array(1))[0]! || 1);
    this.activity = new LobbyActivities(this.now, this.rngSeed);
    if (restore) {
      const b = restore.backup;
      this.lobbyId = b.lobby.lobbyId;
      this.hostId = restore.selfId;
      this.epoch = b.lobby.epoch + 1;
      this.code = b.code;
      this.codeIssuedAt = Date.now();
      this.hostKey = b.hostKey;
      this.locked = b.lobby.locked;
      this.approval = b.lobby.approval;
      this.chat = b.lobby.chat.slice(-200);
      this.results = b.lobby.results;
      this.gamesPlayed = b.lobby.gamesPlayed;
      for (const id of b.banned.identities) this.banned.identities.add(id);
      for (const h of b.banned.tokenHashes) this.banned.tokenHashes.add(h);
      for (const p of b.participants) {
        this.participants.set(p.id, { id: p.id, profile: p.id === restore.selfId ? o.profile : p.profile, token: null, tokenHash: p.tokenHash, ready: p.id === restore.selfId ? true : p.ready, transport: null, contentHash: p.id === restore.selfId ? null : p.contentHash, recent: [], order: p.order, canHost: true, pending: false });
        this.nextOrder = Math.max(this.nextOrder, p.order + 1);
      }
      this.activity.import(b.lobby.activity);
      this.seats = b.lobby.seats.map((s) => ({ ...s }));
      this.settings = { ...b.lobby.settings, catalogue: this.catalogue() };
      const snap = restore.content.get(String(b.lobby.settings.contentHash));
      if (snap) this.useSnapshot(snap);
      this.seatRules = this.probeRules();
      this.system(`${o.profile.name} is now the host`);
      if (b.game && snap) this.restoreGame(b.game, snap);
    } else {
      this.lobbyId = randomToken(6);
      if (o.access) {
        this.locked = o.access.locked;
        this.approval = o.access.approval;
      }
      this.epoch = 1;
      this.code = newLobbyCode();
      this.codeIssuedAt = Date.now();
      this.hostKey = randomToken(16);
      const me = this.addParticipant(o.profile, true);
      this.hostId = me.id;
      me.ready = true;
      const reg = o.registry;
      const first = reg ? (reg.list("gamemode").find((e) => e.id === "standard:gamemode/classic" && e.status === "valid")?.id ?? reg.list("gamemode").find((e) => e.status === "valid")?.id) : undefined;
      if (!first) throw new Error("No playable gamemode is installed");
      this.configure({ gamemode: first });
    }
    this.timer = setInterval(() => this.tickTimers(), 250);
  }

  /** The host's own participant id. */
  get me(): string {
    return this.hostId;
  }
  /** The host's own reconnection token (to rejoin as a guest after handing the lobby over). */
  get myToken(): string | null {
    return this.participants.get(this.hostId)?.token ?? null;
  }

  // ---------------------------------------------------------------- lobby state ----

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private notify(): void {
    for (const f of this.listeners) f();
  }
  private changed(): void {
    this.notify();
    for (const p of this.participants.values()) if (p.id !== this.hostId && !p.pending) this.send(p, { type: "lobby", lobby: this.view(p.id) });
    this.sendStandby();
  }

  /** Participants who could take over, in order (connected, able to host, not the host). */
  succession(): string[] {
    return [...this.participants.values()].filter((p) => p.id !== this.hostId && !p.pending && p.canHost && p.transport?.open).sort((a, b) => a.order - b.order).map((p) => p.id);
  }

  view(forId: string = this.hostId): LobbyView {
    const participants: ParticipantView[] = [...this.participants.values()]
      .filter((p) => !p.pending || forId === this.hostId)
      .sort((a, b) => a.order - b.order)
      .map((p) => ({
        id: p.id,
        profile: p.profile,
        ready: p.ready,
        connected: p.id === this.hostId || !!p.transport?.open,
        host: p.id === this.hostId,
        seats: this.seatsOf(p.id),
        order: p.order,
        canHost: p.canHost,
        ...(p.pending ? { pending: true } : {}),
        ...(p.latencyMs !== undefined ? { latencyMs: Math.round(p.latencyMs) } : {}),
        content: p.id === this.hostId || p.contentHash === this.content?.hash ? "ready" : "syncing",
      }));
    const me = this.participants.get(this.hostId);
    return {
      lobbyId: this.lobbyId,
      name: this.o.lobbyName ?? `${me?.profile.name ?? "Host"}'s lobby`,
      hostId: this.hostId,
      code: this.code,
      share: this.share,
      locked: this.locked,
      approval: this.approval,
      succession: this.succession(),
      epoch: this.epoch,
      activity: this.activity.view(),
      participants,
      seats: this.seats,
      settings: this.settings,
      phase: this.phase,
      gameId: this.gameId,
      gamesPlayed: this.gamesPlayed,
      chat: this.chat.slice(-60),
      results: this.results.slice(-20),
    };
  }

  private catalogue(): LobbySettings["catalogue"] {
    const reg = this.o.registry;
    if (!reg) return [];
    return reg
      .list("gamemode")
      .filter((e) => e.status === "valid")
      .map((e) => ({ id: e.id, name: String(e.raw.name ?? e.id), description: String(e.raw.description ?? "").slice(0, 300) }));
  }

  private useSnapshot(snap: RuleSnapshot): void {
    this.snapshot = snap;
    const text = JSON.stringify(snap);
    if (text.length > NET_LIMITS.payloadBytes) throw new Error("This gamemode's content is too large to share");
    const hash = hashText(text);
    if (this.content?.hash === hash) return;
    const packed = pack(snap);
    const chunks: string[] = [];
    for (let i = 0; i < packed.length; i += NET_LIMITS.chunkChars) chunks.push(packed.slice(i, i + NET_LIMITS.chunkChars));
    this.content = { hash, text, chunks };
  }

  private probe(): GameSession {
    const st = this.settings;
    return this.o.runtime.createSession(st.gamemode, { startingBoard: st.startingBoard, seed: "probe", start: false, ...(this.snapshot ? { snapshot: this.snapshot } : {}) } as never);
  }
  private probeRules(): SeatRule[] {
    if (!this.snapshot) return [];
    const p = this.probe();
    return seatRulesFromState(p.state as never, (id) => p.world.def(id) as JsonObject | null);
  }

  /**
   * Changes what will be played (host, between games): gamemode, starting board, clock,
   * parameters, game options, bot autofill.
   */
  configure(c: { gamemode?: string; startingBoard?: string; clock?: string | null; params?: Record<string, unknown>; options?: Partial<LobbySettings["options"]>; autofill?: Partial<AutofillConfig>; shuffleEachGame?: boolean }): void {
    if (this.phase === "game") throw new Error("Finish or leave the game first");
    const reg = this.o.registry;
    const gm = c.gamemode ?? this.settings?.gamemode;
    const changingMode = !!c.gamemode && c.gamemode !== this.settings?.gamemode;
    let gdef = (reg?.get(gm) as JsonObject | undefined) ?? undefined;
    let snap: RuleSnapshot | null = null;
    if (gdef && (changingMode || !this.snapshot || c.startingBoard)) {
      const r = this.o.runtime.content.snapshot([gm], { extensions: [] }); // extension additions apply; options are local-only
      if ("diagnostics" in r) throw new Error(`Cannot use "${gm}": ${r.diagnostics.map((d) => d.message).join("; ")}`);
      snap = r.snapshot;
    } else if (this.snapshot?.definitions[gm]) {
      snap = this.snapshot;
      gdef = this.snapshot.definitions[gm] as JsonObject;
    }
    if (!gdef || !snap) throw new Error(`Unknown gamemode ${gm}`);
    // The snapshot's gamemode includes extension additions (extra clocks, boards).
    if (snap.definitions[gm]) gdef = snap.definitions[gm] as JsonObject;
    const boards = (gdef.startingBoards as string[] | undefined) ?? [];
    const sb = c.startingBoard && boards.includes(c.startingBoard) ? c.startingBoard : changingMode ? boards[0]! : (this.settings?.startingBoard ?? boards[0]!);
    const clocks = (gdef.clocks as string[] | undefined) ?? [];
    const clock = c.clock !== undefined ? c.clock : changingMode ? ((gdef.defaultClock as string | null | undefined) ?? clocks[0] ?? null) : (this.settings?.clock ?? null);
    const params = c.params ?? (changingMode ? {} : (this.settings?.params ?? {}));
    this.useSnapshot(snap);
    const clockDef = clock ? (snap.definitions[clock] as JsonObject | undefined) : undefined;
    const sbDef = snap.definitions[sb] as JsonObject | undefined;
    const prev = this.settings;
    this.settings = {
      gamemode: gm,
      gamemodeName: String(gdef.name ?? gm),
      gamemodeDescription: String(gdef.description ?? ""),
      startingBoard: sb,
      startingBoardName: String(sbDef?.name ?? sb),
      clock,
      clockName: clockDef ? String(clockDef.name ?? clock) : "No clock",
      params,
      contentHash: this.content!.hash,
      catalogue: prev?.catalogue ?? this.catalogue(),
      options: { ...normalizeGameOptions({ ...(prev?.options ?? {}), ...(c.options ?? {}) }), takebacks: false },
      autofill: { ...(prev?.autofill ?? { mode: "off", profile: "" }), ...(c.autofill ?? {}) } as AutofillConfig,
      shuffleEachGame: c.shuffleEachGame ?? prev?.shuffleEachGame ?? false,
    };
    // Seats: only players someone must play (nobody-controlled and hidden players never get a seat).
    this.seatRules = this.probeRules();
    const prevSeats = new Map(this.seats.map((s) => [s.player, s]));
    this.seats = this.seatRules
      .filter((r) => r.required)
      .map((r) => {
        const old = prevSeats.get(r.player);
        let occ = old?.occupant ?? null;
        if (occ?.kind === "human" && !r.human) occ = null;
        if (occ?.kind === "bot" && !r.bot) occ = null;
        return { player: r.player, name: r.name, color: r.color, team: r.team, occupant: occ, locked: old?.locked ?? false, human: r.human, bot: r.bot };
      });
    if (changingMode || c.startingBoard || c.clock !== undefined || c.params || c.options) for (const p of this.participants.values()) if (p.id !== this.hostId) p.ready = false;
    for (const p of this.participants.values()) this.sendContent(p);
    this.changed();
  }

  /** Puts a participant, a bot or nobody in a seat (host). */
  assignSeat(player: string, occupant: SeatOccupant): void {
    const seat = this.seats.find((s) => s.player === player);
    if (!seat) throw new Error(`No seat ${player}`);
    if (this.phase === "game") throw new Error("Seats change between games");
    if (occupant?.kind === "human" && seat.human === false) throw new Error(`${seat.name} cannot be played by a person`);
    if (occupant?.kind === "bot" && seat.bot === false) throw new Error(`${seat.name} cannot be played by a bot`);
    seat.occupant = occupant;
    this.changed();
  }

  /** A participant (host included) takes a free seat or leaves theirs (null). */
  claimSeat(participant: string, seatId: string | null): void {
    if (this.phase === "game") throw new Error("Seats change between games");
    if (seatId) {
      const seat = this.seats.find((x) => x.player === seatId);
      if (!seat) throw new Error("No such seat");
      if (seat.human === false) throw new Error("That seat is not for a person");
      if (seat.occupant && !(seat.occupant.kind === "human" && seat.occupant.participant === participant)) throw new Error("That seat is taken");
    }
    for (const s of this.seats) if (s.occupant?.kind === "human" && s.occupant.participant === participant) s.occupant = null;
    if (seatId) this.seats.find((x) => x.player === seatId)!.occupant = { kind: "human", participant };
    const p = this.participants.get(participant);
    if (p && participant !== this.hostId) p.ready = false;
    this.changed();
  }

  lockSeat(player: string, locked: boolean): void {
    const s = this.seats.find((x) => x.player === player);
    if (!s) return;
    s.locked = locked;
    this.changed();
  }

  private random(n: number): number {
    this.rngSeed ^= this.rngSeed << 13;
    this.rngSeed ^= this.rngSeed >>> 17;
    this.rngSeed ^= this.rngSeed << 5;
    return (this.rngSeed >>> 0) % Math.max(1, n);
  }

  /**
   * Random seats: `who` = everyone eligible in the lobby, the participants already seated, or the
   * given ids. Locked seats keep their occupant. With more people than seats the rest watch; with
   * fewer, open seats stay empty (bots fill them if autofill is on).
   */
  shuffleSeats(who: "everyone" | "seated" | string[] = "seated", o: { keepReady?: boolean } = {}): void {
    if (this.phase === "game") throw new Error("Seats change between games");
    const present = [...this.participants.values()].filter((p) => !p.pending && (p.id === this.hostId || p.transport?.open)).map((p) => p.id);
    const lockedPeople = new Set(this.seats.filter((s) => s.locked && s.occupant?.kind === "human").map((s) => (s.occupant as { participant: string }).participant));
    const pool = (who === "everyone" ? present : who === "seated" ? present.filter((id) => this.seatsOf(id).length) : who.filter((id) => present.includes(id))).filter((id) => !lockedPeople.has(id));
    const inPool = (o: SeatOccupant) => o?.kind === "human" && (pool.includes(o.participant) || !present.includes(o.participant));
    const open = this.seats.filter((s) => !s.locked && s.human !== false && (!s.occupant || inPool(s.occupant)));
    // More people than free seats: bots in unlocked seats make room.
    if (pool.length > open.length) open.push(...this.seats.filter((s) => !s.locked && s.human !== false && s.occupant?.kind === "bot").slice(0, pool.length - open.length));
    const people = shuffled(pool, this.random(2 ** 31) + 1);
    const seats = shuffled(open, this.random(2 ** 31) + 1);
    for (const s of open) if (s.occupant?.kind === "human") s.occupant = null;
    seats.forEach((s, i) => {
      if (people[i]) s.occupant = { kind: "human", participant: people[i]! };
    });
    if (!o.keepReady) for (const p of this.participants.values()) if (p.id !== this.hostId) p.ready = false;
    this.system("Seats were shuffled");
    this.changed();
  }

  /** Exchanges who plays which side among the unlocked seats (rematch with colours swapped). */
  rotateSeats(): void {
    if (this.phase === "game") return;
    const free = this.seats.filter((s) => !s.locked);
    if (free.length < 2) return;
    const occ = free.map((s) => s.occupant);
    occ.unshift(occ.pop()!);
    free.forEach((s, i) => {
      const o2 = occ[i]!;
      // Keep eligibility: a bot never moves to a person-only seat and vice versa.
      if ((o2?.kind === "bot" && s.bot === false) || (o2?.kind === "human" && s.human === false)) return;
      s.occupant = o2;
    });
    this.changed();
  }

  /** Puts bots into empty seats now (autofill settings, or the given bot). */
  fillBots(bot?: BotAssignment): number {
    let n = 0;
    for (const s of this.seats) {
      if (s.occupant || s.bot === false) continue;
      const b = bot ?? this.autofillBot();
      if (!b) break;
      s.occupant = { kind: "bot", profile: b.profile, label: b.label, ...(b.elo !== undefined ? { elo: b.elo } : {}) };
      n++;
    }
    if (n) this.changed();
    return n;
  }

  /** Removes every bot from the seats. */
  clearBots(): void {
    for (const s of this.seats) if (s.occupant?.kind === "bot") s.occupant = null;
    this.changed();
  }

  private autofillBot(): BotAssignment | null {
    const a = this.settings.autofill;
    const offers = this.botOffers();
    if (!offers.length) return null;
    if (a.mode === "random") {
      const o = offers[this.random(offers.length)]!;
      const lo = Math.max(o.eloMin ?? 0, a.eloMin ?? o.eloMin ?? 0);
      const hi = Math.min(o.eloMax ?? 3000, a.eloMax ?? o.eloMax ?? 3000);
      const elo = o.eloMin !== undefined && hi >= lo ? Math.round((lo + this.random(Math.max(1, hi - lo))) / 50) * 50 : undefined;
      return { profile: o.profile, label: o.label, ...(elo !== undefined ? { elo } : {}) };
    }
    const o = offers.find((x) => x.profile === a.profile) ?? offers[0]!;
    return { profile: o.profile, label: o.label, ...(a.elo !== undefined ? { elo: a.elo } : {}) };
  }

  botOffers(): BotOffer[] {
    if (!this.o.botOffers || !this.snapshot) return [];
    try {
      return this.o.botOffers(this.probe());
    } catch {
      return [];
    }
  }

  setReady(id: string, ready: boolean): void {
    const p = this.participants.get(id);
    if (!p) return;
    p.ready = ready;
    this.changed();
  }
  /** Compatibility with older callers. */
  setHostReady(ready: boolean): void {
    this.setReady(this.hostId, ready);
  }

  /** Updates the host's own public profile. */
  setProfile(profile: ProfileCard): void {
    const me = this.participants.get(this.hostId);
    if (!me) return;
    me.profile = profile;
    this.activity.rename(me.id, profile.name);
    this.changed();
  }

  say(text: string, from = this.hostId): void {
    const p = this.participants.get(from);
    const line: ChatLine = { from, name: p?.profile.name ?? "?", text: text.slice(0, NET_LIMITS.chatChars), at: Date.now() };
    this.chat.push(line);
    if (this.chat.length > 200) this.chat.splice(0, this.chat.length - 200);
    this.broadcast({ type: "chat", line });
    this.notify();
  }
  /** Empties the chat for everyone. */
  clearChat(): void {
    this.chat = [];
    this.system("The host cleared the chat");
    this.changed();
  }

  private system(text: string): void {
    const line: ChatLine = { from: "", name: "", text, at: Date.now(), system: true };
    this.chat.push(line);
    if (this.chat.length > 200) this.chat.splice(0, this.chat.length - 200);
    this.broadcast({ type: "chat", line });
  }

  /** The shared lobby activity (host's own moves). */
  play(op: Parameters<LobbyActivities["apply"]>[2], from = this.hostId): void {
    const p = this.participants.get(from);
    if (this.activity.apply(from, p?.profile.name ?? "?", op, from === this.hostId)) this.activityChanged();
  }
  private activityChanged(): void {
    this.notify();
    if (this.activityTimer) return;
    this.activityTimer = setTimeout(() => {
      this.activityTimer = null;
      this.broadcast({ type: "activity", activity: this.activity.view() });
      this.notify();
    }, 25);
  }

  // ---------------------------------------------------------------- access ----

  /** A new code: the old one stops admitting anyone immediately (reconnections keep working). */
  regenerateCode(): string {
    this.code = newLobbyCode();
    this.codeIssuedAt = Date.now();
    this.system("The host made a new lobby code");
    this.onCodeChanged?.(this.code);
    this.changed();
    return this.code;
  }
  setLocked(locked: boolean): void {
    this.locked = locked;
    this.system(locked ? (this.approval ? "The lobby is locked: new players must ask the host" : "The lobby is locked: nobody new can join") : "The lobby is open: anyone with the code can join");
    this.changed();
  }
  setApproval(on: boolean): void {
    this.approval = on;
    this.changed();
  }
  admit(id: string): void {
    const p = this.participants.get(id);
    if (!p?.pending) return;
    p.pending = false;
    this.welcome(p, false);
  }
  reject(id: string): void {
    const p = this.participants.get(id);
    if (!p?.pending) return;
    this.send(p, { type: "bye", reason: "The host did not let you in", code: "refused" });
    p.transport?.close("refused");
    this.participants.delete(id);
    this.notify();
  }

  /** Removes a participant; they cannot come back with this lobby's credentials (banned by identity and token). */
  kick(id: string, ban = true): void {
    const p = this.participants.get(id);
    if (!p || id === this.hostId) return;
    if (ban) {
      this.banned.tokenHashes.add(p.tokenHash);
      if (p.profile.id) this.banned.identities.add(p.profile.id);
    }
    this.send(p, { type: "bye", reason: "Removed by the host", code: "kicked" });
    p.transport?.close("kicked");
    for (const s of this.seats) if (s.occupant?.kind === "human" && s.occupant.participant === id) s.occupant = null;
    this.activity.apply(id, p.profile.name, { op: "leave" });
    this.participants.delete(id);
    this.system(`${p.profile.name} was removed`);
    this.changed();
  }

  /** Why the game cannot start yet (empty = it can). */
  startProblems(): string[] {
    const out: string[] = [];
    const autofill = this.settings.autofill.mode !== "off" && this.botOffers().length > 0;
    for (const s of this.seats) if (!s.occupant && !(autofill && s.bot !== false)) out.push(`${s.name} has no player`);
    for (const p of this.participants.values()) {
      const seated = this.seatsOf(p.id).length > 0;
      if (!seated || p.id === this.hostId) continue;
      if (!p.transport?.open) out.push(`${p.profile.name} is not connected`);
      else if (p.contentHash !== this.content?.hash) out.push(`${p.profile.name} is still receiving the game's content`);
      else if (!p.ready) out.push(`${p.profile.name} is not ready`);
    }
    if (this.awaitingKey) out.push("The interrupted game is waiting to be restored");
    return out;
  }

  // ---------------------------------------------------------------- games ----

  startGame(opts: { force?: boolean; seed?: string } = {}): GameSession {
    if (this.phase === "game") throw new Error("A game is running");
    // Seated players stay ready: they agreed to play, whichever side they get.
    if (this.settings.shuffleEachGame) this.shuffleSeats("seated", { keepReady: true });
    if (this.settings.autofill.mode !== "off") this.fillBots();
    const problems = this.startProblems();
    if (problems.length && !opts.force) throw new Error(problems.join("; "));
    if (problems.some((p) => p.includes("has no player"))) throw new Error(problems.join("; "));
    const st = this.settings;
    const seed = opts.seed ?? `${randomToken(6)}-${++this.seedCounter}`;
    const session = this.o.runtime.createSession(st.gamemode, { startingBoard: st.startingBoard, seed, params: st.params as Record<string, JsonValue>, options: { ...st.options, takebacks: false }, ...(this.snapshot ? { snapshot: this.snapshot } : {}), ...(st.clock ? { clock: st.clock } : { clock: null }) } as never);
    // Seat names: the people and bots playing them.
    session.writer.transaction(() => {
      for (const s of this.seats) {
        const name = s.occupant?.kind === "human" ? this.participants.get(s.occupant.participant)?.profile.name : s.occupant?.kind === "bot" ? s.occupant.label : undefined;
        if (name && session.state.players[s.player]) session.writer.set(session.state.players[s.player]!, "name", name);
      }
    });
    session.writer.commit();
    this.gameId = `g${++this.gamesPlayed}-${randomToken(3)}`;
    this.begin(session);
    this.system(`Game ${this.gamesPlayed} started: ${st.gamemodeName}`);
    for (const p of this.participants.values()) if (p.id !== this.hostId) p.ready = false;
    if (hasHiddenInformation(session)) void this.newGameKey();
    this.publish(true);
    this.changed();
    return session;
  }

  /** Common start of a new or restored game. */
  private begin(session: GameSession): void {
    this.session = session;
    this.phase = "game";
    this.lastSig = "";
    this.activity.setPaused(true);
    // Remote players' clocks are timed by their own devices.
    const remote = () => new Set(this.seats.filter((s) => s.occupant?.kind === "human" && s.occupant.participant !== this.hostId).map((s) => s.player));
    session.clocks.externalTiming = (key) => [...remote()].some((p) => session.clocks.keyOf(p) === key);
    session.writer.onCommit = () => queueMicrotask(() => this.publish());
    const bots: Record<string, BotAssignment> = {};
    for (const s of this.seats) if (s.occupant?.kind === "bot") bots[s.player] = { profile: s.occupant.profile, ...(s.occupant.elo !== undefined ? { elo: s.occupant.elo } : {}), label: s.occupant.label };
    this.stopBots?.();
    this.stopBots = (Object.keys(bots).length && this.o.attachBots?.(session, bots)) || null;
  }

  private async newGameKey(): Promise<void> {
    if (!this.gameId) return;
    const gameId = this.gameId;
    const key = await newSealKey();
    if (this.gameId !== gameId) return;
    this.gameKey = { gameId, key, holder: null };
    this.sendStandby();
  }

  /** Ends the current game (if running) and returns everyone to the lobby. */
  backToLobby(): void {
    if (this.session && this.gameId && this.phase === "game") {
      const r = this.session.state.result;
      this.results.push({ gameId: this.gameId, gamemodeName: this.settings.gamemodeName, summary: r ? describeResult(this.session) : "Abandoned" });
      this.session.writer.onCommit = null;
    }
    this.endGame();
    this.changed();
  }

  private endGame(): void {
    this.stopBots?.();
    this.stopBots = null;
    this.phase = "lobby";
    this.gameKey = null;
    this.awaitingKey = null;
    this.activity.setPaused(false);
  }

  /** Plays the same settings again: seats swapped, shuffled, or as they are. */
  rematch(mode: boolean | "swap" | "shuffle" | "same" = "swap"): GameSession {
    if (this.phase === "game") this.backToLobby();
    const m = mode === true ? "swap" : mode === false ? "same" : mode;
    if (m === "swap") this.rotateSeats();
    if (m === "shuffle") this.shuffleSeats("seated", { keepReady: true });
    return this.startGame({ force: true });
  }

  /** Seats a participant plays. */
  seatsOf(participant: string): string[] {
    return this.seats.filter((s) => s.occupant?.kind === "human" && s.occupant.participant === participant).map((s) => s.player);
  }
  /** Players the host's own device plays: its seats plus hidden controllable players (no one else can). */
  localSeats(): string[] {
    return [...this.seatsOf(this.hostId), ...this.seatRules.filter((r) => r.hidden && r.controller !== "automation").map((r) => r.player)];
  }

  /** Sends the position to everyone when something visible changed (or `force`). */
  private publish(force = false): void {
    const s = this.session;
    if (!s || !this.gameId || this.phase !== "game") return;
    const c = s.state.control;
    const sig = JSON.stringify([s.state.history.actions.length, s.state.result, (c.pendingChoice as { id?: string } | null)?.id ?? null, c.machine.drawOffer ?? null, c.currentPlayer, c.turnNumber, c.ply]);
    if (!force && sig === this.lastSig) return;
    this.lastSig = sig;
    this.seq++;
    const turnKey = `${c.turnNumber}|${c.currentPlayer}`;
    if (turnKey !== this.turn.key) this.turn = { key: turnKey, startedAt: this.now(), pausedMs: 0, disconnectedAt: null };
    // Remote players' clocks are timed on their devices; this device shows them ticking from the turn's start.
    const elapsed = this.elapsedThisTurn();
    s.clocks.showTurnStart(c.currentPlayer ?? null, elapsed);
    for (const p of this.participants.values()) if (p.id !== this.hostId && !p.pending) this.sendGame(p, elapsed);
    this.notify();
    this.sendStandby();
    if (s.state.result) {
      this.system(`Game over: ${describeResult(s)}`);
      this.results.push({ gameId: this.gameId, gamemodeName: this.settings.gamemodeName, summary: describeResult(s) });
      s.writer.onCommit = null;
      this.endGame();
      this.changed();
    }
  }

  private sendGame(p: Participant, turnElapsedMs: number, reason?: string): void {
    const s = this.session;
    if (!s || !this.gameId || !p.transport?.open || !this.content) return;
    // Visuals of the game since this participant's last update, only those they may see.
    const seats = this.seatsOf(p.id);
    const from = this.visualSent.get(p.id) ?? 0;
    const fresh = s.presentationLog.filter((x) => x.kind === "visual" && (x.seq ?? 0) > from);
    this.visualSent.set(p.id, s.presentationSeq);
    const viewers = seats.length ? seats : [null];
    const visuals = fresh.filter((x) => viewers.some((v) => visualVisibleTo(s, x.data, v))).slice(-12);
    this.send(p, { type: "game", gameId: this.gameId, contentHash: this.content.hash, gamemode: this.settings.gamemode, startingBoard: this.settings.startingBoard, seq: this.seq, state: pack(viewFor(s, seats)), turnElapsedMs: Math.max(0, Math.round(turnElapsedMs)), ...(reason ? { reason } : {}), ...(visuals.length && !reason ? { visuals } : {}) });
  }

  private tickTimers(): void {
    this.watchClocks();
    if (this.activity.advance()) this.activityChanged();
  }

  /** Host-side safety net: a remote player who stops answering runs out of time. */
  private watchClocks(): void {
    const s = this.session;
    if (!s || this.phase !== "game" || s.state.result || !s.clocks.enabled()) return;
    const player = s.state.control.currentPlayer;
    if (!player) return;
    const seat = this.seats.find((x) => x.player === player);
    if (seat?.occupant?.kind !== "human" || seat.occupant.participant === this.hostId) return;
    const who = this.participants.get(seat.occupant.participant);
    const now = this.now();
    const pauseOnDisconnect = !!((s.world.def(String((s.state.clocks._meta as { definition?: string } | undefined)?.definition ?? "")) as { pauseDuring?: { disconnection?: boolean } } | null)?.pauseDuring?.disconnection);
    const offline = !who?.transport?.open;
    if (pauseOnDisconnect) {
      if (offline && this.turn.disconnectedAt === null) this.turn.disconnectedAt = now;
      if (!offline && this.turn.disconnectedAt !== null) {
        this.turn.pausedMs += now - this.turn.disconnectedAt;
        this.turn.disconnectedAt = null;
      }
    }
    const elapsed = this.elapsedThisTurn();
    const e = s.clocks.entry(player);
    if (!e || e.flagged) return;
    if (elapsed > e.remainingMs + (this.o.graceMs ?? 3000)) {
      this.log.push(`timeout ${player} after ${Math.round(elapsed)} ms (no answer)`);
      s.chargeClock(player, elapsed);
      this.remoteApplied?.();
    }
  }

  private elapsedThisTurn(): number {
    const now = this.now();
    const paused = this.turn.pausedMs + (this.turn.disconnectedAt !== null ? now - this.turn.disconnectedAt : 0);
    return Math.max(0, now - this.turn.startedAt - paused);
  }

  // ---------------------------------------------------------------- migration ----

  /** Everything the deputy needs (the game sealed when it hides information). */
  async backup(): Promise<LobbyBackup> {
    const lobby = this.view(this.hostId);
    delete lobby.share;
    const b: LobbyBackup = {
      lobby: { ...lobby, settings: { ...lobby.settings, catalogue: [] } },
      hostKey: this.hostKey,
      code: this.code,
      codeIssuedAt: this.codeIssuedAt,
      participants: [...this.participants.values()].filter((p) => !p.pending).map((p) => ({ id: p.id, profile: p.profile, tokenHash: p.tokenHash, ready: p.ready, order: p.order, contentHash: p.contentHash })),
      banned: { identities: [...this.banned.identities], tokenHashes: [...this.banned.tokenHashes] },
      game: null,
    };
    const s = this.session;
    if (s && this.gameId && this.phase === "game" && this.content) {
      const base = { gameId: this.gameId, contentHash: this.content.hash, gamemode: this.settings.gamemode, startingBoard: this.settings.startingBoard, seq: this.seq };
      const packed = pack(s.state);
      if (!hasHiddenInformation(s)) b.game = { ...base, state: packed };
      else if (this.gameKey?.gameId === this.gameId && this.gameKey.holder) b.game = { ...base, sealed: await seal(packed, this.gameKey.key), keyHolder: this.gameKey.holder };
      else if (this.awaitingKey && this.sealedFor) b.game = this.sealedFor;
    } else if (this.awaitingKey && this.sealedFor) b.game = this.sealedFor;
    return b;
  }

  /** Keeps the deputy (and the key holder) up to date. */
  private sendStandby(): void {
    const order = this.succession();
    const deputy = order[0] ? this.participants.get(order[0]) : undefined;
    if (!deputy) return;
    // The key goes to someone other than the deputy.
    if (this.gameKey && this.gameKey.holder !== (order[1] ?? null)) {
      const holder = order[1] ? this.participants.get(order[1]) : undefined;
      this.gameKey.holder = holder?.id ?? null;
      if (holder) this.send(holder, { type: "key", gameId: this.gameKey.gameId, key: this.gameKey.key });
    }
    const n = ++this.backupSeq;
    void this.backup().then((backup) => {
      if (n !== this.backupSeq) return; // a newer one is on its way
      if (deputy.transport?.open) this.send(deputy, { type: "standby", backup });
    });
  }

  /** Hands the lobby to another participant (they take over; everyone reconnects to them). */
  async transferHost(to: string): Promise<void> {
    const p = this.participants.get(to);
    if (!p || !p.transport?.open || !p.canHost) throw new Error("That player cannot host");
    // The new host must be the deputy: put them first.
    p.order = -1 - this.nextOrder;
    this.sendStandby();
    const backup = await this.backup();
    this.send(p, { type: "standby", backup });
    for (const x of this.participants.values()) if (x.id !== this.hostId) this.send(x, { type: "bye", reason: `${p.profile.name} is the new host`, code: "moved", to });
    this.shutdown();
  }

  private restoreGame(g: NonNullable<LobbyBackup["game"]>, snap: RuleSnapshot): void {
    this.gameId = g.gameId;
    this.seq = g.seq;
    this.sealedFor = g;
    if (g.state) {
      this.resume(unpack<GameState>(g.state), snap);
      return;
    }
    if (g.sealed && g.keyHolder) {
      this.awaitingKey = { gameId: g.gameId, holder: g.keyHolder };
      this.phase = "game";
      this.system("The game will continue when everyone is back");
    }
  }

  /** The key holder came back: unlock and continue the game. */
  private async unlock(gameId: string, key: string): Promise<void> {
    const g = this.sealedFor;
    if (!this.awaitingKey || !g?.sealed || g.gameId !== gameId || !this.snapshot) return;
    try {
      const text = await unseal(g.sealed, key);
      this.awaitingKey = null;
      this.gameKey = { gameId, key, holder: null };
      this.resume(unpack<GameState>(text), this.snapshot);
      this.changed();
    } catch {
      this.log.push("key did not open the backup");
    }
  }

  private resume(state: GameState, snap: RuleSnapshot): void {
    const session = resumeSession(this.o.runtime, snap, this.settings.gamemode, this.settings.startingBoard, state);
    // The time spent switching hosts is not charged to anyone.
    session.rebaseClocks();
    this.begin(session);
    this.system("The game continues");
    this.publish(true);
  }

  // ---------------------------------------------------------------- connections ----

  /** Takes a new connection (any route). */
  accept(c: IncomingConnection | Transport): void {
    const conn: IncomingConnection = "transport" in c ? c : { transport: c, remote: "direct" };
    const t = conn.transport;
    let who: Participant | null = null;
    t.onMessage((text) => {
      const m = parseGuestMessage(text);
      if (!m) return;
      if (!who) {
        if (m.type !== "hello") return;
        who = this.hello(conn, m);
        return;
      }
      if (who.transport !== t) return;
      const now = Date.now();
      who.recent = who.recent.filter((x) => now - x < 1000);
      who.recent.push(now);
      if (who.recent.length > LIMITS.messagesPerSecond) return; // flooding: ignored
      if (who.pending && m.type !== "leave" && m.type !== "ping") return;
      try {
        this.handle(who, m);
      } catch (e) {
        this.send(who, { type: "error", message: (e as Error).message });
      }
    });
    t.onClose(() => {
      if (who && who.transport === t) {
        who.transport = null;
        if (who.pending) {
          this.participants.delete(who.id);
          this.notify();
          return;
        }
        this.system(`${who.profile.name} disconnected`);
        for (const p of this.seatsOf(who.id)) this.session?.setPlayerConnected(p, false);
        this.changed();
      }
    });
  }

  private refuseConn(t: Transport, reason: string, code: NonNullable<Extract<HostMessage, { type: "bye" }>["code"]>): null {
    try {
      t.send(JSON.stringify({ type: "bye", reason, code } satisfies HostMessage));
    } catch {
      /* closed */
    }
    t.close(code);
    return null;
  }

  private tooManyFailures(remote: string): boolean {
    const now = Date.now();
    this.failures = this.failures.filter((f) => now - f.at < LIMITS.windowMs);
    return this.failures.filter((f) => f.remote === remote).length >= LIMITS.badCodesPerRemote || this.failures.length >= LIMITS.badCodesTotal;
  }

  private hello(conn: IncomingConnection, m: Extract<GuestMessage, { type: "hello" }>): Participant | null {
    const t = conn.transport;
    if (m.v !== PROTOCOL_VERSION) return this.refuseConn(t, "Different app version", "version");
    if (m.epoch !== undefined && m.epoch > this.epoch) return this.refuseConn(t, "This lobby has a newer host", "stale");
    const hash = m.token ? secretHash(m.token) : null;
    if (hash && this.banned.tokenHashes.has(hash)) return this.refuseConn(t, "You were removed from this lobby", "kicked");
    if (m.profile.id && this.banned.identities.has(m.profile.id)) return this.refuseConn(t, "You were removed from this lobby", "kicked");
    let p = hash ? [...this.participants.values()].find((x) => x.tokenHash === hash && x.id !== this.hostId) : undefined;
    if (p) {
      // Reconnection (also after a host change): the token is enough, whatever the code is now.
      p.transport?.close("replaced");
      p.transport = t;
      p.profile = m.profile;
      p.canHost = m.canHost !== false;
      if (!p.token) p.token = m.token!;
      this.welcome(p, true);
      return p;
    }
    if (this.tooManyFailures(conn.remote)) return this.refuseConn(t, "Too many attempts; try again in a minute", "refused");
    const expired = Date.now() - this.codeIssuedAt > (this.o.codeTtlMs ?? 24 * 3600_000);
    if (m.code !== this.code || expired) {
      this.failures.push({ remote: conn.remote, at: Date.now() });
      return this.refuseConn(t, expired && m.code === this.code ? "This lobby code has expired; ask the host for the new one" : "Wrong lobby code", expired ? "expired" : "refused");
    }
    // Locked: nobody gets in by themselves — with "ask me" they knock, otherwise they are turned away.
    if (this.locked && !this.approval) return this.refuseConn(t, "The lobby is locked", "locked");
    if (this.participants.size >= LIMITS.participants) return this.refuseConn(t, "The lobby is full", "full");
    if ([...this.participants.values()].filter((x) => x.pending).length >= 8) return this.refuseConn(t, "Too many people are waiting; try again later", "full");
    p = this.addParticipant(m.profile, false, t);
    p.canHost = m.canHost !== false;
    if (this.approval) {
      p.pending = true;
      this.send(p, { type: "pending" });
      this.system(`${p.profile.name} is waiting to be let in`);
      this.notify();
      return p;
    }
    this.welcome(p, false);
    return p;
  }

  private addParticipant(profile: ProfileCard, self: boolean, t: Transport | null = null): Participant {
    const token = randomToken(16);
    const p: Participant = { id: `p${randomToken(4)}`, profile, token, tokenHash: secretHash(token), ready: false, transport: t, contentHash: null, recent: [], order: this.nextOrder++, canHost: true, pending: false };
    this.participants.set(p.id, p);
    void self;
    return p;
  }

  private welcome(p: Participant, back: boolean): void {
    this.send(p, { type: "welcome", you: p.id, token: p.token!, lobby: this.view(p.id) });
    this.system(`${p.profile.name} ${back ? "reconnected" : "joined"}`);
    this.sendContent(p);
    if (back) for (const s of this.seatsOf(p.id)) this.session?.setPlayerConnected(s, true);
    if (this.phase === "game" && this.session) {
      // Reconnection: the current position, with the time already spent on this turn.
      const mine = this.seatsOf(p.id).includes(String(this.session.state.control.currentPlayer));
      this.sendGame(p, mine ? this.elapsedThisTurn() : 0, back ? "reconnected" : undefined);
    }
    this.send(p, { type: "activity", activity: this.activity.view() });
    this.changed();
  }

  private sendContent(p: Participant): void {
    if (p.id === this.hostId || p.pending || !p.transport?.open || !this.content || p.contentHash === this.content.hash) return;
    const c = this.content;
    this.send(p, { type: "content-begin", hash: c.hash, chunks: c.chunks.length, bytes: c.text.length });
    c.chunks.forEach((data, i) => this.send(p, { type: "content-chunk", hash: c.hash, i, data }));
  }

  private handle(p: Participant, m: GuestMessage): void {
    const s = this.session;
    const inGame = (gameId: string) => s && this.phase === "game" && gameId === this.gameId && !s.state.result;
    switch (m.type) {
      case "hello":
        return;
      case "ping":
        return this.send(p, { type: "pong", t: m.t });
      case "ready":
        p.ready = m.ready;
        return this.changed();
      case "chat":
        return this.say(m.text, p.id);
      case "profile":
        p.profile = m.profile;
        this.activity.rename(p.id, m.profile.name);
        return this.changed();
      case "seat":
        return this.claimSeat(p.id, m.seat);
      case "activity":
        if (this.activity.apply(p.id, p.profile.name, m.a, false)) this.activityChanged();
        return;
      case "key":
        void this.unlock(m.gameId, m.key);
        return;
      case "content-ok":
        p.contentHash = m.hash;
        return this.changed();
      case "sync":
        if (s && m.gameId === this.gameId) this.sendGame(p, this.seatsOf(p.id).includes(String(s.state.control.currentPlayer)) ? this.elapsedThisTurn() : 0, "resync");
        return;
      case "leave":
        p.transport?.close("left");
        for (const s2 of this.seats) if (s2.occupant?.kind === "human" && s2.occupant.participant === p.id && this.phase === "lobby") s2.occupant = null;
        this.activity.apply(p.id, p.profile.name, { op: "leave" });
        this.participants.delete(p.id);
        this.system(`${p.profile.name} left`);
        return this.changed();
      case "submit":
      case "choice":
      case "flag": {
        if (!inGame(m.gameId)) return this.refuse(p, m.gameId, m.ply, "The game is not running");
        if (m.ply !== s!.state.history.actions.length) return this.refuse(p, m.gameId, m.ply, "The position changed");
        const mine = this.seatsOf(p.id);
        const pending = s!.state.control.pendingChoice as { player?: string } | null;
        const player = m.type === "choice" ? pending?.player : (s!.actingPlayers().find((x) => mine.includes(x)) ?? null);
        if (!player || !mine.includes(player)) return this.refuse(p, m.gameId, m.ply, "It is not your turn");
        const current = s!.state.control.currentPlayer;
        if (current && mine.includes(current)) s!.chargeClock(current, m.thinkMs);
        if (m.type === "flag" || s!.state.result) return this.publish(true);
        const r = m.type === "submit" ? s!.submit(m.input as never, { player, ...(m.premove ? { premove: true } : {}) }) : s!.resolveChoice(m.value, player);
        if (!r.ok) return this.refuse(p, m.gameId, m.ply, r.error ?? "Not allowed");
        this.remoteApplied?.();
        return;
      }
      case "resign": {
        if (!inGame(m.gameId) || !this.seatsOf(p.id).includes(m.player)) return;
        s!.resign(m.player);
        this.remoteApplied?.();
        return;
      }
      case "draw": {
        if (!inGame(m.gameId) || !this.seatsOf(p.id).includes(m.player)) return;
        if (m.op === "offer") s!.offerDraw(m.player);
        else if (m.op === "claim") s!.claimDraw(m.player);
        else s!.respondToDraw(m.player, m.op === "accept");
        this.remoteApplied?.();
        this.publish(true);
        return;
      }
    }
  }

  private refuse(p: Participant, gameId: string, ply: number, error: string): void {
    this.send(p, { type: "refused", gameId, ply, error });
    this.sendGame(p, 0, "refused");
  }

  private send(p: Participant, m: HostMessage): void {
    if (!p.transport?.open) return;
    try {
      p.transport.send(JSON.stringify(m));
    } catch {
      /* closed meanwhile */
    }
  }
  private broadcast(m: HostMessage): void {
    const text = JSON.stringify(m);
    for (const p of this.participants.values()) {
      if (p.id === this.hostId || p.pending || !p.transport?.open) continue;
      try {
        p.transport.send(text);
      } catch {
        /* closed */
      }
    }
  }

  private shutdown(): void {
    for (const p of this.participants.values()) p.transport?.close("closed");
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.activityTimer) clearTimeout(this.activityTimer);
    this.stopBots?.();
    if (this.session) this.session.writer.onCommit = null;
  }

  /** Ends the lobby for everyone. */
  close(): void {
    this.broadcast({ type: "bye", reason: "The host closed the lobby", code: "closed" });
    this.shutdown();
  }

  /** Stops hosting without telling anyone (tests: simulates the host's device vanishing). */
  vanish(): void {
    this.shutdown();
  }
}

export function describeResult(s: GameSession): string {
  const r = s.state.result;
  if (!r) return "In progress";
  const names = (ids: string[]) => ids.map((p) => s.state.players[p]?.name ?? p).join(" & ");
  return r.status === "won" ? `${names(r.winners)} won${r.reason ? ` (${r.reason})` : ""}` : r.status === "drawn" ? `Draw${r.reason ? ` (${r.reason})` : ""}` : `Aborted${r.reason ? ` (${r.reason})` : ""}`;
}

export type { JsonObject };
