/**
 * Event catalogue (spec §15). Every event type declares its payload fields, whether it has a
 * before-phase, and whether before-handlers may cancel it or modify its payload. Content packs can
 * declare custom events (Phase 2: via gamemode/trigger definitions) through `declare`.
 */
export interface EventTypeInfo {
  type: string;
  description: string;
  /** Payload fields (name → expression type text), available to triggers as $event.<field>. */
  payload: Record<string, string>;
  /** Emitted with timing "before" as well as "after". */
  hasBefore: boolean;
  cancellable: boolean;
  modifiable: string[];
  custom: boolean;
}

const common = { actingPlayer: "player", turnNumber: "integer", ply: "integer", source: "string" };

const BUILTIN: Omit<EventTypeInfo, "custom">[] = [
  { type: "game.initialized", description: "The initial state has been built.", payload: { ...common }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "game.started", description: "Play begins.", payload: { ...common }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "game.ended", description: "A result was declared: $winners, $losers, $reason (e.g. checkmate, stalemate, timeout), $status (won/drawn/aborted); $result holds all of them.", payload: { ...common, result: "object", winners: "list<player>", losers: "list<player>", reason: "string", status: "string" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "round.started", description: "Every active player is about to act once more.", payload: { ...common, round: "integer" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "round.ended", description: "A round completed.", payload: { ...common, round: "integer" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "turn.started", description: "A player's turn begins.", payload: { ...common, player: "player" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "turn.ended", description: "A player's turn ends.", payload: { ...common, player: "player" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "move.requested", description: "A controller submitted an action.", payload: { ...common, move: "object" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "move.validated", description: "The action passed validation.", payload: { ...common, move: "object" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "move.executed", description: "A move is executed (before: may be cancelled/redirected; after: committed).", payload: { ...common, move: "object", movingPiece: "piece", from: "cell", to: "cell", moveType: "string", tags: "list<string>" }, hasBefore: true, cancellable: true, modifiable: ["to"] },
  { type: "piece.moved", description: "A piece changed cell.", payload: { ...common, movingPiece: "piece", from: "cell", to: "cell" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "piece.captured", description: "A piece was captured.", payload: { ...common, capturedPiece: "piece", capturingPiece: "piece|null", cell: "cell", affectedPlayer: "player|null", outcome: "string" }, hasBefore: true, cancellable: true, modifiable: [] },
  { type: "piece.created", description: "A piece was created.", payload: { ...common, piece: "piece", cell: "cell|null" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "piece.removed", description: "A piece left the board without being captured.", payload: { ...common, piece: "piece", cell: "cell|null" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "piece.transformed", description: "A piece changed type.", payload: { ...common, piece: "piece", fromType: "pieceType", toType: "pieceType" }, hasBefore: true, cancellable: true, modifiable: ["toType"] },
  { type: "piece.owner_changed", description: "A piece changed owner.", payload: { ...common, piece: "piece", oldOwner: "player|null", newOwner: "player|null" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "promotion.requested", description: "A promotion choice is needed.", payload: { ...common, piece: "piece", options: "list<pieceType>" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "promotion.completed", description: "A promotion was resolved.", payload: { ...common, piece: "piece", toType: "pieceType" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "player.checked", description: "After a move: another player's royal piece is now attacked ($affectedPlayer is in check; $actingPlayer gave check).", payload: { ...common, affectedPlayer: "player", checkers: "list<piece>" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "player.eliminated", description: "A player was eliminated (the game goes on): $affectedPlayer is out, $reason says why (e.g. checkmate), $lastPlayer made the last move, $remainingPlayers are still playing.", payload: { ...common, affectedPlayer: "player", reason: "string", lastPlayer: "player|null", remainingPlayers: "list<player>" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "player.resigned", description: "A player resigned.", payload: { ...common, affectedPlayer: "player", player: "player" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "clock.started", description: "A clock started running.", payload: { ...common, clock: "string" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "clock.paused", description: "A clock was paused.", payload: { ...common, clock: "string" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "clock.expired", description: "A clock reached zero.", payload: { ...common, clock: "string", affectedPlayer: "player", player: "player" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "variable.changed", description: "A variable was modified.", payload: { ...common, scope: "string", target: "string|null", key: "string", oldValue: "any", newValue: "any" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "effect.applied", description: "An effect was applied.", payload: { ...common, effect: "string", target: "any" }, hasBefore: true, cancellable: true, modifiable: [] },
  { type: "effect.expired", description: "An effect ended.", payload: { ...common, effect: "string", target: "any" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "ability.activated", description: "An ability was activated.", payload: { ...common, ability: "string" }, hasBefore: true, cancellable: true, modifiable: [] },
  { type: "ability.completed", description: "An ability finished.", payload: { ...common, ability: "string" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "engine.evaluation_updated", description: "The analysis engine evaluated the current position (evaluation in centipawns from each player's view: $player.evaluation).", payload: { ...common, player: "player", evaluation: "number" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "engine.move_quality", description: "A committed action was classified (best … blunder) by the analysis engine.", payload: { ...common, player: "player", quality: "string", loss: "number" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "engine.analysis_completed", description: "An engine analysis finished.", payload: { ...common, analysis: "object" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "choice.requested", description: "A player choice is pending.", payload: { ...common, choice: "object" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "choice.completed", description: "A player choice was resolved.", payload: { ...common, choice: "object", value: "any" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "phase.changed", description: "The control phase changed.", payload: { ...common, from: "string", to: "string" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "draw.offered", description: "A player offered a draw.", payload: { ...common, player: "player" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "draw.declined", description: "A draw offer was declined.", payload: { ...common, player: "player" }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "clock.updated", description: "Clock times were updated (after a move or a tick).", payload: { ...common }, hasBefore: false, cancellable: false, modifiable: [] },
  { type: "trigger.activated", description: "A trigger fired (debug log).", payload: { ...common, trigger: "string" }, hasBefore: false, cancellable: false, modifiable: [] },
];

/** The spec also names move.before/move.after and capture.before/capture.after; they are aliases. */
export const EVENT_ALIASES: Record<string, { type: string; timing: "before" | "after" }> = {
  "move.before": { type: "move.executed", timing: "before" },
  "move.after": { type: "move.executed", timing: "after" },
  "capture.before": { type: "piece.captured", timing: "before" },
  "capture.after": { type: "piece.captured", timing: "after" },
};

export class EventCatalog {
  private readonly types = new Map<string, EventTypeInfo>();

  constructor() {
    for (const t of BUILTIN) this.types.set(t.type, { ...t, custom: false });
  }

  declare(info: Omit<EventTypeInfo, "custom">): void {
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(info.type)) throw new Error(`Invalid event type name "${info.type}" (use dotted lowercase, e.g. "mypack.storm_started")`);
    if (this.types.has(info.type)) throw new Error(`Event type "${info.type}" already exists`);
    this.types.set(info.type, { ...info, custom: true });
  }
  get(type: string): EventTypeInfo | undefined {
    return this.types.get(type);
  }
  list(): EventTypeInfo[] {
    return [...this.types.values()];
  }
  /** Resolves "move.before"-style aliases to (type, timing). */
  resolve(name: string): { type: string; timing: "before" | "after" } | undefined {
    if (EVENT_ALIASES[name]) return EVENT_ALIASES[name];
    if (this.types.has(name)) return { type: name, timing: "after" };
    return undefined;
  }
}
