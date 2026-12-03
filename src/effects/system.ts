/**
 * Effects and status modifiers (spec §18).
 *
 * An effect definition declares its target kind, duration (turns, owner turns, rounds, plies,
 * activations, milliseconds of game time, or until a condition/counter), stacking, conditions,
 * removal conditions, expiration events, on-apply/on-expire actions and *modifiers*. Modifiers
 * are interpreted by other systems through this module's queries:
 *
 *   preventMovement · preventCapture · immuneToCapture · movementRange{delta} ·
 *   addMovementRules{movementRules} · removeMovementRules{ids,tags} · materialValue{delta} ·
 *   appearance{tint,badge,…} · visibility{…} · grantAbility{ability} · extraActions{delta} ·
 *   preventAbilities · ownership{player} (temporary control) · blockCell (cells)
 */
import { ActionError, type ActionHost, type EffectApi, type EffectTarget } from "../actions/types.js";
import type { ActionExecutor } from "../actions/executor.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import { makeRef } from "../expressions/values.js";
import type { GameEvent } from "../events/bus.js";
import type { EffectInstance, PieceInstance } from "../state/types.js";

export interface EffectModifier {
  type: string;
  [k: string]: unknown;
}

export interface EffectRuntime {
  host: ActionHost;
  executor: ActionExecutor;
  now(): number;
}

type Container = { effects: EffectInstance[] };

export class EffectSystem implements EffectApi {
  constructor(private readonly rt: EffectRuntime) {}

  private def(id: string): JsonObject {
    const d = this.rt.host.world.snapshot.definitions[id];
    if (!d || !id.includes(":effect/")) throw new EngineError("effects.unknown", `Effect "${id}" is not part of this game's rules.`);
    return d;
  }

  private container(target: EffectTarget): Container {
    const s = this.rt.host.state;
    switch (target.kind) {
      case "game":
        return s as unknown as Container;
      case "piece": {
        const p = s.pieces[target.id];
        if (!p) throw new ActionError(`Piece "${target.id}" does not exist`, "applyEffect");
        return p;
      }
      case "cell": {
        const c = s.board.cells[target.id];
        if (!c) throw new ActionError(`Cell "${target.id}" does not exist`, "applyEffect");
        return c;
      }
      case "player": {
        const p = s.players[target.id];
        if (!p) throw new ActionError(`Player "${target.id}" does not exist`, "applyEffect");
        return p;
      }
      case "team": {
        const t = s.teams[target.id];
        if (!t) throw new ActionError(`Team "${target.id}" does not exist`, "applyEffect");
        return t;
      }
    }
  }

  private bindingsFor(target: EffectTarget, inst: EffectInstance | null): Record<string, unknown> {
    const s = this.rt.host.state;
    const b: Record<string, unknown> = { state: makeRef("state", "state"), params: s.params, effect: inst ? { id: inst.id, stacks: inst.stacks, remaining: inst.remaining, vars: inst.vars } : null };
    if (target.kind === "piece") {
      b.piece = makeRef("piece", target.id);
      const o = s.pieces[target.id]?.owner;
      b.owner = o ? makeRef("player", o) : null;
      b.player = b.owner;
    } else if (target.kind === "cell") b.cell = makeRef("cell", target.id);
    else if (target.kind === "player") b.player = makeRef("player", target.id);
    b.target = target.kind === "game" ? null : makeRef(target.kind, target.id);
    return b;
  }

  apply(effectId: string, target: EffectTarget, opts: { durationOverride?: number; stacks?: number; source?: string | null } = {}): void {
    const def = this.def(effectId);
    const host = this.rt.host;
    const w = host.writer;
    const allowed = (def.target as string | undefined) ?? "piece";
    if (allowed !== "any" && allowed !== target.kind) throw new ActionError(`Effect "${def.name}" targets ${allowed}s, not ${target.kind}s`, "applyEffect");
    if (host.bus.hasListeners("effect.applied", "before", w.inSimulation)) {
      if (host.emit("effect.applied", "before", { effect: effectId, target: target.kind === "game" ? null : makeRef(target.kind, target.id) }).cancelled) return;
    }
    const c = this.container(target);
    const existing = c.effects.find((e) => e.effect === effectId);
    const stacking = (def.stacking as string | undefined) ?? "refresh";
    const max = (def.maxStacks as number | undefined) ?? Infinity;
    const duration = this.duration(def, target, opts.durationOverride);
    if (existing) {
      if (stacking === "ignore") return;
      const idx = c.effects.indexOf(existing);
      const updated: EffectInstance = { ...existing };
      if (stacking === "stack") updated.stacks = Math.min(max, existing.stacks + (opts.stacks ?? 1));
      if (stacking === "replace") Object.assign(updated, { stacks: Math.min(max, opts.stacks ?? 1), appliedPly: host.state.control.ply, appliedTurn: host.state.control.turnNumber });
      updated.remaining = duration;
      w.set(c.effects, idx, updated);
      return;
    }
    const inst: EffectInstance = {
      id: w.nextId("effect", "fx"),
      effect: effectId,
      source: opts.source ?? null,
      appliedPly: host.state.control.ply,
      appliedTurn: host.state.control.turnNumber,
      stacks: Math.min(max, opts.stacks ?? 1),
      remaining: duration,
      vars: { appliedAtMs: this.rt.now() },
    };
    w.push(c.effects, inst);
    this.applyStateModifiers(def, target, inst, true);
    if (Array.isArray(def.onApply)) this.rt.executor.execute(host, def.onApply, this.bindingsFor(target, inst));
    if (host.bus.hasListeners("effect.applied", "after", w.inSimulation)) host.emit("effect.applied", "after", { effect: effectId, target: target.kind === "game" ? null : makeRef(target.kind, target.id) });
  }

  remove(effectId: string, target: EffectTarget, reason = "removed"): void {
    const c = this.container(target);
    const inst = c.effects.find((e) => e.effect === effectId);
    if (!inst) return;
    this.expire(target, inst, reason);
  }

  private expire(target: EffectTarget, inst: EffectInstance, reason: string): void {
    const host = this.rt.host;
    const c = this.container(target);
    const def = this.def(inst.effect);
    host.writer.removeItem(c.effects, inst);
    this.applyStateModifiers(def, target, inst, false);
    if (Array.isArray(def.onExpire)) this.rt.executor.execute(host, def.onExpire, this.bindingsFor(target, inst));
    if (host.bus.hasListeners("effect.expired", "after", host.writer.inSimulation)) host.emit("effect.expired", "after", { effect: inst.effect, target: target.kind === "game" ? null : makeRef(target.kind, target.id), reason });
  }

  private duration(def: JsonObject, target: EffectTarget, override?: number): number | null {
    if (override !== undefined && override !== null) return override;
    const d = def.duration as { unit?: string; amount?: unknown } | undefined;
    if (!d || d.unit === "permanent" || d.unit === "counter") return null;
    const amount = d.amount ?? 1;
    if (typeof amount === "number") return amount;
    const ev = this.rt.host.world.evaluator(this.rt.host.state, { purity: "pure" });
    const v = ev.evaluate(amount, this.bindingsFor(target, null));
    if (typeof v !== "number") throw new EngineError("effects.duration", `Duration of effect "${def.name}" must be a number`);
    return v;
  }

  /** State-changing modifiers (ownership, cell blocking) are applied/restored at apply/expire. */
  private applyStateModifiers(def: JsonObject, target: EffectTarget, inst: EffectInstance, on: boolean): void {
    const host = this.rt.host;
    const w = host.writer;
    for (const m of (def.modifiers ?? []) as EffectModifier[]) {
      if (m.type === "ownership" && target.kind === "piece") {
        const p = host.state.pieces[target.id]!;
        if (on) {
          const idx = this.container(target).effects.indexOf(inst);
          const ev = host.world.evaluator(host.state, { purity: "pure" });
          const newOwner = ev.evaluate(m.player, this.bindingsFor(target, inst)) as { id?: string } | string;
          const id = typeof newOwner === "string" ? newOwner : newOwner?.id;
          if (!id) throw new ActionError("ownership modifier needs a player", "applyEffect");
          w.set(this.container(target).effects, idx, { ...inst, vars: { ...inst.vars, originalOwner: p.owner } });
          w.set(p, "owner", id);
        } else if (inst.vars.originalOwner !== undefined) {
          w.set(p, "owner", inst.vars.originalOwner as string | null);
        }
      }
      if (m.type === "blockCell" && target.kind === "cell") {
        const c = host.state.board.cells[target.id]!;
        w.set(c, "blocked", on ? true : false);
      }
    }
  }

  // ───────────────────────── queries used by other systems ─────────────────────────

  private activeModifiers(insts: EffectInstance[], target: EffectTarget, filterPiece?: PieceInstance): EffectModifier[] {
    const out: EffectModifier[] = [];
    for (const inst of insts) {
      const def = this.def(inst.effect);
      if (def.conditions !== undefined) {
        const expr = this.rt.host.world.expandCondition(def.conditions);
        const ev = this.rt.host.world.evaluator(this.rt.host.state, { purity: "pure" });
        if (ev.evaluate(expr, this.bindingsFor(target, inst)) !== true) continue;
      }
      for (const m of (def.modifiers ?? []) as EffectModifier[]) {
        if (filterPiece && m.pieces) {
          const sel = m.pieces as { types?: string[]; tags?: string[] };
          const tags = this.rt.host.world.pieceType(filterPiece.type).tags;
          if (sel.types && !sel.types.includes(filterPiece.type)) continue;
          if (sel.tags && !sel.tags.some((t) => tags.includes(t))) continue;
        }
        for (let i = 0; i < Math.max(1, inst.stacks); i++) {
          out.push(m);
          if (m.type !== "movementRange" && m.type !== "materialValue" && m.type !== "extraActions") break;
        }
      }
    }
    return out;
  }

  /** Modifiers affecting a piece: its own effects, its owner's/team's and game-wide effects. */
  pieceModifiers(piece: PieceInstance): EffectModifier[] {
    const s = this.rt.host.state;
    if (s.counters.effect === 0) return [];
    const out = this.activeModifiers(piece.effects, { kind: "piece", id: piece.id });
    if (piece.owner) {
      const pl = s.players[piece.owner];
      if (pl?.effects.length) out.push(...this.activeModifiers(pl.effects, { kind: "player", id: pl.id }, piece));
      const team = pl?.team ? s.teams[pl.team] : undefined;
      if (team?.effects.length) out.push(...this.activeModifiers(team.effects, { kind: "team", id: team.id }, piece));
    }
    if (piece.cell) {
      const c = s.board.cells[piece.cell];
      if (c?.effects.length) out.push(...this.activeModifiers(c.effects, { kind: "cell", id: piece.cell }, piece));
    }
    if (s.effects.length) out.push(...this.activeModifiers(s.effects, { kind: "game" }, piece));
    return out;
  }

  playerModifiers(playerId: string): EffectModifier[] {
    const s = this.rt.host.state;
    if (s.counters.effect === 0) return [];
    const p = s.players[playerId];
    if (!p) return [];
    const out = this.activeModifiers(p.effects, { kind: "player", id: playerId });
    if (s.effects.length) out.push(...this.activeModifiers(s.effects, { kind: "game" }));
    return out;
  }

  /** Signature of the effects that can change a piece's movement (cache key). */
  signature(piece: PieceInstance): string {
    const s = this.rt.host.state;
    if (s.counters.effect === 0) return "";
    const parts = piece.effects.map((e) => `${e.effect}*${e.stacks}`);
    if (piece.owner) parts.push(...(s.players[piece.owner]?.effects ?? []).map((e) => `P${e.effect}*${e.stacks}`));
    if (piece.cell) parts.push(...(s.board.cells[piece.cell]?.effects ?? []).map((e) => `C${e.effect}*${e.stacks}`));
    parts.push(...s.effects.map((e) => `G${e.effect}*${e.stacks}`));
    return parts.join(",");
  }

  // ───────────────────────── duration bookkeeping ─────────────────────────

  private allTargets(): { target: EffectTarget; c: Container }[] {
    const s = this.rt.host.state;
    const out: { target: EffectTarget; c: Container }[] = [];
    if (s.effects.length) out.push({ target: { kind: "game" }, c: s as unknown as Container });
    for (const p of Object.values(s.pieces)) if (p.effects.length) out.push({ target: { kind: "piece", id: p.id }, c: p });
    for (const [id, c] of Object.entries(s.board.cells)) if (c.effects.length) out.push({ target: { kind: "cell", id }, c });
    for (const p of Object.values(s.players)) if (p.effects.length) out.push({ target: { kind: "player", id: p.id }, c: p });
    for (const t of Object.values(s.teams)) if (t.effects.length) out.push({ target: { kind: "team", id: t.id }, c: t });
    return out;
  }

  private ownerOf(target: EffectTarget): string | null {
    const s = this.rt.host.state;
    if (target.kind === "piece") return s.pieces[target.id]?.owner ?? null;
    if (target.kind === "player") return target.id;
    if (target.kind === "cell") return s.board.cells[target.id]?.owner ?? null;
    return null;
  }

  /** Advances durations for a time unit and expires finished or removed effects. */
  advance(unit: "turns" | "ownerTurns" | "rounds" | "plies" | "activations" | "ms", ctx: { player?: string | null } = {}): void {
    const s = this.rt.host.state;
    if (s.counters.effect === 0) return;
    const w = this.rt.host.writer;
    for (const { target, c } of this.allTargets()) {
      for (const inst of [...c.effects]) {
        const def = this.def(inst.effect);
        const d = def.duration as { unit?: string } | undefined;
        const u = d?.unit ?? "permanent";
        let remaining = inst.remaining;
        if (u === unit && remaining !== null) {
          if (unit === "ownerTurns" && ctx.player !== this.ownerOf(target)) continue;
          // Turn-based durations count whole turns after the one in which the effect was applied
          // ("frozen for 1 turn" applied during a turn lasts through the owner's next turn).
          if ((unit === "turns" || unit === "ownerTurns") && inst.appliedTurn === s.control.turnNumber) continue;
          if (unit === "ms") {
            const elapsed = this.rt.now() - Number(inst.vars.appliedAtMs ?? 0);
            remaining = Math.max(0, (inst.remaining ?? 0) - elapsed);
            if (remaining > 0) continue;
          } else remaining = remaining - 1;
          const idx = c.effects.indexOf(inst);
          w.set(c.effects, idx, { ...inst, remaining });
        }
        if (remaining !== null && remaining <= 0) this.expire(target, c.effects.find((e) => e.id === inst.id)!, "duration");
      }
    }
    this.checkRemovalConditions();
  }

  checkRemovalConditions(): void {
    const s = this.rt.host.state;
    if (s.counters.effect === 0) return;
    for (const { target, c } of this.allTargets()) {
      for (const inst of [...c.effects]) {
        const def = this.def(inst.effect);
        if (def.removeWhen === undefined) continue;
        const ev = this.rt.host.world.evaluator(s, { purity: "pure" });
        if (ev.evaluate(this.rt.host.world.expandCondition(def.removeWhen), this.bindingsFor(target, inst)) === true) this.expire(target, inst, "condition");
      }
    }
  }

  /** Spends one activation of an effect (e.g. a capture prevented by immunity). */
  consumeActivation(target: EffectTarget, effectId: string): void {
    const c = this.container(target);
    const inst = c.effects.find((e) => e.effect === effectId);
    if (!inst) return;
    const d = this.def(effectId).duration as { unit?: string } | undefined;
    if (d?.unit !== "activations" || inst.remaining === null) return;
    const remaining = inst.remaining - 1;
    if (remaining <= 0) this.expire(target, inst, "activations");
    else this.rt.host.writer.set(c.effects, c.effects.indexOf(inst), { ...inst, remaining });
  }

  /** Effects whose definition lists `expireOn` events are removed when such an event concerns their target. */
  handleEvent(event: GameEvent): void {
    const s = this.rt.host.state;
    if (s.counters.effect === 0) return;
    const ids = new Set<string>();
    for (const v of Object.values(event.payload)) if (v && typeof v === "object" && "id" in (v as object)) ids.add((v as { id: string }).id);
    for (const { target, c } of this.allTargets()) {
      for (const inst of [...c.effects]) {
        const on = (this.def(inst.effect).expireOn ?? []) as string[];
        if (!on.includes(event.type)) continue;
        if (target.kind === "game" || ids.size === 0 || ids.has(target.id)) this.expire(target, inst, event.type);
      }
    }
  }

  /** All event types any effect wants to expire on (for handler registration). */
  expireEvents(): string[] {
    const out = new Set<string>();
    for (const [id, d] of Object.entries(this.rt.host.world.snapshot.definitions)) if (id.includes(":effect/")) for (const e of (d.expireOn ?? []) as string[]) out.add(e);
    return [...out];
  }
}
