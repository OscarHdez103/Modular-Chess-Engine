/**
 * Triggers (spec §16): content-defined reactions to events and checkpoints.
 *
 * Ordering (deterministic, documented): handlers run by descending `priority`; equal priorities
 * run in the order the gamemode lists its triggers (rulesets' triggers first, in ruleset order),
 * then by trigger ID. Dispatch is depth-first (see events/bus.ts).
 *
 * Safety: activation limits, cooldowns (plies), `once`, non-recursive by default (a trigger is
 * not re-entered while it runs unless `recursive: true`), plus the bus limits on depth, event
 * count and activations per root action. Exceeding a limit aborts and rolls back the root action.
 * Triggers react only to committed actions unless `includeSimulated: true`.
 */
import type { ActionExecutor } from "../actions/executor.js";
import type { ActionHost } from "../actions/types.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject, JsonValue } from "../core/json.js";
import { makeRef } from "../expressions/values.js";
import type { EventBus, GameEvent } from "../events/bus.js";
import type { EventCatalog } from "../events/catalog.js";

export interface TriggerLogEntry {
  trigger: string;
  event: string;
  eventId: string;
  ply: number;
  activated: boolean;
  reason: string;
  /** The trigger failed (its conditions or actions raised an error; the whole action was undone). */
  error?: string;
}

const CHECKPOINTS: Record<string, { event: string; timing: "before" | "after" }> = {
  gameStart: { event: "game.started", timing: "after" },
  gameEnd: { event: "game.ended", timing: "after" },
  turnStart: { event: "turn.started", timing: "after" },
  turnEnd: { event: "turn.ended", timing: "after" },
  roundStart: { event: "round.started", timing: "after" },
  roundEnd: { event: "round.ended", timing: "after" },
  afterAction: { event: "move.executed", timing: "after" },
  beforeAction: { event: "move.executed", timing: "before" },
};

export class TriggerSystem {
  /** Non-authoritative diagnostic history (why a trigger did or did not fire). */
  readonly log: TriggerLogEntry[] = [];
  private readonly running = new Set<string>();
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly host: ActionHost,
    private readonly executor: ActionExecutor,
    private readonly catalog: EventCatalog,
  ) {}

  /** Extra conditions per trigger (from "amend" rule entries), all of which must hold. */
  private extra = new Map<string, unknown[]>();

  install(bus: EventBus, triggerIds: string[], extraConditions?: Map<string, unknown[]>): void {
    if (extraConditions) this.extra = extraConditions;
    const defs = triggerIds.map((id, order) => ({ id, order, def: this.host.world.def(id) }));
    for (const { id, def } of defs) {
      const cp = def.checkpoint as string | undefined;
      const resolved = cp ? (CHECKPOINTS[cp] ? { type: CHECKPOINTS[cp]!.event, timing: CHECKPOINTS[cp]!.timing } : undefined) : this.catalog.resolve(String(def.event));
      if (!resolved) throw new EngineError("triggers.event", `Trigger "${id}" listens to unknown event/checkpoint "${cp ?? def.event}"`);
      const timing = (def.timing as "before" | "after" | undefined) ?? resolved.timing;
      this.offs.push(
        bus.on({
          id,
          event: cp ? resolved.type : String(def.event),
          timing,
          priority: (def.priority as number | undefined) ?? 0,
          includeSimulated: def.includeSimulated === true,
          handle: (event) => this.fire(id, def, event),
        }),
      );
    }
  }

  uninstall(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
  }

  private enabled(id: string, def: JsonObject): boolean {
    const t = this.host.state.toggles.triggers[id];
    return t === undefined ? def.enabled !== false : t;
  }

  private record(entry: TriggerLogEntry): void {
    if (this.host.writer.inSimulation) return;
    this.log.push(entry);
    if (this.log.length > 2000) this.log.splice(0, this.log.length - 2000);
  }

  private fire(id: string, def: JsonObject, event: GameEvent): void {
    const s = this.host.state;
    const w = this.host.writer;
    const base = { trigger: id, event: event.type, eventId: event.id, ply: s.control.ply };
    if (!this.enabled(id, def)) return this.record({ ...base, activated: false, reason: "disabled" });
    if (this.running.has(id) && def.recursive !== true) return this.record({ ...base, activated: false, reason: "already running (not recursive)" });
    const st = (s.vars.triggers[id] ?? {}) as Record<string, JsonValue>;
    const activations = Number(st._activations ?? 0);
    if (def.once === true && activations > 0) return this.record({ ...base, activated: false, reason: "once" });
    if (def.activationLimit !== undefined && activations >= Number(def.activationLimit)) return this.record({ ...base, activated: false, reason: "activation limit reached" });
    if (def.cooldownPlies !== undefined && st._lastPly !== undefined && s.control.ply - Number(st._lastPly) < Number(def.cooldownPlies)) return this.record({ ...base, activated: false, reason: "cooling down" });
    const payload = event.payload;
    const bindings: Record<string, unknown> = {
      ...payload,
      event: { type: event.type, timing: event.timing, ...payload },
      state: makeRef("state", "state"),
      params: s.params,
      trigger: makeRef("state", id),
      player: payload.player ?? payload.actingPlayer ?? (s.control.currentPlayer ? makeRef("player", s.control.currentPlayer) : null),
    };
    if (def.players !== undefined) {
      const p = bindings.player as { id?: string } | null;
      if (!p?.id || !(def.players as string[]).includes(p.id)) return this.record({ ...base, activated: false, reason: "player not in scope" });
    }
    if (def.conditions !== undefined) {
      let ok: unknown;
      try {
        const expr = this.host.world.expandCondition(def.conditions);
        ok = this.host.world.evaluator(s, { purity: "pure" }).evaluate(expr, bindings);
      } catch (e) {
        throw this.failure(id, def, event, "conditions", e, base);
      }
      if (ok !== true) return this.record({ ...base, activated: false, reason: "conditions false" });
    }
    for (const c of this.extra.get(id) ?? []) {
      let ok: unknown;
      try {
        ok = this.host.world.evaluator(s, { purity: "pure" }).evaluate(this.host.world.expandCondition(c), bindings);
      } catch (e) {
        throw this.failure(id, def, event, "conditions", e, base);
      }
      if (ok !== true) return this.record({ ...base, activated: false, reason: "amended condition false" });
    }
    const matches = Number(st._matches ?? 0) + 1;
    if (def.every !== undefined) {
      this.setState(id, { ...st, _matches: matches });
      if (matches % Number(def.every) !== 0) return this.record({ ...base, activated: false, reason: `waiting for every ${def.every}` });
    }
    this.running.add(id);
    try {
      this.executor.execute(this.host, def.actions, bindings);
    } catch (e) {
      throw this.failure(id, def, event, "actions", e, base);
    } finally {
      this.running.delete(id);
    }
    const cur = (s.vars.triggers[id] ?? {}) as Record<string, JsonValue>;
    this.setState(id, { ...cur, _activations: activations + 1, _lastPly: s.control.ply, ...(def.every !== undefined ? { _matches: matches } : {}) });
    this.record({ ...base, activated: true, reason: "conditions true" });
    if (this.host.bus.hasListeners("trigger.activated", "after", w.inSimulation)) this.host.emit("trigger.activated", "after", { trigger: id });
  }

  /**
   * An error inside a trigger, named after the trigger (an action that fails is undone as a whole,
   * so without the name nothing would tell which content caused it). Recorded in the trigger log.
   */
  private failure(id: string, def: JsonObject, event: GameEvent, part: string, e: unknown, base: Omit<TriggerLogEntry, "activated" | "reason">): Error {
    const msg = (e as Error).message ?? String(e);
    if ((e as { triggerFailure?: boolean }).triggerFailure) return e as Error; // already named (nested trigger)
    const text = `Trigger "${String(def.name ?? id)}" (${id}) failed in its ${part} on ${event.type}: ${msg}`;
    this.record({ ...base, activated: false, reason: `error in ${part}`, error: msg });
    const err = new EngineError("trigger.failed", text);
    (err as { triggerFailure?: boolean }).triggerFailure = true;
    return err;
  }

  private setState(id: string, value: Record<string, JsonValue>): void {
    this.host.writer.set(this.host.state.vars.triggers, id, value);
  }
}
