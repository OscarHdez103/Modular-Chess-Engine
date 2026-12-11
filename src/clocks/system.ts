/**
 * Clocks (spec §22). Time is supplied by the session (`now()`), so the same code runs with the
 * wall clock, with a fake clock in tests, and authoritatively on a server. All values are
 * milliseconds; clock state lives in GameState.clocks (saved and journaled).
 *
 * Types: none · countdown (sudden death) · fischer (increment) · delay (simple/US delay) ·
 * bronstein · hourglass. Options: per-player initial times, per-move limits, stages (time added
 * after N moves), team-shared clocks, increment timing, pausing during choices / animations /
 * engine thinking / disconnections. Expiry emits `clock.expired`; consequences are content
 * (triggers), e.g. standard chess "lose unless the opponent cannot mate".
 */
import type { ActionHost, ClockApi } from "../actions/types.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import { makeRef } from "../expressions/values.js";

export interface ClockEntry {
  remainingMs: number;
  active: boolean;
  lastUpdate: number;
  turnElapsedMs: number;
  moves: number;
  flagged: boolean;
  incrementMs: number;
  delayMs: number;
}

interface ClockMeta {
  definition: string | null;
  type: string;
  paused: boolean;
  flags: { choice: boolean; animation: boolean; engine: boolean; disconnected: string[] };
  /** With startOn "firstAction": true once the first action has started the clocks. */
  started?: boolean;
}

export class ClockSystem implements ClockApi {
  constructor(private readonly host: ActionHost, private readonly now: () => number) {}

  /**
   * Clocks timed elsewhere (network games: a remote player's own device measures their thinking
   * time and reports it with the action). While true for a key, local time is not charged to it.
   * Not part of the game state.
   */
  externalTiming: ((key: string) => boolean) | null = null;

  /**
   * Charges a clock timed elsewhere: `elapsedMs` of thinking for the current turn (reported by the
   * player's device), applied through the normal rules (delay, Bronstein, hourglass, flag fall).
   */
  chargeExternal(player: string, elapsedMs: number): void {
    if (!this.enabled()) return;
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry | undefined;
    if (!e || !e.active || e.flagged) return;
    const ext = this.externalTiming;
    this.externalTiming = (k) => k !== key && !!ext?.(k);
    try {
      // Already-charged time this turn (pauses excluded) is not charged twice.
      const already = e.turnElapsedMs;
      const add = Math.max(0, elapsedMs - already);
      this.host.writer.set(this.state.clocks, key, { ...e, lastUpdate: this.now() - add } as unknown as JsonObject);
      this.update();
    } finally {
      this.externalTiming = ext;
    }
  }

  private get state() {
    return this.host.state;
  }
  private get meta(): ClockMeta | undefined {
    return this.state.clocks._meta as unknown as ClockMeta | undefined;
  }
  private def(): JsonObject | null {
    const id = this.meta?.definition;
    return id ? this.host.world.def(id) : null;
  }

  /** Key of the clock used by a player (team key for shared clocks). */
  keyOf(player: string): string {
    const d = this.def();
    if (d?.shared === "team") {
      const team = this.state.players[player]?.team;
      if (team) return `team:${team}`;
    }
    return player;
  }

  entry(player: string): ClockEntry | undefined {
    return this.state.clocks[this.keyOf(player)] as unknown as ClockEntry | undefined;
  }

  enabled(): boolean {
    return !!this.meta && this.meta.type !== "none";
  }

  /** Display precision from the clock definition ("auto", "seconds", "tenths", "hundredths"). */
  precision(): string {
    const id = (this.meta as { definition?: string | null } | undefined)?.definition;
    const def = id ? this.host.world.def(id) : null;
    return String((def as { displayPrecision?: string } | null)?.displayPrecision ?? "auto");
  }

  /** Sets up clocks from a clock definition (null/"none" = untimed). */
  init(clockId: string | null): void {
    const w = this.host.writer;
    const def = clockId ? this.host.world.def(clockId) : null;
    const type = (def?.type as string | undefined) ?? "none";
    w.set(this.state.clocks, "_meta", { definition: clockId, type, paused: false, flags: { choice: false, animation: false, engine: false, disconnected: [] } } as unknown as JsonObject);
    if (!def || type === "none") return;
    const now = this.now();
    for (const p of this.state.playerOrder) {
      const key = this.keyOf(p);
      if (this.state.clocks[key]) continue;
      const byPlayer = (def.initialSecondsByPlayer ?? {}) as Record<string, number>;
      const secs = byPlayer[p] ?? (def.initialSeconds as number | undefined) ?? 300;
      const entry: ClockEntry = {
        remainingMs: secs * 1000,
        active: false,
        lastUpdate: now,
        turnElapsedMs: 0,
        moves: 0,
        flagged: false,
        incrementMs: ((def.incrementSeconds as number | undefined) ?? 0) * 1000,
        delayMs: ((def.delaySeconds as number | undefined) ?? 0) * 1000,
      };
      w.set(this.state.clocks, key, entry as unknown as JsonObject);
    }
  }

  private pausedNow(key: string): boolean {
    const m = this.meta;
    if (!m) return true;
    if (m.paused) return true;
    if (this.externalTiming?.(key)) return true;
    const pd = (this.def()?.pauseDuring ?? {}) as { choices?: boolean; animations?: boolean; engine?: boolean; disconnection?: boolean };
    if (pd.choices && m.flags.choice) return true;
    if (pd.animations && m.flags.animation) return true;
    if (pd.engine && m.flags.engine) return true;
    if (pd.disconnection && m.flags.disconnected.some((p) => this.keyOf(p) === key)) return true;
    return false;
  }

  /** Brings running clocks up to `now`; emits clock.expired for flag falls. Returns flagged players. */
  update(): string[] {
    if (!this.enabled()) return [];
    const now = this.now();
    const def = this.def()!;
    const type = this.meta!.type;
    const w = this.host.writer;
    const flagged: string[] = [];
    const moveLimitMs = def.moveLimitSeconds ? Number(def.moveLimitSeconds) * 1000 : null;
    for (const key of Object.keys(this.state.clocks)) {
      if (key === "_meta") continue;
      const e = this.state.clocks[key] as unknown as ClockEntry;
      if (!e.active || e.flagged) {
        if (e.lastUpdate !== now) w.set(e as unknown as JsonObject, "lastUpdate", now);
        continue;
      }
      const elapsed = Math.max(0, now - e.lastUpdate);
      const upd: ClockEntry = { ...e, lastUpdate: now };
      if (!this.pausedNow(key) && elapsed > 0) {
        if (type === "delay") {
          const before = Math.max(0, e.turnElapsedMs - e.delayMs);
          const after = Math.max(0, e.turnElapsedMs + elapsed - e.delayMs);
          upd.remainingMs -= after - before;
        } else upd.remainingMs -= elapsed;
        upd.turnElapsedMs += elapsed;
        if (type === "hourglass") {
          for (const other of Object.keys(this.state.clocks)) {
            if (other === "_meta" || other === key) continue;
            const o = this.state.clocks[other] as unknown as ClockEntry;
            w.set(o as unknown as JsonObject, "remainingMs", o.remainingMs + elapsed);
          }
        }
      }
      const overLimit = moveLimitMs !== null && upd.turnElapsedMs > moveLimitMs;
      if (upd.remainingMs <= 0 || overLimit) {
        upd.remainingMs = Math.max(0, upd.remainingMs);
        upd.flagged = true;
        upd.active = false;
        flagged.push(key);
      }
      w.set(this.state.clocks, key, upd as unknown as JsonObject);
    }
    for (const key of flagged) {
      const players = this.playersOfKey(key);
      for (const p of players) this.host.emit("clock.expired", "after", { clock: key, affectedPlayer: makeRef("player", p), player: makeRef("player", p) });
    }
    return flagged.flatMap((k) => this.playersOfKey(k));
  }

  private playersOfKey(key: string): string[] {
    if (key.startsWith("team:")) return this.state.teams[key.slice(5)]?.players ?? [];
    return [key];
  }

  /** Called when a player's turn ends: applies increment/Bronstein/stages, then starts `next`. */
  press(player: string, next: string | null): void {
    if (!this.enabled()) return;
    this.update();
    const def = this.def()!;
    const type = this.meta!.type;
    const w = this.host.writer;
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry | undefined;
    if (e && !e.flagged) {
      const upd = { ...e, active: false, moves: e.moves + 1 };
      const incrementOnTurn = (def.incrementOn as string | undefined) !== "never";
      if (incrementOnTurn) {
        if (type === "fischer") upd.remainingMs += e.incrementMs;
        if (type === "bronstein") upd.remainingMs += Math.min(e.turnElapsedMs, e.delayMs);
      }
      for (const st of (def.stages ?? []) as { afterMoves: number; addSeconds?: number; incrementSeconds?: number }[]) {
        if (upd.moves === st.afterMoves) {
          upd.remainingMs += (st.addSeconds ?? 0) * 1000;
          if (st.incrementSeconds !== undefined) upd.incrementMs = st.incrementSeconds * 1000;
        }
      }
      upd.turnElapsedMs = 0;
      w.set(this.state.clocks, key, upd as unknown as JsonObject);
    }
    if (next) this.start(next);
    if (this.host.bus.hasListeners("clock.updated", "after", w.inSimulation)) this.host.emit("clock.updated", "after", {});
  }

  /** True while clocks wait for the first action (clock definition startOn: "firstAction"). */
  waitingForFirstAction(): boolean {
    return this.enabled() && this.def()?.startOn === "firstAction" && !this.meta!.started;
  }

  /**
   * Called after every committed action. The first one starts clocks configured with
   * startOn "firstAction", charging the actor firstActionChargeSeconds instead of real time.
   */
  noteAction(player: string, turnContinues: boolean): void {
    if (!this.waitingForFirstAction()) return;
    const w = this.host.writer;
    w.set(this.state.clocks, "_meta", { ...(this.meta as object), started: true } as unknown as JsonObject);
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry | undefined;
    const charge = Number(this.def()?.firstActionChargeSeconds ?? 0) * 1000;
    if (e && charge) w.set(this.state.clocks, key, { ...e, remainingMs: e.remainingMs - charge } as unknown as JsonObject);
    if (turnContinues) this.start(player);
  }

  start(player: string): void {
    if (!this.enabled() || this.waitingForFirstAction()) return;
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry | undefined;
    if (!e || e.flagged) return;
    this.host.writer.set(this.state.clocks, key, { ...e, active: true, lastUpdate: this.now(), turnElapsedMs: 0 } as unknown as JsonObject);
    if (this.host.bus.hasListeners("clock.started", "after", this.host.writer.inSimulation)) this.host.emit("clock.started", "after", { clock: key });
  }

  stop(player: string): void {
    if (!this.enabled()) return;
    this.update();
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry | undefined;
    if (e) this.host.writer.set(this.state.clocks, key, { ...e, active: false } as unknown as JsonObject);
  }

  adjust(player: string, deltaMs: number): void {
    this.mustBeEnabled();
    this.update();
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry;
    this.host.writer.set(this.state.clocks, key, { ...e, remainingMs: Math.max(0, e.remainingMs + deltaMs) } as unknown as JsonObject);
    if (e.remainingMs + deltaMs <= 0) this.update();
  }

  set(player: string, ms: number): void {
    this.mustBeEnabled();
    this.update();
    const key = this.keyOf(player);
    const e = this.state.clocks[key] as unknown as ClockEntry;
    this.host.writer.set(this.state.clocks, key, { ...e, remainingMs: Math.max(0, ms) } as unknown as JsonObject);
  }

  pause(): void {
    if (!this.meta) return;
    this.update();
    this.host.writer.set(this.state.clocks, "_meta", { ...this.meta, paused: true } as unknown as JsonObject);
    if (this.host.bus.hasListeners("clock.paused", "after", this.host.writer.inSimulation)) this.host.emit("clock.paused", "after", { clock: "all" });
  }

  resume(): void {
    if (!this.meta) return;
    this.host.writer.set(this.state.clocks, "_meta", { ...this.meta, paused: false } as unknown as JsonObject);
    const now = this.now();
    for (const key of Object.keys(this.state.clocks)) {
      if (key === "_meta") continue;
      this.host.writer.set(this.state.clocks, key, { ...(this.state.clocks[key] as object), lastUpdate: now } as unknown as JsonObject);
    }
  }

  setFlag(flag: "choice" | "animation" | "engine", on: boolean): void {
    if (!this.meta) return;
    this.update();
    this.host.writer.set(this.state.clocks, "_meta", { ...this.meta, flags: { ...this.meta.flags, [flag]: on } } as unknown as JsonObject);
  }

  setDisconnected(player: string, on: boolean): void {
    if (!this.meta) return;
    this.update();
    const d = this.meta.flags.disconnected.filter((p) => p !== player);
    if (on) d.push(player);
    this.host.writer.set(this.state.clocks, "_meta", { ...this.meta, flags: { ...this.meta.flags, disconnected: d } } as unknown as JsonObject);
  }

  configure(player: string | null, settings: { incrementMs?: number; delayMs?: number }): void {
    this.mustBeEnabled();
    for (const key of Object.keys(this.state.clocks)) {
      if (key === "_meta" || (player && key !== this.keyOf(player))) continue;
      const e = this.state.clocks[key] as unknown as ClockEntry;
      this.host.writer.set(this.state.clocks, key, { ...e, incrementMs: settings.incrementMs ?? e.incrementMs, delayMs: settings.delayMs ?? e.delayMs } as unknown as JsonObject);
    }
  }

  /**
   * Display estimate for a clock timed on another device (online games): when its current turn
   * began, on this device's clock. Lets every device show the running clock ticking although only
   * the moving player's device measures it.
   */
  turnStartedAt: { key: string; at: number } | null = null;

  /** Current time on this clock's time base. */
  time(): number {
    return this.now();
  }
  /** Marks that `player`'s turn began `elapsedMs` ago (display estimate for clocks timed elsewhere). */
  showTurnStart(player: string | null, elapsedMs: number): void {
    this.turnStartedAt = player ? { key: this.keyOf(player), at: this.now() - Math.max(0, elapsedMs) } : null;
  }

  remaining(player: string): number | null {
    if (!this.enabled()) return null;
    const e = this.entry(player);
    if (!e) return null;
    const key = this.keyOf(player);
    const est = this.turnStartedAt;
    if (e.active && !e.flagged && est?.key === key && this.externalTiming?.(key)) {
      const ext = this.externalTiming;
      this.externalTiming = null;
      const otherwisePaused = this.pausedNow(key);
      this.externalTiming = ext;
      if (!otherwisePaused) {
        const delay = this.meta!.type === "delay" ? e.delayMs : 0;
        const charged = (t: number) => Math.max(0, t - delay);
        const start = e.remainingMs + charged(e.turnElapsedMs);
        return Math.max(0, start - charged(Math.max(0, this.now() - est.at)));
      }
    }
    if (!e.active || e.flagged || this.pausedNow(key)) return e.remainingMs;
    const elapsed = Math.max(0, this.now() - e.lastUpdate);
    if (this.meta!.type === "delay") return e.remainingMs - (Math.max(0, e.turnElapsedMs + elapsed - e.delayMs) - Math.max(0, e.turnElapsedMs - e.delayMs));
    return Math.max(0, e.remainingMs - elapsed);
  }

  private mustBeEnabled(): void {
    if (!this.enabled()) throw new EngineError("clocks.disabled", "This game has no clock");
  }
}
