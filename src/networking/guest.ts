/**
 * A guest in a private lobby (Phase 6B). Mirrors the lobby, receives the game's rule snapshot as
 * session content (never installed into the guest's packs), and keeps a local GameSession of the
 * position the host sends. Its own moves are checked and shown at once (optimistically), then
 * sent to the host with the thinking time measured on this device — the guest's clock stops when
 * the move is made here, not when the host receives it. The host's next position always wins.
 */
import type { RuleSnapshot } from "../content/snapshot.js";
import { resumeSession, type Runtime } from "../runtime/bootstrap.js";
import type { GameSession, MoveInput, SubmitResult } from "../session/session.js";
import type { GameState } from "../state/types.js";
import { hashText, NET_LIMITS, unpack } from "./codec.js";
import { parseHostMessage, PROTOCOL_VERSION, type GuestMessage, type HostMessage, type LobbyBackup, type LobbyView, type ProfileCard } from "./protocol.js";
import type { ActivityOp } from "./activity.js";
import type { Transport } from "./transport.js";

export interface GuestOptions {
  runtime: Runtime;
  profile: ProfileCard;
  /** The lobby code. */
  code: string;
  /** Reconnection token from an earlier welcome. */
  token?: string;
  /** This device can take over as host (it can listen on a route). */
  canHost?: boolean;
  now?: () => number;
}

/** How the last connection ended (from the host's goodbye). */
export interface Goodbye {
  reason: string;
  code?: Extract<HostMessage, { type: "bye" }>["code"];
  to?: string;
}

export interface GuestGame {
  gameId: string;
  session: GameSession;
  seq: number;
  gamemode: string;
  startingBoard: string;
}

type Events = {
  lobby: () => void;
  /** A game started (new session) or the position changed (same session, state already applied unless a handler takes over). */
  game: (g: GuestGame, state: GameState, fresh: boolean) => void;
  content: (p: { hash: string; received: number; total: number; done: boolean }) => void;
  notice: (text: string) => void;
  closed: (reason: string) => void;
  /** This guest holds the backup for taking over (deputy). */
  standby: (b: LobbyBackup) => void;
};

export class LobbyGuest {
  lobby: LobbyView | null = null;
  you: string | null = null;
  token: string | null;
  game: GuestGame | null = null;
  content = new Map<string, RuleSnapshot>();
  progress: { hash: string; received: number; total: number } | null = null;
  connected = false;
  latencyMs: number | null = null;
  /** Waiting for the host to let us in. */
  pending = false;
  /** The host's goodbye, if the last connection ended with one. */
  goodbye: Goodbye | null = null;
  /** Latest backup from the host (only when this guest is the deputy). */
  backup: LobbyBackup | null = null;
  /** Keys of sealed game backups this guest holds for another participant. */
  readonly keys = new Map<string, string>();
  code: string;
  profile: ProfileCard;
  private incoming: { hash: string; parts: string[]; total: number; bytes: number } | null = null;
  private transport: Transport | null = null;
  private handlers: { [K in keyof Events]: Events[K][] } = { lobby: [], game: [], content: [], notice: [], closed: [], standby: [] };
  private turn = { key: "", startedAt: 0 };
  private flagSent = "";
  private readonly now: () => number;
  private pinger: ReturnType<typeof setInterval> | null = null;
  /** Called when the position is replaced by the host's (UI controllers sync from it). */
  sync: ((state: GameState) => void) | null = null;

  constructor(private readonly o: GuestOptions) {
    this.token = o.token ?? null;
    this.code = o.code;
    this.profile = o.profile;
    this.now = o.now ?? (() => (typeof globalThis.performance !== "undefined" ? performance.now() : Date.now()));
  }

  on<K extends keyof Events>(k: K, fn: Events[K]): () => void {
    this.handlers[k].push(fn);
    return () => {
      this.handlers[k] = this.handlers[k].filter((f) => f !== fn) as never;
    };
  }
  private emit<K extends keyof Events>(k: K, ...args: Parameters<Events[K]>): void {
    for (const f of this.handlers[k]) (f as (...a: unknown[]) => void)(...args);
  }

  /** Uses a (new) connection to the host: first join, or reconnection with the saved token. */
  connect(t: Transport): void {
    this.transport = t;
    this.goodbye = null;
    t.onMessage((text) => {
      const m = parseHostMessage(text);
      if (m) this.handle(m);
    });
    t.onClose((reason) => {
      if (this.transport !== t) return;
      this.connected = false;
      if (this.pinger) clearInterval(this.pinger);
      this.emit("closed", reason);
      this.emit("lobby");
    });
    this.send({ type: "hello", v: PROTOCOL_VERSION, code: this.code, ...(this.token ? { token: this.token } : {}), profile: this.profile, canHost: this.o.canHost !== false, ...(this.lobby ? { epoch: this.lobby.epoch } : {}) });
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = setInterval(() => this.send({ type: "ping", t: Date.now() }), 5000);
  }

  private send(m: GuestMessage): void {
    if (!this.transport?.open) return;
    try {
      this.transport.send(JSON.stringify(m));
    } catch {
      /* closed */
    }
  }

  // ------------------------------------------------------------------ lobby actions ----

  setReady(ready: boolean): void {
    this.send({ type: "ready", ready });
  }
  chat(text: string): void {
    if (text.trim()) this.send({ type: "chat", text: text.slice(0, NET_LIMITS.chatChars) });
  }
  takeSeat(seat: string | null): void {
    this.send({ type: "seat", seat });
  }
  /** A move in the lobby's shared activity. */
  play(a: ActivityOp): void {
    this.send({ type: "activity", a });
  }
  /** Shares an updated public profile with the lobby. */
  setProfile(profile: ProfileCard): void {
    this.profile = profile;
    this.send({ type: "profile", profile });
  }
  /** Whether this guest is the current host's chosen successor. */
  get isDeputy(): boolean {
    return !!this.you && this.lobby?.succession[0] === this.you;
  }
  leave(): void {
    this.send({ type: "leave" });
    this.transport?.close("left");
    if (this.pinger) clearInterval(this.pinger);
  }
  /** Seats this guest plays in the lobby's current settings. */
  get mySeats(): string[] {
    return this.lobby?.participants.find((p) => p.id === this.you)?.seats ?? [];
  }

  // ------------------------------------------------------------------ messages ----

  private handle(m: HostMessage): void {
    switch (m.type) {
      case "welcome": {
        const hostChanged = !!this.lobby && this.lobby.hostId !== m.lobby.hostId;
        this.you = m.you;
        this.token = m.token;
        this.lobby = { ...m.lobby, activity: { ...m.lobby.activity, at: Date.now() } };
        this.connected = true;
        this.pending = false;
        if (m.lobby.code) this.code = m.lobby.code;
        // A new host restoring a protected game needs the key this guest holds.
        if (hostChanged) for (const [gameId, key] of this.keys) this.send({ type: "key", gameId, key });
        return this.emit("lobby");
      }
      case "pending":
        this.pending = true;
        return this.emit("lobby");
      case "activity":
        if (this.lobby) this.lobby = { ...this.lobby, activity: { ...m.activity, at: Date.now() } };
        return this.emit("lobby");
      case "standby":
        this.backup = m.backup;
        this.emit("standby", m.backup);
        return;
      case "key":
        this.keys.clear();
        this.keys.set(m.gameId, m.key);
        return;
      case "lobby":
        this.lobby = { ...m.lobby, activity: { ...m.lobby.activity, at: Date.now() } };
        if (m.lobby.code) this.code = m.lobby.code;
        if (!m.lobby.succession.includes(this.you ?? "") || m.lobby.succession[0] !== this.you) this.backup = null;
        return this.emit("lobby");
      case "chat":
        if (this.lobby) this.lobby = { ...this.lobby, chat: [...this.lobby.chat, m.line].slice(-200) };
        return this.emit("lobby");
      case "pong":
        this.latencyMs = Math.max(0, Date.now() - m.t);
        return;
      case "content-begin":
        if (this.content.has(m.hash)) return void this.send({ type: "content-ok", hash: m.hash });
        if (m.bytes > NET_LIMITS.payloadBytes || m.chunks > 4096) return this.emit("notice", "The game's content is too large");
        this.incoming = { hash: m.hash, parts: new Array(m.chunks), total: m.chunks, bytes: m.bytes };
        this.progress = { hash: m.hash, received: 0, total: m.chunks };
        this.emit("content", { hash: m.hash, received: 0, total: m.chunks, done: false });
        if (m.chunks === 0) this.finishContent();
        return;
      case "content-chunk": {
        const inc = this.incoming;
        if (!inc || inc.hash !== m.hash || m.i < 0 || m.i >= inc.total || typeof m.data !== "string") return;
        inc.parts[m.i] = m.data;
        const got = inc.parts.filter(Boolean).length;
        this.progress = { hash: m.hash, received: got, total: inc.total };
        this.emit("content", { hash: m.hash, received: got, total: inc.total, done: false });
        if (got === inc.total) this.finishContent();
        return;
      }
      case "game":
        try {
          return this.receiveGame(m);
        } catch (e) {
          return this.emit("notice", `Could not show the game: ${(e as Error).message}`);
        }
      case "refused":
        return this.emit("notice", `The host did not accept that: ${m.error}`);
      case "error":
        return this.emit("notice", m.message);
      case "bye":
        this.goodbye = { reason: m.reason, ...(m.code ? { code: m.code } : {}), ...(m.to ? { to: m.to } : {}) };
        this.emit("notice", m.reason);
        this.transport?.close(m.reason);
        return;
    }
  }

  private finishContent(): void {
    const inc = this.incoming!;
    this.incoming = null;
    try {
      const snap = unpack<RuleSnapshot>(inc.parts.join(""));
      checkSnapshot(snap);
      if (hashText(JSON.stringify(snap)) !== inc.hash) throw new Error("content damaged in transfer");
      this.content.set(inc.hash, snap);
      this.send({ type: "content-ok", hash: inc.hash });
      this.emit("content", { hash: inc.hash, received: inc.total, total: inc.total, done: true });
    } catch (e) {
      this.emit("notice", `Could not use the game's content: ${(e as Error).message}`);
    }
  }

  private receiveGame(m: Extract<HostMessage, { type: "game" }>): void {
    const snap = this.content.get(m.contentHash);
    if (!snap) return this.emit("notice", "Waiting for the game's content…");
    let state: GameState;
    try {
      state = unpack<GameState>(m.state);
    } catch (e) {
      return this.emit("notice", `Bad position from the host: ${(e as Error).message}`);
    }
    if (this.game && this.game.gameId === m.gameId) {
      if (m.seq < this.game.seq) return; // older than what we have
      this.game.seq = m.seq;
      this.noteTurn(state, m.turnElapsedMs);
      // The host's visuals for this update are shown like local ones (they never change the game).
      for (const v of m.visuals ?? []) this.game.session.outputs.push(v as never);
      if (this.sync) this.sync(state);
      else this.game.session.restoreState(state);
      this.showClock(this.game.session);
      this.emit("game", this.game, state, false);
      return;
    }
    // A new game (or a reconnection to the running one): a session on the received rules.
    const session = resumeSession(this.o.runtime, snap, m.gamemode, m.startingBoard, state);
    this.game = { gameId: m.gameId, session, seq: m.seq, gamemode: m.gamemode, startingBoard: m.startingBoard };
    this.turn = { key: "", startedAt: 0 };
    this.noteTurn(state, m.turnElapsedMs);
    this.bind(session);
    this.showClock(session);
    this.emit("game", this.game, state, true);
  }

  /** Thinking time is measured from when this device received the turn (minus time already spent). */
  private noteTurn(state: GameState, elapsedMs: number): void {
    const key = `${state.control.turnNumber}|${state.control.currentPlayer}`;
    if (key !== this.turn.key) this.turn = { key, startedAt: this.now() - elapsedMs };
    else if (elapsedMs > 0) this.turn.startedAt = Math.min(this.turn.startedAt, this.now() - elapsedMs);
  }

  /** The running clock ticks on this device from when the turn began here. */
  private showClock(s: GameSession): void {
    s.clocks.showTurnStart(s.state.control.currentPlayer, this.now() - this.turn.startedAt);
  }

  /** Thinking time of the current turn on this device. */
  thinkMs(): number {
    return Math.max(0, Math.round(this.now() - this.turn.startedAt));
  }

  /**
   * Routes the local session's player actions to the host: each is checked and applied locally at
   * once (so the clock stops here and the board answers immediately), then sent.
   */
  private bind(s: GameSession): void {
    // Clocks on this device are display estimates: the host keeps the real ones (see noteTurn).
    s.clocks.externalTiming = () => true;
    /** Applies a local action and shows the time this device measured for it at once. */
    const timed = (player: string | null | undefined, act: () => SubmitResult): SubmitResult => {
      const shown = player ? s.clocks.remaining(player) : null;
      const before = player ? s.clocks.entry(player)?.remainingMs : undefined;
      const r = act();
      if (r.ok && player && shown !== null && before !== undefined && s.clocks.entry(player)) {
        s.writer.transaction(() => s.clocks.adjust(player, shown - before));
        s.writer.commit();
        // The next player's turn starts now on this device's display.
        const next = s.state.control.currentPlayer;
        if (next) s.clocks.showTurnStart(next, 0);
      }
      return r;
    };
    const orig = {
      submit: s.submit.bind(s),
      resolveChoice: s.resolveChoice.bind(s),
      resign: s.resign.bind(s),
      offerDraw: s.offerDraw.bind(s),
      respondToDraw: s.respondToDraw.bind(s),
      claimDraw: s.claimDraw.bind(s),
    };
    const mine = (p: string | null | undefined) => !!p && this.mySeats.includes(p);
    const gameId = () => this.game?.gameId ?? "";
    s.submit = (input: MoveInput, opts: { player?: string; premove?: boolean } = {}): SubmitResult => {
      const player = opts.player ?? s.actingPlayers().find(mine) ?? null;
      if (!mine(player)) return { ok: false, error: "Not your seat" } as SubmitResult;
      const ply = s.state.history.actions.length;
      const thinkMs = this.thinkMs();
      const r = timed(player, () => orig.submit(input, { player: player!, ...(opts.premove ? { premove: true } : {}) }));
      if (!r.ok) return r;
      const key = typeof input === "object" && input && typeof (input as { key?: unknown }).key === "string" ? (input as { key: string }).key : null;
      const wire = typeof input === "string" ? input : key ? key : { from: String((input as { from: string }).from), to: String((input as { to: string }).to), ...((input as { choice?: string }).choice ? { choice: String((input as { choice?: string }).choice) } : {}) };
      this.send({ type: "submit", gameId: gameId(), ply, input: wire, thinkMs, ...(opts.premove ? { premove: true } : {}) });
      return r;
    };
    s.resolveChoice = (value: unknown, player?: string): SubmitResult => {
      const pending = s.state.control.pendingChoice as { player?: string } | null;
      if (!mine(player ?? pending?.player)) return { ok: false, error: "Not your choice" } as SubmitResult;
      const ply = this.hostPly(s);
      const thinkMs = this.thinkMs();
      const r = timed(player ?? pending?.player, () => orig.resolveChoice(value, player));
      if (r.ok) this.send({ type: "choice", gameId: gameId(), ply, value, thinkMs });
      return r;
    };
    s.resign = (player: string) => {
      if (!mine(player)) return { ok: false, error: "Not your seat" };
      this.send({ type: "resign", gameId: gameId(), player });
      return { ok: true };
    };
    s.offerDraw = (player: string) => {
      if (!mine(player)) return { ok: false, error: "Not your seat" };
      this.send({ type: "draw", gameId: gameId(), player, op: "offer" });
      return { ok: true };
    };
    s.respondToDraw = (player: string, accept: boolean) => {
      if (!mine(player)) return { ok: false, error: "Not your seat" };
      this.send({ type: "draw", gameId: gameId(), player, op: accept ? "accept" : "decline" });
      return { ok: true };
    };
    s.claimDraw = (player: string) => {
      if (!mine(player)) return { drawn: false, error: "Not your seat" };
      this.send({ type: "draw", gameId: gameId(), player, op: "claim" });
      return { drawn: false, reason: "sent to the host" };
    };
    // Local clocks run here; when this device's own time runs out it tells the host.
    // (Nothing is charged here: clocks shown are computed from the host's last position and this
    // device's time; only the host ends games.)
    s.tick = () => {
      const cur = s.state.control.currentPlayer;
      const e = cur && mine(cur) ? s.clocks.entry(cur) : undefined;
      const remaining = cur && e ? s.clocks.remaining(cur) : null;
      const key = `${this.game?.gameId}|${this.turn.key}`;
      if (remaining !== null && remaining <= 0 && this.flagSent !== key) {
        this.flagSent = key;
        this.send({ type: "flag", gameId: gameId(), ply: this.hostPly(s), thinkMs: this.thinkMs() });
      }
    };
  }

  /** History length the host will see when this choice arrives (the local position mirrors it). */
  private hostPly(s: GameSession): number {
    return s.state.history.actions.length;
  }
}

/** Basic checks on received session content before it is used. */
export function checkSnapshot(snap: RuleSnapshot): void {
  if (!snap || typeof snap !== "object" || typeof snap.definitions !== "object") throw new Error("not a rule snapshot");
  const ids = Object.keys(snap.definitions);
  if (ids.length > 20000) throw new Error("too many definitions");
  for (const id of ids) if (!/^[a-z0-9_-]+:[a-z_]+\/[A-Za-z0-9_\-.]+$/.test(id)) throw new Error(`bad definition id "${id.slice(0, 60)}"`);
}
