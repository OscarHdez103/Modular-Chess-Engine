/**
 * Action system contracts (spec §17).
 *
 * Actions mutate the game only through the StateWriter (transactional) and the capability APIs of
 * an ActionHost. The host is implemented by the game session, so this layer does not depend on
 * control, clocks, effects or engines (they live in higher layers).
 */
import type { EventBus, EmitResult, EventTiming } from "../events/bus.js";
import type { GameState } from "../state/types.js";
import type { GameWorld } from "../state/world.js";
import type { StateWriter } from "../state/writer.js";

export interface ControlApi {
  endTurn(): void;
  grantExtraTurns(player: string, turns: number): void;
  skipTurns(player: string, turns: number): void;
  setCurrentPlayer(player: string): void;
  setTurnOrder(players: string[]): void;
  setPhase(phase: string): void;
}
export interface ResultApi {
  win(players: string[], reason: string): void;
  lose(players: string[], reason: string): void;
  draw(reason: string): void;
  end(reason: string): void;
  eliminate(player: string, reason: string): void;
  restore(player: string): void;
}
export interface ClockApi {
  adjust(player: string, deltaMs: number): void;
  set(player: string, ms: number): void;
  start(player: string): void;
  stop(player: string): void;
  pause(): void;
  resume(): void;
  configure(player: string | null, settings: { incrementMs?: number; delayMs?: number }): void;
}
export interface EffectApi {
  apply(effectId: string, target: EffectTarget, options: { durationOverride?: number; stacks?: number; source?: string | null }): void;
  remove(effectId: string, target: EffectTarget): void;
}
export type EffectTarget = { kind: "piece" | "cell" | "player" | "team"; id: string } | { kind: "game" };
export interface RuleToggleApi {
  setRuleEnabled(key: string, enabled: boolean): void;
  setTriggerEnabled(id: string, enabled: boolean): void;
}
export interface ChoiceRequest {
  player: string;
  kind: "option" | "piece" | "cell" | "direction";
  prompt: string;
  options: { value: unknown; label: string }[];
  storeAs: string;
  then: unknown[];
  bindings: Record<string, unknown>;
}
export interface ChoiceApi {
  request(choice: ChoiceRequest): void;
}
export interface EngineRequest {
  player: string | null;
  kind: "evaluate" | "rank" | "move";
  count?: number;
  storeIn?: { scope: string; key: string; target?: string | null };
  play?: boolean;
}
export interface EngineApi {
  request(req: EngineRequest): string;
}
export interface PresentationItem {
  kind: "message" | "notification" | "sound" | "animation" | "highlight" | "effectIndicator" | "visual";
  data: Record<string, unknown>;
  /** Set by the session: the ply it belongs to and a running number (for replays and online guests). */
  ply?: number;
  seq?: number;
}
export interface PresentationApi {
  push(item: PresentationItem): void;
}

export interface ActionHost {
  readonly world: GameWorld;
  readonly state: GameState;
  readonly writer: StateWriter;
  readonly bus: EventBus;
  /** Emits an event, adding common context (acting player, turn, ply, simulated flag). */
  emit(type: string, timing: EventTiming, payload: Record<string, unknown>): EmitResult;
  control?: ControlApi;
  results?: ResultApi;
  clocks?: ClockApi;
  effects?: EffectApi;
  rules?: RuleToggleApi;
  choices?: ChoiceApi;
  engine?: EngineApi;
  presentation?: PresentationApi;
}

export interface ActionRunContext {
  readonly host: ActionHost;
  readonly bindings: Record<string, unknown>;
  readonly depth: number;
  /** Evaluates an expression (effectful: randomness allowed, drawn from the authoritative RNG). */
  eval(expr: unknown, extra?: Record<string, unknown>): unknown;
  /** Evaluates a condition (pure). */
  test(condition: unknown, extra?: Record<string, unknown>): boolean;
  /** Runs nested actions with additional bindings. */
  run(actions: unknown, extra?: Record<string, unknown>): void;
  /** Mutable bindings of the current sequence (let / storeAs write here). */
  setBinding(name: string, value: unknown): void;
  fail(message: string): never;
}

export interface ActionPrimitive {
  type: string;
  category: "piece" | "board" | "player" | "control" | "clock" | "engine" | "interaction" | "logic";
  description: string;
  /** JSON Schema of the action object (including "type"). */
  schema: Record<string, unknown>;
  execute(node: Record<string, unknown>, ctx: ActionRunContext): void;
  example?: Record<string, unknown>;
}

export class ActionError extends Error {
  constructor(message: string, readonly actionType: string) {
    super(message);
    this.name = "ActionError";
  }
}
