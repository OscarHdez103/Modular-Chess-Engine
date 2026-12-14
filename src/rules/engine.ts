/**
 * Rules engine (spec §20): legal-action generation on top of the generic movement system.
 *
 *  Level 1 geometric   – movement.generate(…, "premoves") ignores occupancy and blockers
 *  Level 2 pseudo-legal – pseudoLegal(): movement candidates (+ ruleset additions/modifiers,
 *                         effect modifiers), drops, abilities, pass; promotion choices expanded
 *  Level 3 threats      – threatMap() / isThreatened() (pseudo-legal attacks)
 *  Level 4 legal        – legal(): each pseudo-legal action is executed in a rolled-back
 *                         simulation; the royal-safety rule and custom legality conditions are
 *                         checked on the result; action filters (e.g. mandatory capture) apply
 *  Level 5 premoves     – premoves(): geometric moves of the player's pieces, validated later
 *
 * Nothing here knows about a particular gamemode: every behaviour comes from compiled rulesets.
 */
import { tagsMatch, type TagMatch } from "../core/tags.js";
import { toAbsolute } from "../board/orientation.js";
import type { ActionExecutor } from "../actions/executor.js";
import { capturePiece, dropFromReserve, reserveTypeResolver, movePieceTo, moveTogether, transformPiece } from "../actions/piece-ops.js";
import { ActionError, type ActionHost } from "../actions/types.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import type { GameServices } from "../expressions/registry.js";
import { makeRef, refId } from "../expressions/values.js";
import type { EffectModifier, EffectSystem } from "../effects/system.js";
import { compileRule, compileRules, recomputeSimple, type MovementGenerator, type RuleProvider } from "../movement/generator.js";
import type { CompiledRule, MoveCandidate } from "../movement/types.js";
import { occupantRelation } from "../state/relations.js";
import type { GameState, PieceInstance } from "../state/types.js";
import type { GameWorld } from "../state/world.js";
import { matchesSelector, type CompiledRuleset, type PieceSelector, type RuleEntryBase } from "./compile.js";
import { actionSummary, type GameAction } from "./types.js";

export interface AbilityProvider {
  legal(player: string): GameAction[];
  execute(action: GameAction): void;
}

export interface RulesContext {
  world: GameWorld;
  host: ActionHost;
  executor: ActionExecutor;
  effects: EffectSystem;
  movement: MovementGenerator;
  abilities?: AbilityProvider;
  /** Action kinds permitted in the current control phase. */
  permits(): ReadonlySet<string>;
  /** Players who may act right now (normally the current player; several in simultaneous phases). */
  actingPlayers(): string[];
  clockRemaining(player: string): number | null;
  positionCount(): number;
}

interface Transformation {
  entry: RuleEntryBase;
  options: string[];
  mode: "mandatory" | "optional" | "automatic" | "random";
  preserve: boolean;
}

const STATE_REF = makeRef("state", "state");

export class RulesEngine implements RuleProvider, GameServices {
  private readonly ruleCache = new Map<string, CompiledRule[]>();
  private readonly plainCache = new Map<string, Map<string | null, CompiledRule[]>>();
  private readonly royalCache = new Map<string, boolean>();
  private readonly profileCache = new WeakMap<CompiledRule[], Map<string, AttackProfile>>();
  private lastProfile: { rules: CompiledRule[] | null; f: unknown; r: unknown; prof: AttackProfile | null } = { rules: null, f: null, r: null, prof: null };
  private readonly plainProfiles = new Map<string, Map<string | null, AttackProfile>>();
  private reverse: ReverseIndex | null = null;
  private profilesEpoch = 0;
  private readonly generatedTransforms = new WeakMap<GameAction, Transformation[]>();
  private ownerIndex: { state: GameState | null; epoch: number; byPlayer: Map<string, string[]>; royals: Map<string, string[]> } = { state: null, epoch: -1, byPlayer: new Map(), royals: new Map() };
  private entryCache: { toggles: string; byType: Map<string, RuleEntryBase[]> } | null = null;
  private readonly baseRules = new Map<string, CompiledRule[]>();
  private legalCache: { version: number; player: string; actions: GameAction[] } | null = null;
  private legalDepth = 0;
  private threatDepth = 0;
  private readonly simpleTopology: boolean;
  /** Wrapping/static links but no occupancy rules: attacks can be tested by stepping through the topology. */
  private readonly steppableTopology: boolean;

  constructor(private readonly ctx: RulesContext, readonly rules: CompiledRuleset) {
    this.gated = rules.entries.filter((e) => e.when?.length);
    this.gatedMovement = this.gated.some((e) => e.type === "addMovement" || e.type === "modifyMovement");
    const topo = ctx.world.topology;
    // The arithmetic attack test is only valid on plain grids (no wrapping, links or occupancy rules).
    const occupancyRules = Object.values(ctx.host.state.board.cells).some((c) => c.occupancy);
    this.simpleTopology = !topo.wrapX && !topo.wrapY && !topo.hasLinks && !occupancyRules;
    this.steppableTopology = !occupancyRules;
    ctx.movement.provider = this;
    ctx.world.registerServices(ctx.host.state, this);
  }

  private get state(): GameState {
    return this.ctx.host.state;
  }

  private enabled(e: RuleEntryBase): boolean {
    if (this.state.toggles.rules[e.key] === false) return false;
    return !e.when || this.gateHolds(e);
  }

  /** Entries with conditions added by "amend" entries (empty for most games). */
  private readonly gated: RuleEntryBase[];
  private readonly gatedMovement: boolean;

  private gateHolds(e: RuleEntryBase): boolean {
    const world = this.ctx.world;
    const s = this.state;
    const ev = world.evaluator(s, { purity: "pure" });
    const player = s.control.currentPlayer;
    const bindings = { state: STATE_REF, params: s.params, player: player ? makeRef("player", player) : null };
    return e.when!.every((c) => ev.evaluate(world.expandCondition(c), bindings) === true);
  }

  /** Which amended entries apply right now, as a cache key part ("" when there are none). */
  private gateKey(): string {
    if (!this.gated.length) return "";
    let k = "|g:";
    for (const e of this.gated) k += this.gateHolds(e) ? "1" : "0";
    return k;
  }

  // ───────────── fog of war (visibility rule entries) ─────────────

  private fogCache: { version: number; byPlayer: Map<string, Set<string> | null> } | null = null;

  /** The fog settings of the enabled `visibility` entry (the last one wins); null = no fog. */
  fog(): { sight: string; distance: number; overlay: boolean; color?: string; opacity?: number; texture?: string; players: string[] | null } | null {
    const e = this.entries("visibility").at(-1) as (RuleEntryBase & { raw: Record<string, unknown> }) | undefined;
    if (!e) return null;
    const r = e.raw;
    const ev = (x: unknown, d: unknown) => {
      if (x === undefined) return d;
      try {
        return this.ctx.world.evaluator(this.state, { purity: "pure" }).evaluate(x, { state: STATE_REF, params: this.state.params });
      } catch {
        return d;
      }
    };
    return {
      sight: String(ev(r.sight, "moves")),
      distance: Number(ev(r.distance, 2)),
      overlay: ev(r.overlay, true) !== false,
      ...(typeof r.color === "string" ? { color: r.color } : {}),
      ...(typeof r.opacity === "number" ? { opacity: r.opacity } : {}),
      ...(typeof r.texture === "string" ? { texture: r.texture } : {}),
      players: Array.isArray(r.players) ? (r.players as string[]) : null,
    };
  }

  /**
   * The cells `player` can see (null = everything: no fog for them). Worked out only from the
   * player's own pieces: their cells, plus what each one sees — the cells it could move to or
   * capture on (its own movement rules, the board and obstructions), or every cell within the
   * sight distance.
   */
  visibleCells(player: string, state?: GameState): Set<string> | null {
    const fog = this.fog();
    if (!fog || (fog.players && !fog.players.includes(player))) return null;
    const live = !state || state === this.state;
    const version = this.ctx.host.writer.version;
    if (live) {
      if (!this.fogCache || this.fogCache.version !== version) this.fogCache = { version, byPlayer: new Map() };
      const hit = this.fogCache.byPlayer.get(player);
      if (hit !== undefined) return hit;
    }
    const st = state ?? this.state;
    const topo = this.ctx.world.topology;
    const out = new Set<string>();
    const own = Object.values(st.pieces).filter((p) => p.location === "board" && p.cell && p.owner === player);
    if (fog.sight === "distance") {
      const n = Math.max(0, Math.floor(fog.distance));
      const cells = Object.keys(st.board.cells).filter((c) => st.board.cells[c]!.exists);
      for (const p of own) {
        const o = topo.coordOf(p.cell!);
        if (!o) continue;
        for (const c of cells) {
          const k = topo.coordOf(c);
          if (k && Math.max(Math.abs(k[0] - o[0]), Math.abs(k[1] - o[1])) <= n) out.add(c);
        }
      }
    } else {
      for (const p of own) {
        out.add(p.cell!);
        try {
          for (const c of this.ctx.movement.generate(st, p.id, "moves")) if (c.to) out.add(c.to);
          for (const c of this.ctx.movement.generate(st, p.id, "threats")) if (c.to) out.add(c.to);
        } catch {
          /* a piece whose rules cannot run here sees only its own cell */
        }
      }
    }
    for (const p of own) out.add(p.cell!);
    if (live) this.fogCache!.byPlayer.set(player, out);
    return out;
  }

  entries(type: string): RuleEntryBase[] {
    const toggles = this.state.toggles.rules;
    let tkey = this.gateKey();
    if (!isEmptyObject(toggles)) for (const k in toggles) tkey += `${k}=${toggles[k]};`;
    if (!this.entryCache || this.entryCache.toggles !== tkey) {
      this.entryCache = { toggles: tkey, byType: new Map() };
      this.royalCache.clear(); // royal flags depend on the enabled royalPieces entries
    }
    let list = this.entryCache.byType.get(type);
    if (!list) this.entryCache.byType.set(type, (list = this.rules.byType(type).filter((e) => this.enabled(e))));
    return list;
  }

  // ───────────────────────── rule provider ─────────────────────────

  rulesFor(piece: PieceInstance, state: GameState): CompiledRule[] {
    const toggles = state.toggles.rules;
    const plain = state.counters.effect === 0 && isEmptyObject(toggles) && !this.gatedMovement;
    if (plain) {
      // Fast path: no effects ever applied and no runtime rule toggles.
      let byOwner = this.plainCache.get(piece.type);
      if (!byOwner) this.plainCache.set(piece.type, (byOwner = new Map()));
      let rules = byOwner.get(piece.owner);
      if (!rules) byOwner.set(piece.owner, (rules = this.buildRules(piece)));
      return rules;
    }
    const sig = this.ctx.effects.signature(piece);
    let tkey = this.gatedMovement ? this.gateKey() : "";
    for (const k in toggles) tkey += `${k}=${toggles[k]};`;
    const key = `${piece.type}|${piece.owner}|${sig}|${tkey}`;
    let rules = this.ruleCache.get(key);
    if (!rules) {
      rules = this.buildRules(piece);
      if (this.ruleCache.size > 5000) this.ruleCache.clear();
      this.ruleCache.set(key, rules);
    }
    return rules;
  }

  private buildRules(piece: PieceInstance): CompiledRule[] {
    const world = this.ctx.world;
    const tags = world.pieceType(piece.type).tags;
    const baseKey = `${piece.type}|${piece.owner}`;
    let rules = this.baseRules.get(baseKey);
    if (!rules) {
      rules = compileRules(world.pieceType(piece.type).def, world.expandCondition);
      for (const e of this.rules.byType("addMovement")) {
        if (!matchesSelector(e.raw.pieces as PieceSelector, piece, tags)) continue;
        const start = rules.length;
        ((e.raw.movementRules ?? []) as Record<string, unknown>[]).forEach((r, i) => rules!.push(compileRule(r, start + i, e.key, world.expandCondition)));
      }
      this.baseRules.set(baseKey, rules);
    }
    let out = rules.filter((r) => r.source === piece.type || this.enabled(this.rules.get(r.source.split("#")[0]!) ?? ({ key: r.source } as RuleEntryBase)));
    for (const e of this.entries("modifyMovement")) {
      if (!matchesSelector(e.raw.pieces as PieceSelector, piece, tags)) continue;
      const ids = e.raw.rules as string[] | undefined;
      const rtags = e.raw.ruleTags as string[] | undefined;
      out = out.map((r) => {
        if (ids && !ids.includes(r.id)) return r;
        if (rtags && !rtags.some((t) => r.tags.includes(t))) return r;
        const raw = patchRule(r.raw, e.raw.set as Record<string, unknown> | undefined);
        for (const u of (e.raw.unset ?? []) as string[]) delete raw[u];
        return compileRule(raw, r.index, r.source, world.expandCondition);
      });
    }
    // Effect modifiers.
    const mods = this.ctx.effects.pieceModifiers(piece);
    if (mods.length) out = applyEffectModifiers(out, mods, piece, world);
    return out;
  }

  // ───────────────────────── threats ─────────────────────────

  private hostile(attacker: PieceInstance, perspective: string | null, byPlayers: string[] | null): boolean {
    if (byPlayers) return attacker.owner !== null && byPlayers.includes(attacker.owner);
    const s = this.state;
    if (attacker.owner === null || perspective === null) return false;
    if (isEmptyObject(s.relationships) && isEmptyObject(s.teams)) return attacker.owner !== perspective;
    return occupantRelation(s, perspective, attacker.owner) === "enemy";
  }

  isThreatened(cell: string, byPlayers: string[] | null, perspective: string | null): boolean {
    return this.attackersOf(cell, byPlayers, perspective ?? this.state.control.currentPlayer, true).length > 0;
  }

  attackers(cell: string, byPlayers: string[] | null, perspective: string | null): string[] {
    return this.attackersOf(cell, byPlayers, perspective ?? this.state.control.currentPlayer, false);
  }

  private attackersOf(cell: string, byPlayers: string[] | null, perspective: string | null, first: boolean): string[] {
    if (this.threatDepth > 4) throw new EngineError("rules.recursive-threats", "Threat evaluation recursed too deeply (a threat rule condition asks about threats).");
    this.threatDepth++;
    try {
      const state = this.state;
      const topo = this.ctx.world.topology;
      const target = topo.coordOf(cell);
      if (!target) return [];
      const simple = this.simpleTopology && isEmptyObject(state.board.links);
      if (simple && state.counters.effect === 0 && isEmptyObject(state.toggles.rules)) return this.reverseAttackers(cell, target, byPlayers, perspective, first);
      const out: string[] = [];
      for (const id in state.pieces) {
        const p = state.pieces[id]!;
        if (p.location !== "board" || !p.cell || p.cell === cell) continue;
        if (!this.hostile(p, perspective, byPlayers)) continue;
        if (this.pieceAttacks(p, cell, target, simple)) {
          out.push(p.id);
          if (first) return out;
        }
      }
      return out;
    } finally {
      this.threatDepth--;
    }
  }

  private plainProfile(type: string, owner: string | null): AttackProfile {
    const oe = this.ctx.host.writer.orientationEpoch;
    if (oe !== this.profilesEpoch) {
      this.profilesEpoch = oe;
      this.plainProfiles.clear();
      this.reverse = null;
    }
    let byOwner = this.plainProfiles.get(type);
    if (!byOwner) this.plainProfiles.set(type, (byOwner = new Map()));
    let prof = byOwner.get(owner);
    if (!prof) {
      const synthetic = { id: "", type, owner } as unknown as PieceInstance;
      const rules = this.rulesFor(synthetic, this.state);
      const o = owner ? this.state.players[owner] : undefined;
      const fwd = (o?.forward ?? DEFAULT_FORWARD) as [number, number];
      const rgt = (o?.right ?? DEFAULT_RIGHT) as [number, number];
      prof = this.attackProfile(rules, { forward: fwd, right: rgt }, orientKey(fwd, rgt));
      byOwner.set(owner, prof);
    }
    return prof;
  }

  /**
   * Union of every attack vector any (piece type, owner) can make, for reverse scanning from the
   * target. Valid while rules depend only on (type, owner): no effects and no runtime rule toggles.
   */
  private reverseIndex(): ReverseIndex {
    const players = Object.keys(this.state.players);
    this.plainProfile(this.ctx.world.pieceTypes.keys().next().value as string, null); // syncs the orientation epoch
    if (this.reverse && this.reverse.players === players.length) return this.reverse;
    const leaps = new Map<number, [number, number]>();
    const rays = new Map<number, [number, number]>();
    const slow = new Set<string>();
    const owners: (string | null)[] = [...players, null];
    for (const type of this.ctx.world.pieceTypes.keys()) {
      for (const owner of owners) {
        const prof = this.plainProfile(type, owner);
        for (const k of prof.leaps) leaps.set(k, [Math.floor(k / 8192) - 4096, (k % 8192) - 4096]);
        for (const r of prof.rays) if (r.vx !== 0 || r.vy !== 0) rays.set(vecKey(r.vx, r.vy), [r.vx, r.vy]);
        if (prof.slow.length) slow.add(`${type}|${owner}`);
      }
    }
    this.reverse = { players: players.length, leaps: [...leaps.values()], rays: [...rays.values()], slow };
    return this.reverse;
  }

  private reverseAttackers(cell: string, target: [number, number], byPlayers: string[] | null, perspective: string | null, first: boolean, overlay?: Overlay): string[] {
    const state = this.state;
    const topo = this.ctx.world.topology;
    const idx = this.reverseIndex();
    const out: string[] = [];
    const base = state.occupancy;
    const occAt = (c: string): string | undefined => (overlay ? (c === overlay.placed ? overlay.placedId : c === overlay.vacated ? undefined : base[c]) : base[c]);
    const tx = target[0];
    const ty = target[1];
    if (usable(state, cell)) {
      for (const v of idx.leaps) {
        const src = topo.idAt([tx - v[0], ty - v[1]]);
        if (!src) continue;
        const occ = occAt(src);
        if (occ === undefined) continue;
        const p = state.pieces[occ]!;
        if (!this.hostile(p, perspective, byPlayers)) continue;
        if (this.plainProfile(p.type, p.owner).leaps.has(vecKey(v[0], v[1]))) {
          out.push(p.id);
          if (first) return out;
        }
      }
      const maxLen = this.ctx.world.limits.rayLength;
      for (const v of idx.rays) {
        let x = tx;
        let y = ty;
        for (let k = 1; k <= maxLen; k++) {
          x -= v[0];
          y -= v[1];
          const src = topo.idAt([x, y]);
          if (!src) break;
          const occ = occAt(src);
          if (occ === undefined) {
            if (!usable(state, src)) break;
            continue;
          }
          const p = state.pieces[occ]!;
          if (this.hostile(p, perspective, byPlayers)) {
            for (const r of this.plainProfile(p.type, p.owner).rays) {
              if (r.vx === v[0] && r.vy === v[1] && k >= r.min && k <= r.max) {
                if (!out.includes(p.id)) out.push(p.id);
                if (first) return out;
                break;
              }
            }
          }
          break;
        }
      }
    }
    if (idx.slow.size > 0) {
      if (overlay) throw new EngineError("rules.internal", "Virtual attack scan requires simple threats only");
      for (const id in state.pieces) {
        const p = state.pieces[id]!;
        if (p.location !== "board" || !p.cell || p.cell === cell || !idx.slow.has(`${p.type}|${p.owner}`)) continue;
        if (!this.hostile(p, perspective, byPlayers)) continue;
        if (out.includes(p.id)) continue;
        for (const c of this.ctx.movement.generate(state, p.id, "threats", this.plainProfile(p.type, p.owner).slow)) {
          if (c.to === cell) {
            out.push(p.id);
            if (first) return out;
            break;
          }
        }
      }
    }
    if (out.length > 1) {
      // Same order as a forward scan over the piece table (deterministic, creation order).
      const order = Object.keys(state.pieces);
      out.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    }
    return out;
  }

  /** Precomputed attack profile of a rule list for one orientation (simple leap/ray rules only). */
  private attackProfile(rules: CompiledRule[], orientation: { forward: [number, number]; right: [number, number] }, okey: string): AttackProfile {
    let byOrient = this.profileCache.get(rules);
    if (!byOrient) this.profileCache.set(rules, (byOrient = new Map()));
    let prof = byOrient.get(okey);
    if (prof) return prof;
    prof = { leaps: new Set(), leapVecs: [], rays: [], slow: [] };
    for (const r of rules) {
      if (!r.threatens) continue;
      if (!r.simple) {
        prof.slow.push(r);
        continue;
      }
      let vectors = r.absCache.get(okey);
      if (!vectors) {
        vectors = r.frame === "relative" ? r.vectors.map((v) => toAbsolute(v, orientation)) : r.vectors;
        r.absCache.set(okey, vectors);
      }
      if (r.type === "leap") {
        for (const v of vectors) {
          if (!prof.leaps.has(vecKey(v[0], v[1]))) prof.leapVecs.push(v);
          prof.leaps.add(vecKey(v[0], v[1]));
        }
      }
      else {
        const min = r.minSteps === "unlimited" ? 1 : (r.minSteps as number);
        const max = r.maxSteps === "unlimited" ? this.ctx.world.limits.rayLength : (r.maxSteps as number);
        for (const v of vectors) prof.rays.push({ vx: v[0], vy: v[1], min, max });
      }
    }
    prof.simpleRules = rules.filter((r) => r.threatens && r.simple);
    byOrient.set(okey, prof);
    return prof;
  }

  private pieceAttacks(p: PieceInstance, cell: string, target: [number, number], simple: boolean): boolean {
    const state = this.state;
    const topo = this.ctx.world.topology;
    const rules = this.rulesFor(p, state);
    const o = topo.coordOf(p.cell!)!;
    const owner = p.owner ? state.players[p.owner] : undefined;
    const fwd = (owner?.forward ?? DEFAULT_FORWARD) as [number, number];
    const rgt = (owner?.right ?? DEFAULT_RIGHT) as [number, number];
    let prof = this.lastProfile.rules === rules && this.lastProfile.f === fwd && this.lastProfile.r === rgt ? this.lastProfile.prof : null;
    if (!prof) {
      prof = this.attackProfile(rules, { forward: fwd, right: rgt }, orientKey(fwd, rgt));
      this.lastProfile = { rules, f: fwd, r: rgt, prof };
    }
    if (!simple) {
      if (this.steppableTopology && isEmptyObject(state.board.links)) {
        // Wrapping edges / static links: follow the topology step by step (no candidate lists).
        for (const v of prof.leapVecs) if (topo.step(p.cell!, v) === cell && usable(state, cell)) return true;
        for (const ray of prof.rays) {
          let cur: string | undefined = p.cell!;
          for (let i = 1; i <= ray.max; i++) {
            cur = topo.step(cur, [ray.vx, ray.vy]);
            if (!cur || cur === p.cell) break;
            if (cur === cell) {
              if (i >= ray.min && usable(state, cell)) return true;
              break;
            }
            if (!isEmptyCell(state, cur)) break;
          }
        }
        if (prof.slow.length > 0) for (const c of this.ctx.movement.generate(state, p.id, "threats", prof.slow)) if (c.to === cell) return true;
        return false;
      }
      // Dynamic links or occupancy rules can change geometry: use full generation for every threatening rule.
      for (const c of this.ctx.movement.generate(state, p.id, "threats", [...prof.simpleRules!, ...prof.slow])) if (c.to === cell) return true;
      return false;
    }
    const dx = target[0] - o[0];
    const dy = target[1] - o[1];
    if (prof.leaps.has(vecKey(dx, dy)) && usable(state, cell)) return true;
    for (const ray of prof.rays) {
      const vx = ray.vx;
      const vy = ray.vy;
      let k: number;
      if (vx === 0) {
        if (dx !== 0 || vy === 0 || dy % vy !== 0) continue;
        k = dy / vy;
      } else {
        if (dx % vx !== 0) continue;
        k = dx / vx;
        if (dy !== k * vy) continue;
      }
      if (k < 1 || k < ray.min || k > ray.max) continue;
      let clear = true;
      let x = o[0];
      let y = o[1];
      for (let i = 1; i < k; i++) {
        x += vx;
        y += vy;
        const id = topo.idAt([x, y]);
        if (!id || !isEmptyCell(state, id)) {
          clear = false;
          break;
        }
      }
      if (clear && usable(state, cell)) return true;
    }
    if (prof.slow.length > 0) for (const c of this.ctx.movement.generate(state, p.id, "threats", prof.slow)) if (c.to === cell) return true;
    return false;
  }

  threatMap(player: string): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const p of Object.values(this.state.pieces)) {
      if (p.location !== "board" || p.owner !== player) continue;
      for (const c of this.ctx.movement.generate(this.state, p.id, "threats")) {
        const list = out.get(c.to) ?? [];
        if (!list.includes(p.id)) list.push(p.id);
        out.set(c.to, list);
      }
    }
    return out;
  }

  // ───────────────────────── royal pieces & check ─────────────────────────

  isRoyal(p: PieceInstance): boolean {
    const sel = this.entries("royalPieces");
    const key = `${p.type}|${p.owner}`;
    let r = this.royalCache.get(key);
    if (r === undefined) {
      const t = this.ctx.world.pieceType(p.type);
      r = sel.length === 0 ? t.royal : sel.some((e) => matchesSelector(e.raw.pieces as PieceSelector, p, t.tags));
      this.royalCache.set(key, r);
    }
    return r;
  }

  /** Ids of a player's pieces on the board, cached until a piece is added/removed or changes type, owner or location. */
  boardPieceIds(player: string): string[] {
    const s = this.state;
    const epoch = this.ctx.host.writer.pieceEpoch;
    if (this.ownerIndex.state !== s || this.ownerIndex.epoch !== epoch) this.ownerIndex = { state: s, epoch, byPlayer: new Map(), royals: new Map() };
    let ids = this.ownerIndex.byPlayer.get(player);
    if (!ids) {
      ids = [];
      for (const id in s.pieces) {
        const p = s.pieces[id]!;
        if (p.location === "board" && p.owner === player) ids.push(id);
      }
      this.ownerIndex.byPlayer.set(player, ids);
    }
    return ids;
  }

  royalsOf(player: string): PieceInstance[] {
    const s = this.state;
    const toggles = s.toggles.rules;
    let tkey = "";
    if (!isEmptyObject(toggles)) for (const k in toggles) tkey += `${k}=${toggles[k]};`;
    const ids = this.boardPieceIds(player);
    const cacheKey = `${player}|${tkey}`;
    let royalIds = this.ownerIndex.royals.get(cacheKey);
    if (!royalIds) {
      royalIds = ids.filter((id) => this.isRoyal(s.pieces[id]!));
      this.ownerIndex.royals.set(cacheKey, royalIds);
    }
    return royalIds.map((id) => s.pieces[id]!);
  }

  inCheck(player: string): boolean {
    return this.royalsOf(player).some((k) => this.isThreatened(k.cell!, null, player));
  }

  checkers(player: string): string[] {
    const out = new Set<string>();
    for (const k of this.royalsOf(player)) for (const a of this.attackers(k.cell!, null, player)) out.add(a);
    return [...out];
  }

  private royalSafe(player: string): boolean {
    const entry = this.entries("royalSafety").at(-1);
    const mode = (entry?.raw.mode as string | undefined) ?? "ignore";
    let ok = true;
    if (mode !== "ignore" && mode !== "custom") {
      const royals = this.royalsOf(player);
      if (royals.length > 0) {
        const attacked = (k: PieceInstance) => this.isThreatened(k.cell!, null, player);
        if (mode === "all") ok = royals.every((k) => !attacked(k));
        else if (mode === "atLeastOne") ok = royals.some((k) => !attacked(k));
        else if (mode === "one") ok = !attacked(royals.slice().sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))[0]!);
      }
    }
    if (ok && entry?.raw.condition !== undefined) {
      const ev = this.ctx.world.evaluator(this.state, { purity: "pure" });
      ok = ev.evaluate(this.ctx.world.expandCondition(entry.raw.condition), { state: STATE_REF, params: this.state.params, player: makeRef("player", player) }) === true;
    }
    return ok;
  }

  // ───────────────────────── action generation ─────────────────────────

  /** Applicable transformations (promotion etc.) for a move candidate, evaluated before the move. */
  transformationsFor(c: MoveCandidate, piece: PieceInstance): Transformation[] {
    const out: Transformation[] = [];
    const world = this.ctx.world;
    const tags = world.pieceType(piece.type).tags;
    let evaluator: ReturnType<typeof world.evaluator> | null = null;
    for (const e of this.entries("transformation")) {
      if (!matchesSelector(e.raw.pieces as PieceSelector, piece, tags)) continue;
      const ev = (evaluator ??= world.evaluator(this.state, { purity: "pure" }));
      const bindings = {
        state: STATE_REF,
        params: this.state.params,
        piece: makeRef("piece", piece.id),
        owner: piece.owner ? makeRef("player", piece.owner) : null,
        player: piece.owner ? makeRef("player", piece.owner) : null,
        origin: makeRef("cell", c.from),
        destination: makeRef("cell", c.to),
        captured: c.captures.map((x) => makeRef("piece", x)),
        tags: c.tags,
      };
      if (e.raw.when !== undefined && ev.evaluate(world.expandCondition(e.raw.when), bindings) !== true) continue;
      let options = (e.raw.options as string[] | undefined) ?? [];
      if (e.raw.optionsFrom !== undefined) {
        const v = ev.evaluate(e.raw.optionsFrom, bindings);
        if (!Array.isArray(v)) throw new EngineError("rules.transformation", `optionsFrom of "${e.key}" must produce a list of piece types`);
        options = v.map((x) => (typeof x === "string" ? x : (x as { id: string }).id));
      }
      if (e.raw.optionTags !== undefined) {
        const extra = [...this.optionTypesFor(e.raw.optionTags as TagMatch)].filter((t) => !options.includes(t));
        options = [...options, ...extra];
      }
      if (options.length === 0) continue;
      out.push({ entry: e, options, mode: (e.raw.mode as Transformation["mode"]) ?? "mandatory", preserve: e.raw.preserveState === true });
    }
    return out;
  }

  /** Options of each choice a movement rule asks with this move (values as text). */
  ruleChoiceOptions(c: MoveCandidate, piece: PieceInstance): { key: string; prompt: string; options: { value: string; raw: unknown; label: string }[] }[] {
    if (!c.choices) return [];
    const world = this.ctx.world;
    let ev: ReturnType<typeof world.evaluator> | null = null;
    const out: { key: string; prompt: string; options: { value: string; raw: unknown; label: string }[] }[] = [];
    for (const spec of c.choices) {
      let opts: { value: unknown; label?: string }[] = spec.options ?? [];
      if (spec.optionsFrom !== undefined) {
        ev ??= world.evaluator(this.state, { purity: "pure" });
        const v = ev.evaluate(spec.optionsFrom, {
          state: STATE_REF,
          params: this.state.params,
          piece: makeRef("piece", piece.id),
          owner: piece.owner ? makeRef("player", piece.owner) : null,
          player: piece.owner ? makeRef("player", piece.owner) : null,
          origin: makeRef("cell", c.from),
          destination: makeRef("cell", c.to),
          captured: c.captures.map((x) => makeRef("piece", x)),
        });
        if (!Array.isArray(v)) throw new EngineError("rules.move-choice", `optionsFrom of choice "${spec.key}" must produce a list`);
        opts = v.map((x) => ({ value: x }));
      }
      const options = opts.map((o) => {
        const id = refId(o.value);
        const text = id ?? (typeof o.value === "string" ? o.value : JSON.stringify(o.value));
        return { value: text, raw: o.value, label: o.label ?? text };
      });
      if (options.length) out.push({ key: spec.key, prompt: spec.prompt ?? spec.key, options });
    }
    return out;
  }

  private moveActions(player: string, piece: PieceInstance, c: MoveCandidate): GameAction[] {
    const tags = c.captures.length ? [...c.tags, "capture"] : c.tags;
    const base: GameAction = { kind: "move", key: "", player, piece: piece.id, from: c.from, to: c.to, candidate: c, tags, captures: c.captures };
    const keyBase0 = `m:${piece.id}:${c.from}:${c.to}:${c.ruleKey}:${c.captures.join(",")}:${c.stages.join(",")}`;
    // A movement rule's own choices: one action per combination (key suffix "#key:value").
    const ruleVariants = this.ruleChoiceOptions(c, piece).reduce<{ choices: Record<string, string>; key: string }[]>(
      (vs, ch) => vs.flatMap((v) => ch.options.map((o) => ({ choices: { ...v.choices, [ch.key]: o.value }, key: `${v.key}#${ch.key}:${o.value}` }))),
      [{ choices: {}, key: keyBase0 }],
    );
    if (ruleVariants.length > 1 || Object.keys(ruleVariants[0]!.choices).length) {
      return ruleVariants.flatMap((rv) => this.moveActionsWith({ ...base, ...(Object.keys(rv.choices).length ? { ruleChoices: rv.choices } : {}) }, piece, c, rv.key));
    }
    return this.moveActionsWith(base, piece, c, keyBase0);
  }

  private moveActionsWith(base: GameAction, piece: PieceInstance, c: MoveCandidate, keyBase: string): GameAction[] {
    const tags = base.tags;
    const all = this.transformationsFor(c, piece);
    const transforms = all.filter((t) => t.mode === "mandatory" || t.mode === "optional");
    if (transforms.length === 0) {
      const a: GameAction = { ...base, key: keyBase };
      this.generatedTransforms.set(a, all);
      return [a];
    }
    let variants: { choices: Record<string, string>; key: string }[] = [{ choices: {}, key: keyBase }];
    for (const t of transforms) {
      const opts = t.mode === "optional" ? [...t.options, "none"] : t.options;
      variants = variants.flatMap((v) => opts.map((o) => ({ choices: { ...v.choices, [t.entry.key]: o }, key: `${v.key}=${o}` })));
    }
    return variants.map((v) => {
      const a: GameAction = { ...base, key: v.key, choices: v.choices, tags: [...tags, ...transforms.map((t) => t.entry.raw.tag as string ?? "transformation")] };
      this.generatedTransforms.set(a, all);
      return a;
    });
  }

  pseudoLegal(player: string): GameAction[] {
    const s = this.state;
    const permits = this.ctx.permits();
    const out: GameAction[] = [];
    if (permits.has("move")) {
      for (const id of this.boardPieceIds(player)) {
        const p = s.pieces[id]!;
        for (const c of this.ctx.movement.generate(s, p.id, "moves")) {
          if (c.captures.some((v) => this.immune(v))) continue;
          out.push(...this.moveActions(player, p, c));
        }
      }
    }
    if (permits.has("drop")) out.push(...this.dropActions(player));
    if (permits.has("ability") && this.ctx.abilities) out.push(...this.ctx.abilities.legal(player));
    if (permits.has("pass")) {
      for (const e of this.entries("pass")) {
        const ev = this.ctx.world.evaluator(s, { purity: "pure" });
        if (e.raw.when === undefined || ev.evaluate(this.ctx.world.expandCondition(e.raw.when), { state: STATE_REF, params: s.params, player: makeRef("player", player) }) === true) {
          out.push({ kind: "pass", key: "pass", player, tags: ["pass"], captures: [] });
          break;
        }
      }
    }
    return out;
  }

  private immune(pieceId: string): boolean {
    const p = this.state.pieces[pieceId];
    return !!p && this.ctx.effects.pieceModifiers(p).some((m) => m.type === "immuneToCapture");
  }

  private dropActions(player: string): GameAction[] {
    const s = this.state;
    const world = this.ctx.world;
    const out: GameAction[] = [];
    const reserve = Object.values(s.pieces).filter((p) => p.location === "reserve" && p.heldBy === player);
    if (reserve.length === 0) return out;
    const seenTypes = new Set<string>();
    for (const p of reserve) {
      if (seenTypes.has(p.type)) continue; // identical reserve pieces give identical drops
      seenTypes.add(p.type);
      const tags = world.pieceType(p.type).tags;
      for (const e of this.entries("drop")) {
        if (!matchesSelector(e.raw.pieces as PieceSelector, p, tags)) continue;
        const regionName = (e.raw.region as string | undefined) ?? "all";
        const mapped = s.players[player]?.regions[regionName] ?? regionName;
        const set = world.regionSet(mapped);
        if (!set) throw new EngineError("rules.drop", `Drop rule "${e.key}" uses unknown region "${mapped}".`);
        const ev = world.evaluator(s, { purity: "pure" });
        for (const cell of world.topology.allCellIds) {
          if (!set.has(cell) || !isEmptyCell(s, cell)) continue;
          if (e.raw.when !== undefined) {
            const ok = ev.evaluate(world.expandCondition(e.raw.when), { state: STATE_REF, params: s.params, player: makeRef("player", player), piece: makeRef("piece", p.id), destination: makeRef("cell", cell) });
            if (ok !== true) continue;
          }
          out.push({ kind: "drop", key: `d:${p.type}:${cell}`, player, piece: p.id, to: cell, tags: ["drop", ...((e.raw.tags as string[] | undefined) ?? [])], captures: [] });
        }
      }
    }
    return out;
  }

  /** Fully legal actions of a player (spec §20 level 4). Cached per state version. */
  legal(player: string): GameAction[] {
    const w = this.ctx.host.writer;
    if (this.legalCache && this.legalCache.version === w.version && this.legalCache.player === player) return this.legalCache.actions;
    if (this.legalDepth > 0) throw new EngineError("rules.recursive-legal", "Legal actions were requested while computing legal actions (a legality rule asks for legal actions).");
    this.legalDepth++;
    try {
      const pseudo = this.pseudoLegal(player);
      const entry = this.entries("royalSafety").at(-1);
      const mode = (entry?.raw.mode as string | undefined) ?? "ignore";
      const needsSimulation = mode !== "ignore" || entry?.raw.condition !== undefined;
      let legal: GameAction[] = [];
      const seen = new Set<string>();
      const fast = needsSimulation && this.fastSafetyAvailable(entry, mode);
      for (const a of pseudo) {
        const dedupe = a.kind === "move" ? moveIdentity(a) : a.key;
        if (seen.has(dedupe)) continue;
        if (needsSimulation) {
          const quick = fast ? this.fastSafeAfter(a, player, mode) : undefined;
          if (quick === undefined ? !this.safeAfter(a, player) : !quick) continue;
        }
        seen.add(dedupe);
        legal.push(a);
      }
      legal = this.applyFilters(legal, player);
      this.legalCache = { version: w.version, player, actions: legal };
      return legal;
    } finally {
      this.legalDepth--;
    }
  }

  /**
   * Royal-safety shortcut (spec §37: compile/cache where safe). When every hostile threat is a
   * simple leap/ray on a plain grid, nobody listens to simulated events, and no effects or rule
   * toggles are active, a plain relocating move changes attacks only through occupancy. Its
   * safety can then be decided by a reverse attack scan over a virtual occupancy instead of a
   * full simulated execution. Anything outside these conditions (partners, side effects,
   * transformations, captures elsewhere, custom safety conditions) falls back to simulation.
   * `forceSimulation` disables the shortcut (used by the differential test).
   */
  forceSimulation = false;

  /** Piece types of this game whose tags match (strongest first). */
  private optionTypesFor(match: TagMatch): string[] {
    const w = this.ctx.world;
    return Object.keys(w.snapshot.definitions)
      .filter((id) => id.includes(":piece/") && tagsMatch(match, w.pieceType(id).tags))
      .sort((a, b) => w.pieceType(b).materialValue - w.pieceType(a).materialValue || a.localeCompare(b));
  }

  /** Drops cached legal actions (tests and tools that toggle engine options). */
  invalidate(): void {
    this.legalCache = null;
  }

  private fastSafetyAvailable(entry: RuleEntryBase | undefined, mode: string): boolean {
    if (this.forceSimulation) return false;
    if (mode !== "all" && mode !== "one" && mode !== "atLeastOne") return false;
    if (entry?.raw.condition !== undefined) return false;
    const s = this.state;
    if (!this.simpleTopology || !isEmptyObject(s.board.links)) return false;
    if (s.counters.effect !== 0 || !isEmptyObject(s.toggles.rules)) return false;
    if (this.ctx.host.bus.hasSimulatedListeners()) return false;
    return this.reverseIndex().slow.size === 0;
  }

  private fastSafeAfter(a: GameAction, player: string, mode: string): boolean | undefined {
    if (a.kind !== "move") return undefined;
    const c = a.candidate;
    if (!c || !c.relocate || c.partners.length > 0 || c.stages.length > 0 || c.onExecute) return undefined;
    if (c.captureOutcome !== "remove") return undefined;
    const transforms = this.generatedTransforms.get(a);
    if (!transforms || transforms.length > 0) return undefined;
    const s = this.state;
    const mover = s.pieces[c.pieceId];
    if (!mover || mover.cell !== c.from || mover.owner !== player) return undefined;
    for (const v of c.captures) {
      const vp = s.pieces[v];
      if (!vp || vp.cell !== c.to || vp.owner === player || this.immune(v)) return undefined;
    }
    if (c.captures.length === 0 && s.occupancy[c.to] !== undefined) return undefined;
    const royals = this.royalsOf(player);
    if (royals.length === 0) return true;
    const overlay: Overlay = { vacated: c.from, placed: c.to, placedId: mover.id };
    const topo = this.ctx.world.topology;
    const attacked = (k: PieceInstance) => {
      const cell = k.id === mover.id ? c.to : k.cell!;
      return this.reverseAttackers(cell, topo.coordOf(cell)!, null, player, true, overlay).length > 0;
    };
    if (mode === "all") return royals.every((k) => !attacked(k));
    if (mode === "atLeastOne") return royals.some((k) => !attacked(k));
    return !attacked(royals.slice().sort((x, y) => Number(x.id.slice(1)) - Number(y.id.slice(1)))[0]!);
  }

  private safeAfter(a: GameAction, player: string): boolean {
    return this.ctx.host.writer.simulate(() => {
      try {
        this.execute(a, { simulated: true });
      } catch (e) {
        if (e instanceof ActionError || e instanceof EngineError) return false;
        throw e;
      }
      return this.royalSafe(player);
    });
  }

  private applyFilters(actions: GameAction[], player: string): GameAction[] {
    let out = actions;
    for (const e of this.entries("actionFilter")) {
      const world = this.ctx.world;
      const ev = world.evaluator(this.state, { purity: "pure" });
      const cond = world.expandCondition(e.raw.match);
      const match = (a: GameAction) =>
        ev.evaluate(cond, { state: STATE_REF, params: this.state.params, player: makeRef("player", player), action: actionSummary(a), piece: a.piece ? makeRef("piece", a.piece) : null, destination: a.to ? makeRef("cell", a.to) : null }) === true;
      const mode = e.raw.mode as string;
      if (mode === "forbid") out = out.filter((a) => !match(a));
      else if (mode === "restrictTo") out = out.filter(match);
      else if (mode === "onlyIfAny") {
        const m = out.filter(match);
        if (m.length > 0) out = m;
      }
    }
    return out;
  }

  /** Geometric moves for premoves (level 5): blockers and occupancy ignored; validated on execution. */
  /** Geometric candidates (spec §29 premoves), optionally for a hypothetical position. */
  premoves(player: string, position?: GameState): GameAction[] {
    const s = position ?? this.state;
    const out: GameAction[] = [];
    for (const id in s.pieces) {
      const p = s.pieces[id]!;
      if (p.location !== "board" || p.owner !== player) continue;
      for (const c of this.ctx.movement.generate(s, p.id, "premoves")) out.push({ kind: "move", key: `pm:${p.id}:${c.from}:${c.to}`, player, piece: p.id, from: c.from, to: c.to, tags: c.tags, captures: [], candidate: c });
    }
    return out;
  }

  // ───────────────────────── execution ─────────────────────────

  /**
   * Executes an action's consequences (no turn bookkeeping). Throws ActionError if a
   * before-handler cancels it. Returns choices that still need an answer (committed play only).
   */
  execute(a: GameAction, opts: { simulated?: boolean } = {}): { pending: { key: string; options: string[]; preserve: boolean }[] } {
    const host = this.ctx.host;
    const pending: { key: string; options: string[]; preserve: boolean }[] = [];
    if (a.kind === "pass") return { pending };
    if (a.kind === "drop") {
      dropFromReserve(host, a.piece!, a.to!);
      return { pending };
    }
    if (a.kind === "ability") {
      if (!this.ctx.abilities) throw new EngineError("rules.no-abilities", "Abilities are not available");
      this.ctx.abilities.execute(a);
      return { pending };
    }
    const c = a.candidate;
    if (!c) throw new EngineError("rules.no-candidate", "Move action has no movement candidate");
    const piece = host.state.pieces[c.pieceId]!;
    let info: Record<string, unknown> | null = null;
    const moveInfo = () => (info ??= { move: actionSummary(a), movingPiece: makeRef("piece", piece.id), from: makeRef("cell", c.from), to: makeRef("cell", c.to), moveType: c.ruleId, actingPlayer: makeRef("player", a.player), tags: a.tags });
    if (host.bus.hasListeners("move.executed", "before", host.writer.inSimulation)) {
      const r = host.emit("move.executed", "before", moveInfo());
      if (r.cancelled) throw new ActionError(`Move cancelled${r.cancelReason ? `: ${r.cancelReason}` : ""}`, "move");
    }
    // Transformations were evaluated against this same position when the action was generated;
    // actions are only valid for the position they were generated in, so reuse them.
    const transforms = this.generatedTransforms.get(a) ?? this.transformationsFor(c, piece);
    // The rule's own choices, as typed values ($choice.<key> in onExecute).
    let chosen: Record<string, unknown> | null = null;
    if (c.choices) {
      chosen = {};
      for (const ch of this.ruleChoiceOptions(c, piece)) {
        const v = a.ruleChoices?.[ch.key];
        const opt = v === undefined ? ch.options[0] : ch.options.find((o) => o.value === v);
        if (!opt) throw new ActionError(`"${v}" is not an allowed choice for ${ch.key}`, "move");
        chosen[ch.key] = opt.raw;
      }
    }
    const reserveType = c.captureReserveAs
      ? reserveTypeResolver(
          c.captureReserveAs,
          host,
          (expr, b) => this.ctx.world.evaluator(host.state, { purity: "pure" }).evaluate(expr, { state: STATE_REF, params: host.state.params, ...b }),
          piece.id,
          a.player,
        )
      : undefined;
    for (const victim of c.captures) {
      if (this.immune(victim)) throw new ActionError("The target is immune to capture", "move");
      const v = host.state.pieces[victim]!;
      const vacate = c.relocate && v.cell === c.to;
      const ok = capturePiece(host, victim, piece.id, c.captureOutcome, { capturingPlayer: a.player, vacate, reserveType });
      if (!ok && vacate) throw new ActionError("Capture prevented", "move");
    }
    // A reaction to a capture (a trigger) may have removed the moving piece: the move ends there.
    if (host.state.pieces[piece.id]?.location !== "board") {
      if (host.bus.hasListeners("move.executed", "after", host.writer.inSimulation)) host.emit("move.executed", "after", moveInfo());
      return { pending };
    }
    if (c.relocate) {
      if (c.partners.length) moveTogether(host, [{ pieceId: piece.id, to: c.to }, ...c.partners.map((p) => ({ pieceId: p.pieceId, to: p.to }))]);
      else if (c.to !== piece.cell) movePieceTo(host, piece.id, c.to);
    }
    if (c.onExecute) {
      this.ctx.executor.execute(host, c.onExecute, {
        piece: makeRef("piece", piece.id),
        owner: piece.owner ? makeRef("player", piece.owner) : null,
        player: makeRef("player", a.player),
        actingPlayer: makeRef("player", a.player),
        origin: makeRef("cell", c.from),
        destination: makeRef("cell", c.to),
        path: c.path.map((x) => makeRef("cell", x)),
        captured: c.captures.map((x) => makeRef("piece", x)),
        action: actionSummary(a),
        choice: chosen,
      });
    }
    for (const t of transforms) {
      let option = a.choices?.[t.entry.key];
      if (option === undefined) {
        if (t.mode === "automatic") option = t.options[0];
        else if (t.mode === "random") option = host.writer.withRng((rng) => rng.pick(t.options));
        else if (opts.simulated) option = t.options[0];
        else {
          pending.push({ key: t.entry.key, options: t.mode === "optional" ? [...t.options, "none"] : t.options, preserve: t.preserve });
          continue;
        }
      }
      if (option !== "none") {
        if (!t.options.includes(option!)) throw new ActionError(`"${option}" is not an allowed choice for ${t.entry.key}`, "move");
        transformPiece(host, piece.id, option!, t.preserve);
      }
    }
    if (host.bus.hasListeners("move.executed", "after", host.writer.inSimulation)) host.emit("move.executed", "after", moveInfo());
    return { pending };
  }

  // ───────────────────────── services for expressions ─────────────────────────

  legalActions(player: string | null): Record<string, unknown>[] {
    const p = player ?? this.state.control.currentPlayer;
    if (!p) return [];
    return this.legal(p).map(actionSummary);
  }
  positionCount(): number {
    return this.ctx.positionCount();
  }
  /**
   * A piece's material value: its type's materialValue, then the gamemode's pieceValues (in order),
   * then effects (materialValue modifiers: `set` replaces, `delta` adds, `multiplier` scales).
   */
  materialValue(pieceId: string): number {
    const p = this.state.pieces[pieceId]!;
    const world = this.ctx.world;
    let v = pieceTypeValue(world, p);
    for (const m of this.ctx.effects.pieceModifiers(p)) {
      if (m.type !== "materialValue") continue;
      if (typeof m.set === "number") v = m.set;
      if (typeof m.multiplier === "number") v *= m.multiplier;
      v += Number(m.delta ?? 0);
    }
    return Math.max(0, v);
  }

  clockRemaining(player: string): number | null {
    return this.ctx.clockRemaining(player);
  }
}

/** Identity of a move's effect, ignoring which rule produced it (so equivalent rules don't duplicate moves). */
function moveIdentity(a: GameAction): string {
  const c = a.candidate;
  let k = `${a.piece}|${a.from}|${a.to}|${a.captures.length ? a.captures.join(",") : ""}`;
  if (c) {
    if (c.partners.length) k += `|p:${c.partners.map((p) => `${p.pieceId}>${p.to}`).join(",")}`;
    if (c.stages.length) k += `|s:${c.stages.join(",")}`;
    if (!c.relocate) k += "|stay";
    if (c.captureOutcome !== "remove") k += `|o:${c.captureOutcome}`;
  }
  if (a.choices) for (const key in a.choices) k += `|${key}=${a.choices[key]}`;
  if (a.ruleChoices) for (const key in a.ruleChoices) k += `|#${key}=${a.ruleChoices[key]}`;
  return k;
}

interface Overlay {
  vacated: string;
  placed: string;
  placedId: string;
}

interface ReverseIndex {
  players: number;
  leaps: [number, number][];
  rays: [number, number][];
  slow: Set<string>;
}

interface AttackProfile {
  leaps: Set<number>;
  leapVecs: [number, number][];
  rays: { vx: number; vy: number; min: number; max: number }[];
  slow: CompiledRule[];
  simpleRules?: CompiledRule[];
}
const DEFAULT_FORWARD: [number, number] = [0, 1];
const DEFAULT_RIGHT: [number, number] = [1, 0];
function vecKey(x: number, y: number): number {
  return (x + 4096) * 8192 + (y + 4096);
}
const orientKeys = new Map<number, string>();
/** Same key format as the movement generator's per-orientation vector cache (memoised for small components). */
function orientKey(f: [number, number], r: [number, number]): string {
  const small = Math.abs(f[0]) <= 2 && Math.abs(f[1]) <= 2 && Math.abs(r[0]) <= 2 && Math.abs(r[1]) <= 2;
  if (!small) return `${f[0]},${f[1]},${r[0]},${r[1]}`;
  const k = (f[0] + 2) * 125 + (f[1] + 2) * 25 + (r[0] + 2) * 5 + (r[1] + 2);
  let s = orientKeys.get(k);
  if (!s) orientKeys.set(k, (s = `${f[0]},${f[1]},${r[0]},${r[1]}`));
  return s;
}

function isEmptyObject(o: object): boolean {
  for (const _ in o) return false;
  return true;
}

function isEmptyCell(state: GameState, id: string): boolean {
  const c = state.board.cells[id];
  if (!c || !c.exists || c.blocked) return false;
  if (c.inaccessibleUntilPly !== null && state.control.ply < c.inaccessibleUntilPly) return false;
  return state.occupancy[id] === undefined;
}

function usable(state: GameState, id: string): boolean {
  const c = state.board.cells[id];
  if (!c || !c.exists || c.blocked) return false;
  return !(c.inaccessibleUntilPly !== null && state.control.ply < c.inaccessibleUntilPly);
}

/** Applies piece-affecting effect modifiers to compiled rules. */
export function applyEffectModifiers(rules: CompiledRule[], mods: EffectModifier[], piece: PieceInstance, world: GameWorld): CompiledRule[] {
  let out = rules;
  for (const m of mods) {
    switch (m.type) {
      case "preventMovement":
        return [];
      case "preventCapture":
        out = out.map((r) => ({ ...r, destination: { ...r.destination, enemy: false, friendly: false, neutral: false }, capture: { target: "none" }, absCache: new Map() }));
        break;
      case "movementRange":
        // delta adds to the range (unlimited rays count from the board's longest line); max caps it.
        out = out.map((r) => (r.type === "ray" ? { ...r, maxStepsDelta: r.maxStepsDelta + Number(m.delta ?? 0), maxStepsCap: m.max === undefined ? r.maxStepsCap : Math.min(r.maxStepsCap ?? Infinity, Number(m.max)), simple: false, absCache: new Map() } : r));
        break;
      case "addMovementRules":
        out = [...out, ...((m.movementRules ?? []) as Record<string, unknown>[]).map((r, i) => compileRule(r, out.length + i, `effect:${piece.type}`, world.expandCondition))];
        break;
      case "removeMovementRules": {
        const ids = (m.ids ?? []) as string[];
        const tags = (m.tags ?? []) as string[];
        out = out.filter((r) => !ids.includes(r.id) && !tags.some((t) => r.tags.includes(t)));
        break;
      }
    }
  }
  for (const r of out) recomputeSimple(r);
  return out;
}

export type { JsonObject };

/** A piece's value before effects: its type's materialValue adjusted by the gamemode's pieceValues. */
export function pieceTypeValue(world: { pieceType(t: string): { materialValue: number; tags: readonly string[] }; gamemode: JsonObject | null }, p: { type: string; owner: string | null }): number {
  const t = world.pieceType(p.type);
  let v = t.materialValue;
  for (const e of ((world.gamemode?.pieceValues ?? []) as { pieces?: PieceSelector; value?: number; multiplier?: number }[])) {
    if (e.pieces && !matchesSelector(e.pieces, p, t.tags)) continue;
    if (typeof e.value === "number") v = e.value;
    if (typeof e.multiplier === "number") v *= e.multiplier;
  }
  return v;
}

/**
 * modifyMovement's `set`: fields replace the rule's own, except objects, which are merged one level
 * deep — so `{ "capture": { "outcome": "reserve" } }` keeps each rule's own capture target (a pawn's
 * en passant still captures the passed pawn). A capture written as a string ("destination") counts as
 * `{ "target": "destination" }`.
 */
export function patchRule(rule: Record<string, unknown>, set: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...rule };
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  for (const [k, v] of Object.entries(set ?? {})) {
    let cur = out[k];
    if (k === "capture" && typeof cur === "string") cur = { target: cur };
    if (k === "capture" && cur === undefined && isObj(v) && v.target === undefined) cur = { target: "destination" };
    out[k] = isObj(v) && isObj(cur) ? { ...cur, ...v } : v;
  }
  return out;
}
