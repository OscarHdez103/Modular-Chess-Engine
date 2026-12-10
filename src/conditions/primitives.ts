/**
 * Condition primitives of spec §14, each expanded into expressions.
 * Parameter values are expressions (literals, "$references" or operations).
 */
import { TAG_MATCH_SCHEMA } from "../core/tags.js";
import type { ConditionPrimitive, ConditionRegistry } from "./registry.js";

const expr = (description: string, type = "any") => ({ description, "x-expression": type });
const OPS = ["equal", "notEqual", "greater", "greaterOrEqual", "less", "lessOrEqual"];
const operator = { enum: OPS, default: "equal", description: "Comparison operator." };
const conditionList = { type: "array", items: { "x-condition": true }, description: "Conditions." };

function schema(type: string, props: Record<string, unknown>, required: string[] = []): Record<string, unknown> {
  return { type: "object", additionalProperties: false, required: ["type", ...required], properties: { type: { const: type }, comment: { type: "string" }, ...props } };
}
const cmp = (left: unknown, op: unknown, right: unknown) => ({ op: "compare", left, operator: op ?? "equal", right });
const p = (n: Record<string, unknown>, key: string, dflt: unknown) => (n[key] === undefined ? dflt : n[key]);
const piece = (n: Record<string, unknown>) => p(n, "piece", "$piece");
const player = (n: Record<string, unknown>) => p(n, "player", "$player");
const count = (list: unknown) => ({ op: "count", list });
const not = (value: unknown) => ({ op: "not", value });
const and = (...args: unknown[]) => ({ op: "and", args });
const or = (...args: unknown[]) => ({ op: "or", args });
const notNull = (v: unknown) => ({ op: "neq", args: [v, null] });
const get = (object: unknown, key: string) => ({ op: "get", object, key });
const legalOf = (pl: unknown) => ({ op: "legalActions", player: pl });

const pieceParam = { piece: expr("Piece (default $piece).", "piece|null") };
const playerParam = { player: expr("Player (default $player).", "player|null") };
const cellParam = (d = "Cell.") => ({ cell: expr(d, "cell|null") });
const compareParams = { operator, value: expr("Value to compare with.") };

export const CONDITION_PRIMITIVES: ConditionPrimitive[] = [
  // ── logic ──
  { type: "all", category: "logic", description: "All conditions are true.", schema: schema("all", { conditions: conditionList }, ["conditions"]), expand: (n, sub) => and(...(n.conditions as unknown[]).map(sub)) },
  { type: "any", category: "logic", description: "At least one condition is true.", schema: schema("any", { conditions: conditionList }, ["conditions"]), expand: (n, sub) => or(...(n.conditions as unknown[]).map(sub)) },
  { type: "none", category: "logic", description: "No condition is true.", schema: schema("none", { conditions: conditionList }, ["conditions"]), expand: (n, sub) => not(or(...(n.conditions as unknown[]).map(sub))) },
  { type: "not", category: "logic", description: "Negation.", schema: schema("not", { condition: { "x-condition": true } }, ["condition"]), expand: (n, sub) => not(sub(n.condition)) },
  {
    type: "exactly", category: "logic", description: "Exactly N of the listed conditions are true (e.g. exactly 1 of 2: one or the other, not both).",
    schema: schema("exactly", { count: { ...expr("How many of the conditions must be true (exactly).", "integer"), default: 1, examples: [1, 2] }, conditions: { ...conditionList, default: [true, false], examples: [[{ type: "check", player: "$player" }, { type: "pieceHasMoved", piece: "$piece" }]] } }, ["count", "conditions"]),
    expand: (n, sub) => ({ op: "eq", args: [count({ op: "filter", list: (n.conditions as unknown[]).map(sub), as: "c", where: "$c" }), n.count] }),
  },
  { type: "compare", category: "logic", description: "Compares two expressions.", schema: schema("compare", { left: expr("Left."), operator, right: expr("Right.") }, ["left", "right"]), expand: (n) => cmp(n.left, n.operator, n.right), example: { type: "compare", left: "$piece.moveCount", operator: "equal", right: 0 } },
  { type: "expression", category: "logic", description: "A boolean expression.", schema: schema("expression", { value: expr("Boolean expression.", "boolean") }, ["value"]), expand: (n) => n.value },
  {
    type: "ref", category: "logic", description: "A reusable condition definition (with arguments).",
    schema: schema("ref", { condition: { type: "string", "x-ref": { kind: "condition", composition: true } }, args: { type: "object", additionalProperties: { "x-expression": "any" } } }, ["condition"]),
    expand: (n) => ({ op: "call", expression: n.condition, args: n.args ?? {} }),
  },
  {
    type: "anyPiece", category: "logic", description: "Some selected piece satisfies the condition (bound as $item or `as`).",
    schema: schema("anyPiece", { pieces: expr("Pieces (default: all pieces on the board).", "list<piece>"), as: { type: "string", default: "item" }, condition: { "x-condition": true } }, ["condition"]),
    expand: (n, sub) => ({ op: "any", list: p(n, "pieces", "$state.pieces"), as: n.as ?? "item", where: sub(n.condition) }),
  },
  {
    type: "everyPiece", category: "logic", description: "Every selected piece satisfies the condition.",
    schema: schema("everyPiece", { pieces: expr("Pieces (default: all pieces on the board).", "list<piece>"), as: { type: "string", default: "item" }, condition: { "x-condition": true } }, ["condition"]),
    expand: (n, sub) => ({ op: "all", list: p(n, "pieces", "$state.pieces"), as: n.as ?? "item", where: sub(n.condition) }),
  },
  {
    type: "countPieces", category: "logic", description: "Compares the number of matching pieces on the board.",
    schema: schema("countPieces", { owner: expr("Owner.", "player|null"), pieceType: { type: "string", "x-ref": { kind: "piece" } }, tag: expr("Tag.", "string|null"), region: expr("Region (role names via owner).", "string|null"), ...compareParams }, ["value"]),
    expand: (n) => cmp(count({ op: "pieces", owner: n.owner ?? null, type: n.pieceType ? { op: "pieceType", id: n.pieceType } : null, tag: n.tag ?? null, region: n.region ?? null }), n.operator, n.value),
  },
  // ── piece ──
  { type: "pieceExists", category: "piece", description: "The piece exists on the board.", schema: schema("pieceExists", pieceParam), expand: (n) => and(notNull(piece(n)), { op: "eq", args: [{ op: "get", object: piece(n), key: "location" }, "board"] }) },
  { type: "pieceType", category: "piece", description: "The piece is of one of the types.", schema: schema("pieceType", { ...pieceParam, types: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } }, minItems: 1 } }, ["types"]), expand: (n) => ({ op: "contains", list: (n.types as string[]).map((t) => ({ op: "pieceType", id: t })), value: get(piece(n), "type") }) },
  { type: "pieceOwner", category: "piece", description: "The piece belongs to the player.", schema: schema("pieceOwner", { ...pieceParam, ...playerParam }), expand: (n) => ({ op: "eq", args: [get(piece(n), "owner"), player(n)] }) },
  { type: "pieceColor", category: "piece", description: "The piece has the display colour.", schema: schema("pieceColor", { ...pieceParam, color: expr("Colour.", "string") }, ["color"]), expand: (n) => ({ op: "eq", args: [get(piece(n), "color"), n.color] }) },
  {
    type: "pieceHasTag", category: "piece", description: "The piece type matches the tags: a list with mode any (default) or all, or a {all, any, none} match. A trailing * matches a namespace prefix.",
    schema: schema("pieceHasTag", { ...pieceParam, tags: TAG_MATCH_SCHEMA, mode: { enum: ["any", "all"], default: "any" } }, ["tags"]),
    expand: (n) => ({ op: "matchTags", tags: get(piece(n), "tags"), match: Array.isArray(n.tags) && n.mode === "all" ? { all: n.tags } : n.tags }),
  },
  { type: "pieceAt", category: "piece", description: "The piece is on the cell.", schema: schema("pieceAt", { ...pieceParam, ...cellParam() }, ["cell"]), expand: (n) => ({ op: "eq", args: [get(piece(n), "cell"), n.cell] }) },
  { type: "pieceInRegion", category: "piece", description: "The piece is inside a region (role names resolved via the owner).", schema: schema("pieceInRegion", { ...pieceParam, region: expr("Region name or role.", "string") }, ["region"]), expand: (n) => ({ op: "inRegion", cell: get(piece(n), "cell"), region: n.region, player: get(piece(n), "owner") }), example: { type: "pieceInRegion", piece: "$movingPiece", region: "pawnStart" } },
  { type: "pieceThreatened", category: "piece", description: "An enemy attacks the piece.", schema: schema("pieceThreatened", pieceParam), expand: (n) => ({ op: "threatened", cell: get(piece(n), "cell"), perspective: get(piece(n), "owner") }) },
  { type: "pieceProtected", category: "piece", description: "A friendly piece defends the piece.", schema: schema("pieceProtected", pieceParam), expand: (n) => ({ op: "threatened", cell: get(piece(n), "cell"), by: get(piece(n), "owner") }) },
  { type: "pieceHasMoved", category: "piece", description: "The piece has moved at least once.", schema: schema("pieceHasMoved", pieceParam), expand: (n) => get(piece(n), "hasMoved") },
  { type: "pieceHasCaptured", category: "piece", description: "The piece has captured at least once.", schema: schema("pieceHasCaptured", pieceParam), expand: (n) => ({ op: "gt", args: [get(piece(n), "captureCount"), 0] }) },
  { type: "pieceHasEffect", category: "piece", description: "The piece carries the effect.", schema: schema("pieceHasEffect", { ...pieceParam, effect: { type: "string", "x-ref": { kind: "effect" } } }, ["effect"]), expand: (n) => ({ op: "contains", list: get(piece(n), "effects"), value: n.effect }) },
  {
    type: "pieceHasLegalMove", category: "piece", description: "The piece has at least one legal action (for its owner).",
    schema: schema("pieceHasLegalMove", pieceParam),
    expand: (n) => ({ op: "any", list: legalOf(get(piece(n), "owner")), as: "a", where: { op: "eq", args: ["$a.piece", piece(n)] } }),
  },
  {
    type: "pieceVariable", category: "piece", description: "Compares a piece variable.",
    schema: schema("pieceVariable", { ...pieceParam, key: { type: "string" }, ...compareParams }, ["key", "value"]),
    expand: (n) => cmp({ op: "variable", scope: "piece", key: n.key, target: piece(n) }, n.operator, n.value),
  },
  // ── board ──
  { type: "cellExists", category: "board", description: "The cell exists.", schema: schema("cellExists", cellParam(), ["cell"]), expand: (n) => and(notNull(n.cell), get(n.cell, "exists")) },
  { type: "cellEmpty", category: "board", description: "The cell exists and is empty.", schema: schema("cellEmpty", cellParam(), ["cell"]), expand: (n) => and(notNull(n.cell), get(n.cell, "empty")) },
  { type: "cellOccupied", category: "board", description: "The cell is occupied (optionally by a given player's piece).", schema: schema("cellOccupied", { ...cellParam(), by: expr("Owner filter.", "player|null") }, ["cell"]), expand: (n) => (n.by === undefined ? notNull(get(n.cell, "occupant")) : and(notNull(get(n.cell, "occupant")), { op: "eq", args: [get(get(n.cell, "occupant"), "owner"), n.by] })) },
  {
    type: "cellContains", category: "board", description: "The cell contains a particular piece or a piece of a type.",
    schema: schema("cellContains", { ...cellParam(), piece: expr("Piece.", "piece|null"), pieceType: { type: "string", "x-ref": { kind: "piece" } } }, ["cell"]),
    expand: (n) => (n.pieceType ? and(notNull(get(n.cell, "occupant")), { op: "eq", args: [get(get(n.cell, "occupant"), "type"), n.pieceType] }) : { op: "eq", args: [get(n.cell, "occupant"), n.piece ?? null] }),
  },
  { type: "cellInRegion", category: "board", description: "The cell is in a region (role names via `player`).", schema: schema("cellInRegion", { ...cellParam(), region: expr("Region.", "string"), player: expr("Player for roles.", "player|null") }, ["cell", "region"]), expand: (n) => ({ op: "inRegion", cell: n.cell, region: n.region, player: n.player ?? null }) },
  { type: "cellThreatened", category: "board", description: "The cell is attacked (by `by`, or by enemies of `perspective`).", schema: schema("cellThreatened", { ...cellParam(), by: expr("Attackers.", "any"), perspective: expr("Perspective player.", "player|null") }, ["cell"]), expand: (n) => ({ op: "threatened", cell: n.cell, by: n.by ?? null, perspective: n.perspective ?? "$player" }) },
  { type: "pathClear", category: "board", description: "Every cell of the path is empty (default: the movement's $path).", schema: schema("pathClear", { cells: expr("Cells.", "list<cell>") }), expand: (n) => ({ op: "pathClear", cells: n.cells ?? "$path" }) },
  { type: "movementPathClear", category: "board", description: "Alias of pathClear for the movement's $path.", schema: schema("movementPathClear", {}), expand: () => ({ op: "pathClear", cells: "$path" }) },
  {
    type: "pathContains", category: "board", description: "Compares the number of pieces on the path cells matching owner/type.",
    schema: schema("pathContains", { cells: expr("Cells (default $path).", "list<cell>"), owner: expr("Owner.", "player|null"), pieceType: { type: "string", "x-ref": { kind: "piece" } }, operator: { ...operator, default: "greaterOrEqual" }, value: { ...expr("Count.", "integer"), default: 1 } }),
    expand: (n) =>
      cmp(
        count({
          op: "filter", list: n.cells ?? "$path", as: "c",
          where: and(notNull("$c.occupant"), ...(n.owner !== undefined ? [{ op: "eq", args: ["$c.occupant.owner", n.owner] }] : []), ...(n.pieceType ? [{ op: "eq", args: ["$c.occupant.type", n.pieceType] }] : [])),
        }),
        n.operator ?? "greaterOrEqual",
        n.value ?? 1,
      ),
  },
  { type: "distance", category: "board", description: "Compares the distance between two cells.", schema: schema("distance", { from: expr("From.", "cell"), to: expr("To.", "cell"), metric: { enum: ["chebyshev", "manhattan", "euclidean", "file", "rank"], default: "chebyshev" }, ...compareParams }, ["from", "to", "value"]), expand: (n) => cmp({ op: "distance", from: n.from, to: n.to, metric: n.metric ?? "chebyshev" }, n.operator, n.value) },
  { type: "lineOfSight", category: "board", description: "Two cells are aligned with nothing between them.", schema: schema("lineOfSight", { from: expr("From.", "cell"), to: expr("To.", "cell") }, ["from", "to"]), expand: (n) => ({ op: "lineOfSight", from: n.from, to: n.to }) },
  { type: "cellsAdjacent", category: "board", description: "Two cells touch.", schema: schema("cellsAdjacent", { a: expr("Cell.", "cell"), b: expr("Cell.", "cell"), diagonal: { type: "boolean", default: true } }, ["a", "b"]), expand: (n) => ({ op: "adjacent", a: n.a, b: n.b, diagonal: n.diagonal ?? true }) },
  {
    type: "pieceCount", category: "board", description: "Compares the number of pieces on the board matching the filters.",
    schema: schema("pieceCount", { owner: expr("Owner.", "player|null"), pieceType: { type: "string", "x-ref": { kind: "piece" } }, tag: expr("Tag.", "string|null"), region: expr("Region.", "string|null"), ...compareParams }, ["value"]),
    expand: (n) => cmp(count({ op: "pieces", owner: n.owner ?? null, type: n.pieceType ? { op: "pieceType", id: n.pieceType } : null, tag: n.tag ?? null, region: n.region ?? null }), n.operator, n.value),
  },
  // ── game ──
  { type: "currentPlayer", category: "game", description: "The player to act is `player`.", schema: schema("currentPlayer", playerParam), expand: (n) => ({ op: "eq", args: ["$state.currentPlayer", player(n)] }) },
  { type: "currentTeam", category: "game", description: "The player to act belongs to the team.", schema: schema("currentTeam", { team: expr("Team id.", "string") }, ["team"]), expand: (n) => ({ op: "eq", args: ["$state.currentPlayer.team", n.team] }) },
  { type: "turnNumber", category: "game", description: "Compares the turn number.", schema: schema("turnNumber", compareParams, ["value"]), expand: (n) => cmp("$state.turnNumber", n.operator, n.value) },
  { type: "moveNumber", category: "game", description: "Compares the full-move number.", schema: schema("moveNumber", compareParams, ["value"]), expand: (n) => cmp("$state.moveNumber", n.operator, n.value) },
  { type: "plyNumber", category: "game", description: "Compares the number of committed actions.", schema: schema("plyNumber", compareParams, ["value"]), expand: (n) => cmp("$state.ply", n.operator, n.value) },
  { type: "gamePhase", category: "game", description: "The control phase is one of the given phases.", schema: schema("gamePhase", { phases: { type: "array", items: { type: "string" }, minItems: 1 } }, ["phases"]), expand: (n) => ({ op: "contains", list: n.phases, value: "$state.phase" }) },
  {
    type: "previousMove", category: "game", description: "The last committed action matches the filters (player, piece type, tag, destination).",
    schema: schema("previousMove", { player: expr("Player.", "player|null"), pieceType: { type: "string", "x-ref": { kind: "piece" } }, tag: { type: "string" }, to: expr("Destination.", "cell|null") }),
    expand: (n) =>
      and(
        notNull("$state.lastMove"),
        ...(n.player !== undefined ? [{ op: "eq", args: ["$state.lastMove.player", n.player] }] : []),
        ...(n.pieceType ? [{ op: "eq", args: ["$state.lastMove.data.pieceType", n.pieceType] }] : []),
        ...(n.tag ? [{ op: "contains", list: { op: "coalesce", args: ["$state.lastMove.data.tags", []] }, value: n.tag }] : []),
        ...(n.to !== undefined ? [{ op: "eq", args: ["$state.lastMove.data.to", n.to] }] : []),
      ),
  },
  { type: "lastCapture", category: "game", description: "A capture has happened (optionally by `player`).", schema: schema("lastCapture", { player: expr("Capturing player.", "player|null") }), expand: (n) => (n.player === undefined ? notNull("$state.lastCapture") : and(notNull("$state.lastCapture"), { op: "eq", args: ["$state.lastCapture.player", n.player] })) },
  { type: "legalActionCount", category: "game", description: "Compares the number of legal actions of a player.", schema: schema("legalActionCount", { ...playerParam, ...compareParams }, ["value"]), expand: (n) => cmp(count(legalOf(player(n))), n.operator, n.value) },
  { type: "positionRepetition", category: "game", description: "Compares how often the current position has occurred.", schema: schema("positionRepetition", { operator: { ...operator, default: "greaterOrEqual" }, value: expr("Count.", "integer") }, ["value"]), expand: (n) => cmp({ op: "positionCount" }, n.operator ?? "greaterOrEqual", n.value) },
  { type: "movesSinceCapture", category: "game", description: "Compares the number of actions since the last capture.", schema: schema("movesSinceCapture", { operator: { ...operator, default: "greaterOrEqual" }, value: expr("Plies.", "integer") }, ["value"]), expand: (n) => cmp({ op: "pliesSince", tags: ["capture"] }, n.operator ?? "greaterOrEqual", n.value) },
  {
    type: "movesSinceReset", category: "game", description: "Compares the number of actions since one carrying any reset tag (e.g. capture, pawn_move).",
    schema: schema("movesSinceReset", { tags: { type: "array", items: { type: "string" }, minItems: 1 }, operator: { ...operator, default: "greaterOrEqual" }, value: expr("Plies.", "integer") }, ["tags", "value"]),
    expand: (n) => cmp({ op: "pliesSince", tags: n.tags }, n.operator ?? "greaterOrEqual", n.value),
  },
  { type: "check", category: "game", description: "The player's royal piece is attacked.", schema: schema("check", playerParam), expand: (n) => ({ op: "inCheck", player: player(n) }) },
  { type: "checkmate", category: "game", description: "The player is in check and has no legal action.", schema: schema("checkmate", playerParam), expand: (n) => and({ op: "inCheck", player: player(n) }, { op: "eq", args: [count(legalOf(player(n))), 0] }) },
  { type: "stalemate", category: "game", description: "The player is not in check and has no legal action.", schema: schema("stalemate", playerParam), expand: (n) => and(not({ op: "inCheck", player: player(n) }), { op: "eq", args: [count(legalOf(player(n))), 0] }) },
  { type: "noLegalActions", category: "game", description: "The player has no legal action.", schema: schema("noLegalActions", playerParam), expand: (n) => ({ op: "eq", args: [count(legalOf(player(n))), 0] }) },
  {
    type: "deadPosition", category: "game", description: "The position is dead according to a content-defined reusable condition (e.g. standard insufficient material). Detection is only as complete as that definition.",
    schema: schema("deadPosition", { definition: { type: "string", "x-ref": { kind: "condition", composition: true } }, args: { type: "object" } }, ["definition"]),
    expand: (n) => ({ op: "call", expression: n.definition, args: n.args ?? {} }),
  },
  { type: "playerEliminated", category: "game", description: "The player is no longer active.", schema: schema("playerEliminated", playerParam), expand: (n) => ({ op: "neq", args: [get(player(n), "status"), "active"] }) },
  { type: "clockExpired", category: "game", description: "The player's clock reached zero.", schema: schema("clockExpired", playerParam), expand: (n) => ({ op: "lte", args: [{ op: "coalesce", args: [{ op: "clockRemaining", player: player(n) }, 1] }, 0] }) },
  {
    type: "scoreThreshold", category: "game", description: "Compares a player variable (default key \"score\") with a threshold.",
    schema: schema("scoreThreshold", { ...playerParam, key: { type: "string", default: "score" }, operator: { ...operator, default: "greaterOrEqual" }, value: expr("Threshold.") }, ["value"]),
    expand: (n) => cmp({ op: "variable", scope: "player", key: n.key ?? "score", target: player(n) }, n.operator ?? "greaterOrEqual", n.value),
  },
];

export function registerConditionPrimitives(r: ConditionRegistry): void {
  for (const c of CONDITION_PRIMITIVES) r.register(c);
}
