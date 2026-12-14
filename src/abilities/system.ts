/**
 * Abilities (spec §19): player or piece actions that are not ordinary moves.
 *
 * An ability definition declares activation conditions, multi-stage targets (each stage lists
 * candidates by expression and filters them by condition, seeing earlier choices), costs paid
 * from variables, cooldown (turns), limited uses, the phases where it is available, whether it
 * consumes a turn, and the actions it runs. Every valid activation is a legal GameAction, so the
 * UI can generate buttons/targeting and bots can consider abilities like any other action.
 */
import { matchesSelector, type PieceSelector } from "../rules/compile.js";
import type { ActionExecutor } from "../actions/executor.js";
import { ActionError, type ActionHost } from "../actions/types.js";
import { EngineError, LimitExceededError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import { isDynamic } from "../expressions/syntax.js";
import { isRef, makeRef, refId } from "../expressions/values.js";
import type { EffectSystem } from "../effects/system.js";
import { modifyVariable } from "../variables/operations.js";
import type { VariableScope } from "../variables/catalog.js";
import type { AbilityProvider } from "../rules/engine.js";
import type { GameAction } from "../rules/types.js";

interface TargetSpec {
  name: string;
  kind: "piece" | "cell" | "player" | "direction" | "option";
  from: unknown;
  filter?: unknown;
}

export class AbilitySystem implements AbilityProvider {
  constructor(
    private readonly host: ActionHost,
    private readonly executor: ActionExecutor,
    private readonly effects: EffectSystem,
    private readonly phase: () => string,
    /** Player abilities granted by the gamemode (player → ability ids). */
    private readonly grants: Record<string, string[]>,
    /** Piece abilities granted by the gamemode to pieces matching a selector (e.g. by tag). */
    private readonly pieceGrants: { ability: string; pieces: PieceSelector; players?: string[] }[] = [],
  ) {}

  private def(id: string): JsonObject {
    const d = this.host.world.snapshot.definitions[id];
    if (!d || !id.includes(":ability/")) throw new EngineError("abilities.unknown", `Ability "${id}" is not part of this game's rules`);
    return d;
  }

  /** (ability, source piece or null) pairs available to a player. */
  available(player: string): { ability: string; source: string | null }[] {
    const s = this.host.state;
    const out: { ability: string; source: string | null }[] = [];
    const seen = new Set<string>();
    const add = (ability: string, source: string | null) => {
      const k = `${ability}|${source}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ ability, source });
    };
    for (const a of [...(this.grants[player] ?? []), ...(s.players[player]?.abilities ?? [])]) add(a, null);
    for (const m of this.effects.playerModifiers(player)) if (m.type === "grantAbility") add(String(m.ability), null);
    if (this.effects.playerModifiers(player).some((m) => m.type === "preventAbilities")) return [];
    for (const p of Object.values(s.pieces)) {
      if (p.location !== "board" || p.owner !== player) continue;
      const t = this.host.world.pieceType(p.type);
      for (const a of (t.def.abilities ?? []) as string[]) add(a, p.id);
      for (const g of this.pieceGrants) if ((!g.players || g.players.includes(player)) && matchesSelector(g.pieces, p, t.tags)) add(g.ability, p.id);
      for (const m of this.effects.pieceModifiers(p)) if (m.type === "grantAbility") add(String(m.ability), p.id);
    }
    return out;
  }

  private usesKey(ability: string, player: string, source: string | null): string {
    return `${ability}|${source ?? player}`;
  }

  private baseBindings(player: string, source: string | null): Record<string, unknown> {
    const s = this.host.state;
    return {
      state: makeRef("state", "state"),
      params: s.params,
      player: makeRef("player", player),
      actingPlayer: makeRef("player", player),
      source: source ? makeRef("piece", source) : null,
      piece: source ? makeRef("piece", source) : null,
      owner: makeRef("player", player),
    };
  }

  private canAfford(def: JsonObject, player: string, source: string | null): boolean {
    const ev = this.host.world.evaluator(this.host.state, { purity: "pure" });
    for (const c of (def.cost ?? []) as { scope: string; key: string; amount: unknown }[]) {
      const target = c.scope === "piece" ? source : player;
      const amount = Number(isDynamic(c.amount) ? ev.evaluate(c.amount, this.baseBindings(player, source)) : c.amount);
      const have = ev.evaluate({ op: "variable", scope: c.scope, key: c.key, target }, {});
      if (typeof have !== "number" || have < amount) return false;
    }
    return true;
  }

  /** Display status of every ability available to a player (remaining uses / cooldown turns). */
  status(player: string): { ability: string; source: string | null; usesLeft: number | null; cooldownLeft: number; affordable: boolean }[] {
    const s = this.host.state;
    return this.available(player).map(({ ability, source }) => {
      const def = this.def(ability);
      const use = s.abilityUses[this.usesKey(ability, player, source)];
      const usesLeft = def.maxUses !== undefined ? Math.max(0, Number(def.maxUses) - (use?.uses ?? 0)) : null;
      const since = use ? (s.players[player]?.turnsTaken ?? 0) - use.lastTurn : Infinity;
      const cooldownLeft = def.cooldownTurns !== undefined && use ? Math.max(0, Number(def.cooldownTurns) - since + 1) : 0;
      return { ability, source, usesLeft, cooldownLeft, affordable: this.canAfford(def, player, source) };
    });
  }

  legal(player: string): GameAction[] {
    const s = this.host.state;
    const world = this.host.world;
    const out: GameAction[] = [];
    const limit = world.limits.candidatesPerPiece;
    for (const { ability, source } of this.available(player)) {
      const def = this.def(ability);
      if (Array.isArray(def.phases) && !(def.phases as string[]).includes(this.phase())) continue;
      const use = s.abilityUses[this.usesKey(ability, player, source)];
      if (def.maxUses !== undefined && (use?.uses ?? 0) >= Number(def.maxUses)) continue;
      // Cooldown counts the owner's own turns: used on own turn k, usable again from own turn k + N + 1.
      if (def.cooldownTurns !== undefined && use && (s.players[player]?.turnsTaken ?? 0) - use.lastTurn <= Number(def.cooldownTurns)) continue;
      if (!this.canAfford(def, player, source)) continue;
      const ev = world.evaluator(s, { purity: "pure" });
      const base = this.baseBindings(player, source);
      if (def.activation !== undefined && ev.evaluate(world.expandCondition(def.activation), base) !== true) continue;
      const specs = (def.targets ?? []) as unknown as TargetSpec[];
      const combos: Record<string, unknown>[] = [];
      const walk = (i: number, chosen: Record<string, unknown>) => {
        if (combos.length > limit) throw new LimitExceededError("candidatesPerPiece", combos.length, limit);
        if (i === specs.length) {
          combos.push(chosen);
          return;
        }
        const spec = specs[i]!;
        const bindings = { ...base, ...chosen, targets: chosen };
        const candidates = ev.evaluate(spec.from, bindings);
        if (!Array.isArray(candidates)) throw new EngineError("abilities.targets", `Targets "${spec.name}" of ability "${def.name}" must be a list`);
        for (const c of candidates) {
          if (spec.filter !== undefined && ev.evaluate(world.expandCondition(spec.filter), { ...bindings, candidate: c }) !== true) continue;
          walk(i + 1, { ...chosen, [spec.name]: c });
        }
      };
      walk(0, {});
      for (const targets of combos) {
        const tkey = Object.entries(targets).map(([k, v]) => `${k}=${isRef(v) ? v.id : JSON.stringify(v)}`).join(",");
        out.push({
          kind: "ability",
          key: `a:${ability}:${source ?? player}:${tkey}`,
          player,
          ability,
          source,
          piece: source ?? undefined,
          to: (() => {
            const first = Object.values(targets).find((v) => isRef(v, "cell")) as { id: string } | undefined;
            return first?.id;
          })(),
          targets,
          tags: ["ability", ...((def.tags as string[] | undefined) ?? [])],
          captures: [],
          consumesTurn: def.consumesTurn !== false,
        });
      }
    }
    return out;
  }

  execute(action: GameAction): void {
    const host = this.host;
    const def = this.def(action.ability!);
    const player = action.player;
    const source = action.source ?? null;
    const base = { ...this.baseBindings(player, source), ...(action.targets ?? {}), targets: action.targets ?? {} };
    if (host.bus.hasListeners("ability.activated", "before", host.writer.inSimulation)) {
      if (host.emit("ability.activated", "before", { ability: action.ability, actingPlayer: makeRef("player", player) }).cancelled) throw new ActionError("Ability cancelled", "ability");
    }
    for (const c of (def.cost ?? []) as { scope: string; key: string; amount: unknown }[]) {
      const target = c.scope === "piece" ? source : player;
      const ev = host.world.evaluator(host.state, { purity: "pure" });
      const amount = Number(isDynamic(c.amount) ? ev.evaluate(c.amount, base) : c.amount);
      modifyVariable(host.world.variables, host.writer, c.scope as VariableScope, c.key, target, "subtract", amount);
    }
    const key = this.usesKey(action.ability!, player, source);
    const prev = host.state.abilityUses[key];
    host.writer.set(host.state.abilityUses, key, { uses: (prev?.uses ?? 0) + 1, lastTurn: host.state.players[player]?.turnsTaken ?? 0 });
    // The ability's visual, on its piece (or its first cell target), before its actions change the board.
    if (def.visual !== undefined && !host.writer.inSimulation && host.presentation) {
      const spec = (typeof def.visual === "string" ? host.world.snapshot.definitions[def.visual] : def.visual) as Record<string, unknown> | undefined;
      const cell = source ? host.state.pieces[source]?.cell : (Object.values(action.targets ?? {}).find((v) => isRef(v, "cell")) as { id: string } | undefined)?.id;
      if (spec) host.presentation.push({ kind: "visual", data: { style: "highlight", ...spec, cells: cell ? [cell] : [], pieces: source ? [source] : [] } });
    }
    this.executor.execute(host, def.actions, base);
    if (host.bus.hasListeners("ability.activated", "after", host.writer.inSimulation)) host.emit("ability.activated", "after", { ability: action.ability, actingPlayer: makeRef("player", player) });
    if (host.bus.hasListeners("ability.completed", "after", host.writer.inSimulation)) host.emit("ability.completed", "after", { ability: action.ability, actingPlayer: makeRef("player", player) });
  }
}

export { refId };
