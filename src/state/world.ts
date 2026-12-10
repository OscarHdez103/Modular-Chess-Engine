/**
 * GameWorld: the compiled, immutable environment of one game, built from its RuleSnapshot
 * (spec §37 "Compile or normalize validated definitions into efficient runtime structures").
 * Holds the board topology and regions, piece-type catalogue and variable declarations.
 * Never re-reads content files.
 */
import { deriveTags, type TagMatch } from "../core/tags.js";
import { GridTopology } from "../board/topology.js";
import { RegionTable } from "../board/regions.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import { DEFAULT_LIMITS, type Limits } from "../core/limits.js";
import type { Rng } from "../core/rng.js";
import type { RuleSnapshot } from "../content/snapshot.js";
import { Evaluator, type EvalPurity, type ExpressionDefinitionLike } from "../expressions/evaluator.js";
import type { GameServices, OperatorRegistry } from "../expressions/registry.js";
import { VariableCatalog, normaliseDecl, type VariableScope } from "../variables/catalog.js";
import type { GameState } from "./types.js";
import type { StateWriter } from "./writer.js";
import { GameHost } from "./host.js";

export interface PieceTypeInfo {
  id: string;
  name: string;
  symbol: string;
  tags: string[];
  materialValue: number;
  royal: boolean;
  def: JsonObject;
}

export interface WorldOptions {
  operators: OperatorRegistry;
  limits?: Limits;
}

export class GameWorld {
  readonly limits: Limits;
  readonly operators: OperatorRegistry;
  readonly startingBoard: JsonObject;
  readonly boardDef: JsonObject;
  readonly topology: GridTopology;
  readonly regions: RegionTable;
  readonly pieceTypes = new Map<string, PieceTypeInfo>();
  readonly playerDefs: JsonObject[];
  readonly variables = new VariableCatalog();
  readonly declarationErrors: string[] = [];
  /**
   * Rule-level services injected by the rules engine of each game (session) using this world.
   * Keyed by game state: several sessions share one world (engine searches run on forks), and each
   * must evaluate inCheck/legal actions against its own position.
   */
  private readonly servicesByState = new WeakMap<object, GameServices>();
  registerServices(state: object, services: GameServices): void {
    this.servicesByState.set(state, services);
  }
  servicesFor(state: object): GameServices | undefined {
    return this.servicesByState.get(state);
  }
  /** Expands condition primitives ({ "type": … }) into expressions; installed by the runtime. */
  expandCondition: (node: unknown) => unknown = (node) => node;
  /** Region membership sets cache (static part). */
  private readonly regionSets = new Map<string, ReadonlySet<string>>();
  private readonly conditionBodies = new Map<string, unknown>();

  /** The gamemode definition, when the game was created from one. */
  readonly gamemode: JsonObject | null;

  constructor(readonly snapshot: RuleSnapshot, readonly startingBoardId: string, options: WorldOptions & { gamemodeId?: string }) {
    this.limits = options.limits ?? DEFAULT_LIMITS;
    this.operators = options.operators;
    this.startingBoard = this.def(startingBoardId);
    this.gamemode = options.gamemodeId ? this.def(options.gamemodeId) : null;
    this.boardDef = this.def(String(this.startingBoard.board));
    this.topology = new GridTopology(this.boardDef, this.limits);
    const existing = new Set(this.topology.initialCells().filter((c) => c.exists).map((c) => c.id));
    this.regions = new RegionTable(this.topology, (this.boardDef.regions ?? {}) as never, existing);

    const tagGroups = Object.entries(snapshot.definitions)
      .filter(([id]) => id.includes(":tag_group/"))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, d]) => ({ tag: String(d.tag), match: d.match as TagMatch }));
    for (const [id, def] of Object.entries(snapshot.definitions)) {
      if (!id.includes(":piece/")) continue;
      this.pieceTypes.set(id, {
        id,
        name: String(def.name),
        symbol: String(def.symbol ?? "?"),
        // Declared tags plus the derived tags of the game's tag groups.
        tags: deriveTags((def.tags as string[] | undefined) ?? [], tagGroups),
        materialValue: Number(def.materialValue ?? 0),
        royal: def.royal === true,
        def,
      });
      // Inline declarations: piece scope (the default) belongs to this type; another scope written
      // inline (e.g. a player counter declared with the piece that uses it) is declared for the
      // whole game, like a variable file.
      for (const raw of (Array.isArray(def.variables) ? def.variables : []) as Record<string, unknown>[]) {
        const sc = (raw.scope as VariableScope | undefined) ?? "piece";
        this.declare(raw, sc, id, sc === "piece" || sc === "pieceType" ? id : "");
      }
      this.declareAll(def.typeVariables, "pieceType", id, id);
    }
    // Built-in engine-scope variables of every player (bot strength and analysis; spec §13 "Engine").
    for (const key of ["targetElo", "depth", "timeMs", "nodes", "randomness", "evaluation"]) {
      this.declare({ key, scope: "engine", type: "any", default: null, description: `Engine setting/result "${key}" (read by bots, set by rules).` }, "engine", "builtin:engine", "");
    }
    this.playerDefs = (this.startingBoard.players as string[]).map((p) => this.def(p));
    for (const p of this.playerDefs) {
      for (const raw of (Array.isArray(p.variables) ? p.variables : []) as Record<string, unknown>[]) {
        const sc = (raw.scope as VariableScope | undefined) ?? "player";
        this.declare(raw, sc, String(p.id), sc === "player" ? String(p.playerId) : "");
      }
    }
    this.declareAll(this.boardDef.cellVariables, "cell", String(this.boardDef.id), "");
    this.declareAll(this.startingBoard.gameVariables, "game", startingBoardId, "");
    if (this.gamemode) {
      this.declareAll(this.gamemode.gameVariables, "game", String(this.gamemode.id), "");
      for (const rsId of Object.keys(snapshot.definitions).filter((k) => k.includes(":ruleset/")).sort()) {
        for (const e of (snapshot.definitions[rsId]!.rules ?? []) as JsonObject[]) {
          if (e.type === "variables") this.declareAll(e.variables, "game", `${rsId}#${e.key}`, "");
        }
      }
    }
    for (const [id, def] of Object.entries(snapshot.definitions)) {
      if (id.includes(":variable/")) {
        const v = def.variable as Record<string, unknown>;
        this.declare(v, (v.scope as VariableScope) ?? "game", id, "");
      }
    }
  }

  /** Static region set by name (cached), or undefined if the region does not exist. */
  regionSet(name: string): ReadonlySet<string> | undefined {
    let s = this.regionSets.get(name);
    if (!s) {
      try {
        s = this.regions.get(name);
      } catch {
        return undefined;
      }
      this.regionSets.set(name, s);
    }
    return s;
  }

  def(id: string): JsonObject {
    const d = this.snapshot.definitions[id];
    if (!d) throw new EngineError("world.missing-definition", `Definition "${id}" is not part of this game's rules.`);
    return d;
  }

  pieceType(id: string): PieceTypeInfo {
    const t = this.pieceTypes.get(id);
    if (!t) throw new EngineError("world.unknown-piece-type", `Piece type "${id}" is not part of this game's rules.`);
    return t;
  }

  expressionDef = (id: string): ExpressionDefinitionLike | undefined => {
    const d = this.snapshot.definitions[id];
    if (!d) return undefined;
    if (id.includes(":expression/")) return { id, parameters: d.parameters as ExpressionDefinitionLike["parameters"], body: d.body };
    if (id.includes(":condition/")) {
      let body = this.conditionBodies.get(id);
      if (body === undefined) {
        body = this.expandCondition(d.condition);
        this.conditionBodies.set(id, body);
      }
      return { id, parameters: d.parameters as ExpressionDefinitionLike["parameters"], body };
    }
    return undefined;
  };

  /**
   * Creates an evaluator bound to a state. Pure evaluators cannot use randomness or write memo.
   * Effectful evaluators need a writer (and an RNG obtained through writer.withRng).
   */
  evaluator(state: GameState, opts: { purity: EvalPurity; writer?: StateWriter; rng?: Rng }): Evaluator {
    const host = new GameHost(this, state, opts.purity === "effectful" ? opts.writer : undefined);
    return new Evaluator(this.operators, host, { purity: opts.purity, rng: opts.rng, limits: this.limits, expressions: this.expressionDef });
  }

  private declareAll(list: unknown, scope: VariableScope, source: string, owner: string): void {
    if (!Array.isArray(list)) return;
    for (const raw of list) this.declare(raw as Record<string, unknown>, scope, source, owner);
  }

  private declare(raw: Record<string, unknown>, scope: VariableScope, source: string, owner: string): void {
    const decl = normaliseDecl(raw, scope, source);
    const err = this.variables.declare(decl, owner);
    if (err) this.declarationErrors.push(err);
  }
}
