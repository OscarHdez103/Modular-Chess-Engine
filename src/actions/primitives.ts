/**
 * Built-in action primitives (spec §17). Parameters are expressions unless noted; actions are
 * listed with their JSON schema so the loader validates them and the editor can build forms.
 */
import { refId, isRef, makeRef } from "../expressions/values.js";
import { setCellBlocked, setCellExists } from "../state/mutations.js";
import { modifyVariable, MODIFY_OPERATIONS, type ModifyOperation } from "../variables/operations.js";
import type { VariableScope } from "../variables/catalog.js";
import type { Relationship } from "../state/types.js";
import { capturePiece, changeOwner, reserveTypeResolver, createPieceAt, dropFromReserve, movePieceTo, moveTogether, removePiece, resolvePlacement, transformPiece, type OccupiedPolicy } from "./piece-ops.js";
import { VISUAL_SPEC_PROPS } from "../content/schema/rules-kinds.js";
import { ActionError, type ActionPrimitive, type ActionRunContext, type EffectTarget } from "./types.js";
import type { ActionRegistry } from "./executor.js";
import { takeOffBoard } from "../state/mutations.js";

// ───────────────────────────── schema helpers ─────────────────────────────

const E = (type: string, description: string) => ({ "x-expression": type, description });
/** The look of a visual, as plain values (overrides of a visual definition; see VISUAL_SPEC_PROPS). */
const VISUAL_OVERRIDES: Record<string, unknown> = Object.fromEntries(
  Object.entries(VISUAL_SPEC_PROPS)
    .filter(([k]) => k !== "text" && k !== "title")
    .map(([k, v]) => [k, (v as { anyOf?: unknown[] }).anyOf ? v : v]),
);
/** A capture's reserve type: "current", "original" or a computed piece type (see movement capture.reserveAs). */
const RESERVE_AS = {
  "x-expression": "pieceType|string|null",
  "x-literals": ["current", "original"],
  "x-literal-choice": true,
  default: "current",
  description: 'Type the piece takes in the reserve: "current" (unchanged), "original" (its type before any promotion/transformation) or a computed piece type ($capturedPiece, $capturingPiece, $player; null = unchanged).',
};
const reserveSpec = (v: unknown): "current" | "original" | { expression: unknown } | undefined => (v === undefined || v === "current" ? undefined : v === "original" ? "original" : { expression: v });
const C = (description: string) => ({ "x-condition": true, description });
const A = (description: string) => ({ type: "array", items: { type: "object", required: ["type"], "x-primitive": "action" }, description });
const POLICY = { enum: ["fail", "replace", "skip", "nearestEmpty", "randomEmpty"], default: "fail", description: "What to do if the target cell is occupied or missing." };
function S(type: string, props: Record<string, unknown>, required: string[] = []): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["type", ...required],
    properties: {
      type: { const: type },
      onFailure: { enum: ["abort", "skip"], default: "abort", description: "abort: roll back the whole action chain; skip: undo only this action and continue." },
      comment: { type: "string" },
      ...props,
    },
  };
}

// ───────────────────────────── evaluation helpers ─────────────────────────────

function pieceId(ctx: ActionRunContext, v: unknown, what = "piece"): string {
  const r = ctx.eval(v ?? "$piece");
  const id = refId(r);
  if (!id || !ctx.host.state.pieces[id]) ctx.fail(`${what} must be an existing piece (got ${JSON.stringify(r)})`);
  return id!;
}
function playerId(ctx: ActionRunContext, v: unknown, what = "player"): string {
  const r = ctx.eval(v ?? "$player");
  const id = refId(r);
  if (!id || !ctx.host.state.players[id]) ctx.fail(`${what} must be a player (got ${JSON.stringify(r)})`);
  return id!;
}
function playerIds(ctx: ActionRunContext, v: unknown): string[] {
  const r = ctx.eval(v);
  const list = Array.isArray(r) ? r : [r];
  return list.map((x) => {
    const id = refId(x);
    if (!id || !ctx.host.state.players[id]) ctx.fail(`unknown player ${JSON.stringify(x)}`);
    return id!;
  });
}
function cellId(ctx: ActionRunContext, v: unknown, what = "cell"): string {
  const r = ctx.eval(v);
  if (isRef(r, "cell")) return r.id;
  if (typeof r === "string" && ctx.host.world.topology.has(r)) return r;
  if (Array.isArray(r)) {
    const id = ctx.host.world.topology.idAt(r as [number, number]);
    if (id) return id;
  }
  return ctx.fail(`${what} must be a cell of this board (got ${JSON.stringify(r)})`);
}
function num(ctx: ActionRunContext, v: unknown, what: string): number {
  const r = ctx.eval(v);
  if (typeof r !== "number") ctx.fail(`${what} must be a number`);
  return r as number;
}
function str(ctx: ActionRunContext, v: unknown, what: string): string {
  const r = ctx.eval(v);
  if (typeof r !== "string") ctx.fail(`${what} must be a string`);
  return r as string;
}
function pick<T>(ctx: ActionRunContext, xs: T[]): T {
  return ctx.host.writer.withRng((rng) => rng.pick(xs));
}
function api<K extends "control" | "results" | "clocks" | "effects" | "rules" | "choices" | "engine" | "presentation">(ctx: ActionRunContext, k: K) {
  const a = ctx.host[k];
  if (!a) ctx.fail(`this action needs the ${k} system, which is not available in this context`);
  return a!;
}
function effectTarget(ctx: ActionRunContext, kind: string, v: unknown): EffectTarget {
  if (kind === "game") return { kind: "game" };
  const r = ctx.eval(v);
  const id = refId(r);
  if (!id) ctx.fail("effect target is missing");
  return { kind: kind as "piece", id: id! };
}
function vectorOf(ctx: ActionRunContext, v: unknown): [number, number] {
  const r = ctx.eval(v);
  if (!Array.isArray(r) || r.length !== 2) ctx.fail("vector must be [dx, dy]");
  return r as [number, number];
}

const VAR_SCOPES = ["game", "player", "team", "piece", "pieceType", "cell", "turn", "trigger", "engine"];

// ───────────────────────────── primitives ─────────────────────────────

export const ACTION_PRIMITIVES: ActionPrimitive[] = [
  // ── piece ──
  {
    type: "movePiece", category: "piece", description: "Moves a board piece to an empty cell (counts as a move of that piece).",
    schema: S("movePiece", { piece: E("piece", "Piece (default $piece)."), to: E("cell", "Destination."), ifOccupied: POLICY }, ["to"]),
    execute(n, ctx) {
      const id = pieceId(ctx, n.piece);
      const to = resolvePlacement(ctx.host, cellId(ctx, n.to, "to"), (n.ifOccupied as OccupiedPolicy) ?? "fail", (xs) => pick(ctx, xs));
      if (to) movePieceTo(ctx.host, id, to);
    },
  },
  {
    type: "capturePiece", category: "piece", description: "Captures a piece: removed, put into the capturer's reserve, or converted.",
    schema: S("capturePiece", { piece: E("piece", "Victim."), by: E("piece|null", "Capturing piece."), player: E("player|null", "Capturing player (default: owner of `by`, else $player)."), outcome: { enum: ["remove", "reserve", "convert"], default: "remove" }, reserveAs: RESERVE_AS }, ["piece"]),
    execute(n, ctx) {
      const victim = pieceId(ctx, n.piece);
      const by = n.by === undefined ? null : refId(ctx.eval(n.by));
      const player = n.player !== undefined ? playerId(ctx, n.player) : by ? ctx.host.state.pieces[by]?.owner ?? null : refId(ctx.eval("$player"));
      const reserveType = reserveTypeResolver(reserveSpec(n.reserveAs), ctx.host, (e, b) => ctx.eval(e, b), by, player);
      capturePiece(ctx.host, victim, by, (n.outcome as "remove") ?? "remove", { capturingPlayer: player, reserveType });
    },
  },
  {
    type: "createPiece", category: "piece", description: "Creates a piece on a cell (or in a reserve when no cell is given). The new piece is bound as `as` (default $created).",
    schema: S("createPiece", { pieceType: { type: "string", "x-ref": { kind: "piece" } }, pieceTypeFrom: E("pieceType|string", "Dynamic piece type (e.g. a random choice)."), owner: E("player|null", "Owner (default $player)."), cell: E("cell|null", "Cell."), ifOccupied: POLICY, as: { type: "string", default: "created" } }),
    execute(n, ctx) {
      const t = n.pieceType ? String(n.pieceType) : refId(ctx.eval(n.pieceTypeFrom));
      if (!t) ctx.fail("pieceType or pieceTypeFrom is required");
      const owner = n.owner === null ? null : playerId(ctx, n.owner, "owner");
      let cell: string | null = null;
      if (n.cell !== undefined && n.cell !== null) {
        cell = resolvePlacement(ctx.host, cellId(ctx, n.cell), (n.ifOccupied as OccupiedPolicy) ?? "fail", (xs) => pick(ctx, xs));
        if (!cell) return;
      }
      const id = createPieceAt(ctx.host, { type: t!, owner, cell });
      if (!cell) takeOffBoard(ctx.host.writer, id, "reserve", owner);
      ctx.setBinding(String(n.as ?? "created"), makeRef("piece", id));
    },
  },
  { type: "removePiece", category: "piece", description: "Removes a piece from the game (not a capture).", schema: S("removePiece", { piece: E("piece", "Piece.") }), execute: (n, ctx) => removePiece(ctx.host, pieceId(ctx, n.piece)) },
  {
    type: "transformPiece", category: "piece", description: "Changes a piece's type (promotion, evolution). preserveState keeps variables/effects.",
    schema: S("transformPiece", { piece: E("piece", "Piece."), to: E("pieceType|string", "New type (expression; may be random)."), preserveState: { type: "boolean", default: true } }, ["to"]),
    execute(n, ctx) {
      const to = refId(ctx.eval(n.to));
      if (!to) ctx.fail("`to` must be a piece type");
      transformPiece(ctx.host, pieceId(ctx, n.piece), to!, n.preserveState !== false);
    },
  },
  { type: "changeOwner", category: "piece", description: "Gives a piece to another player.", schema: S("changeOwner", { piece: E("piece", "Piece."), owner: E("player", "New owner.") }, ["owner"]), execute: (n, ctx) => changeOwner(ctx.host, pieceId(ctx, n.piece), playerId(ctx, n.owner, "owner")) },
  {
    type: "swapPieces", category: "piece", description: "Two board pieces exchange cells.",
    schema: S("swapPieces", { a: E("piece", "First piece."), b: E("piece", "Second piece.") }, ["a", "b"]),
    execute(n, ctx) {
      const a = pieceId(ctx, n.a, "a");
      const b = pieceId(ctx, n.b, "b");
      const s = ctx.host.state;
      if (s.pieces[a]!.location !== "board" || s.pieces[b]!.location !== "board") ctx.fail("both pieces must be on the board");
      moveTogether(ctx.host, [{ pieceId: a, to: s.pieces[b]!.cell! }, { pieceId: b, to: s.pieces[a]!.cell! }]);
    },
  },
  {
    type: "teleportPiece", category: "piece", description: "Moves a piece to any cell (does not count as a move unless countsAsMove).",
    schema: S("teleportPiece", { piece: E("piece", "Piece."), to: E("cell", "Destination."), ifOccupied: POLICY, countsAsMove: { type: "boolean", default: false } }, ["to"]),
    execute(n, ctx) {
      const id = pieceId(ctx, n.piece);
      const p = ctx.host.state.pieces[id]!;
      const to = resolvePlacement(ctx.host, cellId(ctx, n.to, "to"), (n.ifOccupied as OccupiedPolicy) ?? "fail", (xs) => pick(ctx, xs));
      if (!to) return;
      const count = p.moveCount;
      movePieceTo(ctx.host, id, to);
      if (n.countsAsMove !== true) ctx.host.writer.set(p, "moveCount", count);
    },
  },
  {
    type: "duplicatePiece", category: "piece", description: "Creates a copy of a piece (same type, owner and variables) on a cell.",
    schema: S("duplicatePiece", { piece: E("piece", "Original."), cell: E("cell", "Where the copy goes."), ifOccupied: { ...POLICY, default: "nearestEmpty" }, as: { type: "string", default: "created" } }, ["cell"]),
    execute(n, ctx) {
      const src = ctx.host.state.pieces[pieceId(ctx, n.piece)]!;
      const cell = resolvePlacement(ctx.host, cellId(ctx, n.cell), (n.ifOccupied as OccupiedPolicy) ?? "nearestEmpty", (xs) => pick(ctx, xs));
      if (!cell) return;
      const id = createPieceAt(ctx.host, { type: src.type, owner: src.owner, cell, vars: JSON.parse(JSON.stringify(src.vars)) });
      ctx.setBinding(String(n.as ?? "created"), makeRef("piece", id));
    },
  },
  {
    type: "returnCaptured", category: "piece", description: "Returns a captured piece (default: the most recently captured piece of `owner`) to a cell.",
    schema: S("returnCaptured", { piece: E("piece|null", "Captured piece."), owner: E("player", "Original owner (default $player)."), cell: E("cell", "Cell."), ifOccupied: POLICY }, ["cell"]),
    execute(n, ctx) {
      const s = ctx.host.state;
      let id = n.piece !== undefined ? refId(ctx.eval(n.piece)) : null;
      if (!id) {
        const owner = playerId(ctx, n.owner, "owner");
        const captured = Object.values(s.pieces).filter((p) => p.location === "captured" && p.owner === owner);
        id = captured[captured.length - 1]?.id ?? null;
      }
      if (!id || s.pieces[id]?.location !== "captured") ctx.fail("no captured piece to return");
      const cell = resolvePlacement(ctx.host, cellId(ctx, n.cell), (n.ifOccupied as OccupiedPolicy) ?? "fail", (xs) => pick(ctx, xs));
      if (!cell) return;
      ctx.host.writer.set(s.pieces[id!]!, "location", "reserve");
      dropFromReserve(ctx.host, id!, cell);
    },
  },
  {
    type: "toReserve", category: "piece", description: "Puts a piece into a player's reserve (taking it off the board).",
    schema: S("toReserve", { piece: E("piece", "Piece."), player: E("player", "Reserve owner (default the piece's owner)."), changeOwner: { type: "boolean", default: true }, reserveAs: RESERVE_AS }),
    execute(n, ctx) {
      const id = pieceId(ctx, n.piece);
      const p = ctx.host.state.pieces[id]!;
      const player = n.player !== undefined ? playerId(ctx, n.player) : p.owner;
      const t = reserveTypeResolver(reserveSpec(n.reserveAs), ctx.host, (e, b) => ctx.eval(e, b), null, player)?.(id);
      takeOffBoard(ctx.host.writer, id, "reserve", player);
      if (n.changeOwner !== false && player !== p.owner) changeOwner(ctx.host, id, player);
      if (t && t !== ctx.host.state.pieces[id]!.type) transformPiece(ctx.host, id, t, false, "reserve");
    },
  },
  {
    type: "dropFromReserve", category: "piece", description: "Places a reserve piece (or the first reserve piece of a type) on an empty cell.",
    schema: S("dropFromReserve", { piece: E("piece|null", "Reserve piece."), pieceType: { type: "string", "x-ref": { kind: "piece" } }, player: E("player", "Reserve owner (default $player)."), cell: E("cell", "Cell.") }, ["cell"]),
    execute(n, ctx) {
      let id = n.piece !== undefined ? refId(ctx.eval(n.piece)) : null;
      if (!id) {
        const player = playerId(ctx, n.player);
        id = Object.values(ctx.host.state.pieces).find((p) => p.location === "reserve" && p.heldBy === player && (!n.pieceType || p.type === n.pieceType))?.id ?? null;
      }
      if (!id) ctx.fail("no matching reserve piece");
      dropFromReserve(ctx.host, id!, cellId(ctx, n.cell));
    },
  },
  {
    type: "setPieceProperty", category: "piece", description: "Changes a piece's display colour override.",
    schema: S("setPieceProperty", { piece: E("piece", "Piece."), color: E("string|null", "Colour override (null = owner's colour).") }),
    execute(n, ctx) {
      const p = ctx.host.state.pieces[pieceId(ctx, n.piece)]!;
      if (n.color !== undefined) ctx.host.writer.set(p, "color", ctx.eval(n.color) as string | null);
    },
  },
  {
    type: "modifyVariable", category: "logic", description: "Changes a variable of any scope: set, add, subtract, multiply, divide, min, max, clamp, reset, toggle, append, remove.",
    schema: S("modifyVariable", { scope: { enum: VAR_SCOPES }, key: { type: "string" }, target: E("any", "Owner of the variable (piece/player/cell/…); defaults from context."), operation: { enum: MODIFY_OPERATIONS as unknown as string[], default: "set" }, value: E("any", "Operand.") }, ["scope", "key"]),
    execute(n, ctx) {
      const scope = String(n.scope) as VariableScope;
      let target: string | null = null;
      if (n.target !== undefined) target = refId(ctx.eval(n.target));
      else {
        const pickB = (...names: string[]) => names.map((x) => ctx.bindings[x]).find((v) => isRef(v));
        const b =
          scope === "piece" ? pickB("piece", "movingPiece") :
          scope === "player" || scope === "engine" ? pickB("player", "actingPlayer", "owner") :
          scope === "cell" ? pickB("cell", "destination") : undefined;
        target = b ? refId(b) : null;
        if (scope === "pieceType") target = refId(ctx.eval("$piece.type"));
        if (scope === "team") target = refId(ctx.eval("$player.team"));
        if (scope === "trigger") target = refId(ctx.bindings.trigger);
      }
      const op = (n.operation as ModifyOperation) ?? "set";
      const operand = n.value === undefined ? undefined : ctx.eval(n.value);
      const change = modifyVariable(ctx.host.world.variables, ctx.host.writer, scope, String(n.key), target, op, operand);
      if (ctx.host.bus.hasListeners("variable.changed", "after", ctx.host.writer.inSimulation)) {
        ctx.host.emit("variable.changed", "after", { ...change, target: change.target });
      }
    },
    example: { type: "modifyVariable", scope: "player", target: "black", key: "engineElo", operation: "add", value: 100 },
  },
  {
    type: "applyEffect", category: "piece", description: "Applies an effect to a piece, cell, player, team or the game.",
    schema: S("applyEffect", { effect: { type: "string", "x-ref": { kind: "effect" } }, targetKind: { enum: ["piece", "cell", "player", "team", "game"], default: "piece" }, target: E("any", "Target (default $piece)."), duration: E("integer|null", "Override duration."), stacks: E("integer", "Stacks to add.") }, ["effect"]),
    execute(n, ctx) {
      const kind = String(n.targetKind ?? "piece");
      const target = effectTarget(ctx, kind, n.target ?? (kind === "piece" ? "$piece" : kind === "cell" ? "$cell" : "$player"));
      api(ctx, "effects").apply(String(n.effect), target, {
        durationOverride: n.duration === undefined ? undefined : (ctx.eval(n.duration) as number),
        stacks: n.stacks === undefined ? 1 : num(ctx, n.stacks, "stacks"),
        source: refId(ctx.bindings.piece) ?? null,
      });
      // The effect's own visual, shown on its target.
      const eff = ctx.host.world.snapshot.definitions[String(n.effect)] as { visual?: unknown; name?: string } | undefined;
      if (eff?.visual !== undefined && !ctx.host.writer.inSimulation && ctx.host.presentation) {
        const spec = typeof eff.visual === "string" ? (ctx.host.world.snapshot.definitions[eff.visual] as Record<string, unknown> | undefined) : (eff.visual as Record<string, unknown>);
        if (spec) {
          const st = ctx.host.state;
          const cell = target.kind === "piece" ? st.pieces[target.id!]?.cell : target.kind === "cell" ? target.id : null;
          ctx.host.presentation.push({ kind: "visual", data: { style: "highlight", ...spec, cells: cell ? [cell] : [], pieces: target.kind === "piece" ? [target.id] : [] } });
        }
      }
    },
  },
  {
    type: "removeEffect", category: "piece", description: "Removes an effect from its target.",
    schema: S("removeEffect", { effect: { type: "string", "x-ref": { kind: "effect" } }, targetKind: { enum: ["piece", "cell", "player", "team", "game"], default: "piece" }, target: E("any", "Target.") }, ["effect"]),
    execute(n, ctx) {
      const kind = String(n.targetKind ?? "piece");
      api(ctx, "effects").remove(String(n.effect), effectTarget(ctx, kind, n.target ?? (kind === "piece" ? "$piece" : kind === "cell" ? "$cell" : "$player")));
    },
  },
  // ── board ──
  { type: "addCell", category: "board", description: "Makes a potential cell (inside maxBounds) exist.", schema: S("addCell", { cell: E("cell", "Cell.") }, ["cell"]), execute: (n, ctx) => setCellExists(ctx.host.writer, cellId(ctx, n.cell), true) },
  {
    type: "removeCell", category: "board", description: "Removes a cell; an occupant is removed first if ifOccupied is \"removePiece\".",
    schema: S("removeCell", { cell: E("cell", "Cell."), ifOccupied: { enum: ["fail", "removePiece", "skip"], default: "fail" } }, ["cell"]),
    execute(n, ctx) {
      const c = cellId(ctx, n.cell);
      const occ = ctx.host.state.occupancy[c];
      if (occ) {
        if (n.ifOccupied === "skip") return;
        if (n.ifOccupied === "removePiece") removePiece(ctx.host, occ);
      }
      setCellExists(ctx.host.writer, c, false);
    },
  },
  { type: "blockCell", category: "board", description: "Blocks a cell (nothing may enter or pass).", schema: S("blockCell", { cell: E("cell", "Cell.") }, ["cell"]), execute: (n, ctx) => setCellBlocked(ctx.host.writer, cellId(ctx, n.cell), true) },
  { type: "unblockCell", category: "board", description: "Unblocks a cell.", schema: S("unblockCell", { cell: E("cell", "Cell.") }, ["cell"]), execute: (n, ctx) => setCellBlocked(ctx.host.writer, cellId(ctx, n.cell), false) },
  {
    type: "setCellInaccessible", category: "board", description: "Makes a cell temporarily inaccessible for a number of plies.",
    schema: S("setCellInaccessible", { cell: E("cell", "Cell."), plies: E("integer", "Duration in plies.") }, ["cell", "plies"]),
    execute(n, ctx) {
      const c = ctx.host.state.board.cells[cellId(ctx, n.cell)]!;
      ctx.host.writer.set(c, "inaccessibleUntilPly", ctx.host.state.control.ply + num(ctx, n.plies, "plies"));
      ctx.host.writer.set(c, "inaccessibleFromPly", ctx.host.state.control.ply);
    },
  },
  { type: "setTerrain", category: "board", description: "Changes a cell's terrain.", schema: S("setTerrain", { cell: E("cell", "Cell."), terrain: E("string|null", "Terrain.") }, ["cell", "terrain"]), execute: (n, ctx) => ctx.host.writer.set(ctx.host.state.board.cells[cellId(ctx, n.cell)]!, "terrain", ctx.eval(n.terrain) as string | null) },
  { type: "setCellOwner", category: "board", description: "Changes a cell's owner.", schema: S("setCellOwner", { cell: E("cell", "Cell."), owner: E("player|null", "Owner.") }, ["cell", "owner"]), execute: (n, ctx) => ctx.host.writer.set(ctx.host.state.board.cells[cellId(ctx, n.cell)]!, "owner", refId(ctx.eval(n.owner))) },
  {
    type: "addLink", category: "board", description: "Creates a portal/adjacency: stepping from `from` by `vector` arrives at `to`.",
    schema: S("addLink", { from: E("cell", "From."), to: E("cell", "To."), vector: E("coordinate", "Step vector."), bidirectional: { type: "boolean", default: true } }, ["from", "to", "vector"]),
    execute(n, ctx) {
      const from = cellId(ctx, n.from, "from");
      const to = cellId(ctx, n.to, "to");
      const v = vectorOf(ctx, n.vector);
      const links = ctx.host.state.board.links;
      ctx.host.writer.set(links, `${from}|${v[0]},${v[1]}`, to);
      if (n.bidirectional !== false) ctx.host.writer.set(links, `${to}|${-v[0]},${-v[1]}`, from);
    },
  },
  {
    type: "removeLink", category: "board", description: "Removes adjacency from a cell in a direction (also cancels static links).",
    schema: S("removeLink", { from: E("cell", "From."), vector: E("coordinate", "Step vector.") }, ["from", "vector"]),
    execute(n, ctx) {
      const v = vectorOf(ctx, n.vector);
      ctx.host.writer.set(ctx.host.state.board.links, `${cellId(ctx, n.from, "from")}|${v[0]},${v[1]}`, null);
    },
  },
  {
    type: "editRegion", category: "board", description: "Adds cells to or removes cells from a named region for the rest of the game.",
    schema: S("editRegion", { region: { type: "string" }, add: E("list<cell>", "Cells to add."), remove: E("list<cell>", "Cells to remove.") }, ["region"]),
    execute(n, ctx) {
      const s = ctx.host.state;
      const name = String(n.region);
      const cur = s.board.regionEdits[name] ?? { added: [], removed: [] };
      const ids = (v: unknown) => ((v === undefined ? [] : (ctx.eval(v) as unknown[])) ?? []).map((x) => refId(x)!).filter(Boolean);
      const add = ids(n.add);
      const rem = ids(n.remove);
      ctx.host.writer.set(s.board.regionEdits, name, {
        added: [...cur.added.filter((c) => !rem.includes(c)), ...add.filter((c) => !cur.added.includes(c))],
        removed: [...cur.removed.filter((c) => !add.includes(c)), ...rem.filter((c) => !cur.removed.includes(c))],
      });
    },
  },
  // ── player ──
  { type: "setPlayerColor", category: "player", description: "Changes a player's colour.", schema: S("setPlayerColor", { player: E("player", "Player."), color: E("string", "Colour.") }, ["color"]), execute: (n, ctx) => ctx.host.writer.set(ctx.host.state.players[playerId(ctx, n.player)]!, "color", str(ctx, n.color, "color")) },
  {
    type: "setPlayerOrientation", category: "player", description: "Changes the directions a player's relative movement uses (forward and right vectors), e.g. rotating a player's pawns.",
    schema: S("setPlayerOrientation", { player: E("player", "Player."), forward: E("coordinate", "Forward vector, e.g. [0, 1]."), right: E("coordinate", "Right vector, e.g. [1, 0].") }, ["forward", "right"]),
    execute(n, ctx) {
      const p = ctx.host.state.players[playerId(ctx, n.player)]!;
      const vec = (v: unknown, what: string): [number, number] => {
        const x = ctx.eval(v);
        if (!Array.isArray(x) || x.length !== 2 || !x.every((c) => Number.isInteger(c))) throw new ActionError(`setPlayerOrientation: ${what} must be an [x, y] integer vector`, "setPlayerOrientation");
        return [x[0], x[1]];
      };
      ctx.host.writer.set(p, "forward", vec(n.forward, "forward"));
      ctx.host.writer.set(p, "right", vec(n.right, "right"));
    },
  },
  {
    type: "setRelationship", category: "player", description: "Sets how `from` treats `to` (friendly, hostile, neutral, allied, temporarilyAllied, independent).",
    schema: S("setRelationship", { from: E("player", "Player."), to: E("player", "Other player."), relationship: { enum: ["friendly", "hostile", "neutral", "allied", "temporarilyAllied", "independent"] }, mutual: { type: "boolean", default: true } }, ["from", "to", "relationship"]),
    execute(n, ctx) {
      const a = playerId(ctx, n.from, "from");
      const b = playerId(ctx, n.to, "to");
      const rel = n.relationship as Relationship;
      ctx.host.writer.set(ctx.host.state.relationships, `${a}>${b}`, rel);
      if (n.mutual !== false) ctx.host.writer.set(ctx.host.state.relationships, `${b}>${a}`, rel);
    },
  },
  { type: "eliminatePlayer", category: "player", description: "Eliminates a player (the game continues if the rules allow).", schema: S("eliminatePlayer", { player: E("player", "Player."), reason: { type: "string", default: "eliminated" } }), execute: (n, ctx) => api(ctx, "results").eliminate(playerId(ctx, n.player), String(n.reason ?? "eliminated")) },
  { type: "restorePlayer", category: "player", description: "Restores an eliminated player.", schema: S("restorePlayer", { player: E("player", "Player.") }), execute: (n, ctx) => api(ctx, "results").restore(playerId(ctx, n.player)) },
  { type: "setController", category: "player", description: "Changes who controls a player (human, bot, remote, automation).", schema: S("setController", { player: E("player", "Player."), controller: { enum: ["human", "bot", "remote", "automation", "any"] } }, ["controller"]), execute: (n, ctx) => ctx.host.writer.set(ctx.host.state.players[playerId(ctx, n.player)]!, "controller", String(n.controller)) },
  {
    type: "grantAbility", category: "player", description: "Gives an ability to a player.",
    schema: S("grantAbility", { player: E("player", "Player."), ability: { type: "string", "x-ref": { kind: "ability" } } }, ["ability"]),
    execute(n, ctx) {
      const p = ctx.host.state.players[playerId(ctx, n.player)]!;
      if (!p.abilities.includes(String(n.ability))) ctx.host.writer.set(p, "abilities", [...p.abilities, String(n.ability)]);
    },
  },
  {
    type: "revokeAbility", category: "player", description: "Removes an ability from a player.",
    schema: S("revokeAbility", { player: E("player", "Player."), ability: { type: "string", "x-ref": { kind: "ability" } } }, ["ability"]),
    execute(n, ctx) {
      const p = ctx.host.state.players[playerId(ctx, n.player)]!;
      ctx.host.writer.set(p, "abilities", p.abilities.filter((a) => a !== n.ability));
    },
  },
  ...(["awardPoints", "removePoints"] as const).map(
    (type): ActionPrimitive => ({
      type, category: "player", description: type === "awardPoints" ? "Adds points to a player variable (default \"score\")." : "Subtracts points from a player variable (default \"score\").",
      schema: S(type, { player: E("player", "Player."), amount: E("number", "Points."), key: { type: "string", default: "score" } }, ["amount"]),
      execute(n, ctx) {
        const p = playerId(ctx, n.player);
        const change = modifyVariable(ctx.host.world.variables, ctx.host.writer, "player", String(n.key ?? "score"), p, type === "awardPoints" ? "add" : "subtract", num(ctx, n.amount, "amount"));
        if (ctx.host.bus.hasListeners("variable.changed", "after", ctx.host.writer.inSimulation)) ctx.host.emit("variable.changed", "after", { ...change });
      },
    }),
  ),
  // ── control ──
  { type: "endTurn", category: "control", description: "Ends the current turn.", schema: S("endTurn", {}), execute: (_n, ctx) => api(ctx, "control").endTurn() },
  { type: "skipTurn", category: "control", description: "The player skips their next turn(s).", schema: S("skipTurn", { player: E("player", "Player."), turns: { ...E("integer", "Turns."), default: 1 } }), execute: (n, ctx) => api(ctx, "control").skipTurns(playerId(ctx, n.player), n.turns === undefined ? 1 : num(ctx, n.turns, "turns")) },
  { type: "grantExtraTurn", category: "control", description: "The player takes additional turn(s) after the current one.", schema: S("grantExtraTurn", { player: E("player", "Player."), turns: { ...E("integer", "Turns."), default: 1 } }), execute: (n, ctx) => api(ctx, "control").grantExtraTurns(playerId(ctx, n.player), n.turns === undefined ? 1 : num(ctx, n.turns, "turns")) },
  { type: "setCurrentPlayer", category: "control", description: "Makes a player act now (starts their turn).", schema: S("setCurrentPlayer", { player: E("player", "Player.") }, ["player"]), execute: (n, ctx) => api(ctx, "control").setCurrentPlayer(playerId(ctx, n.player)) },
  { type: "setTurnOrder", category: "control", description: "Replaces the turn order.", schema: S("setTurnOrder", { players: E("list<player>", "Players in order.") }, ["players"]), execute: (n, ctx) => api(ctx, "control").setTurnOrder(playerIds(ctx, n.players)) },
  { type: "setPhase", category: "control", description: "Switches the control phase.", schema: S("setPhase", { phase: { type: "string" } }, ["phase"]), execute: (n, ctx) => api(ctx, "control").setPhase(String(n.phase)) },
  { type: "setRuleEnabled", category: "control", description: "Enables or disables a ruleset rule by key.", schema: S("setRuleEnabled", { rule: { type: "string" }, enabled: { type: "boolean" } }, ["rule", "enabled"]), execute: (n, ctx) => api(ctx, "rules").setRuleEnabled(String(n.rule), n.enabled === true) },
  { type: "setTriggerEnabled", category: "control", description: "Enables or disables a trigger.", schema: S("setTriggerEnabled", { trigger: { type: "string" }, enabled: { type: "boolean" } }, ["trigger", "enabled"]), execute: (n, ctx) => api(ctx, "rules").setTriggerEnabled(String(n.trigger), n.enabled === true) },
  { type: "declareWinner", category: "control", description: "Declares the winners (others lose) and ends the game.", schema: S("declareWinner", { players: E("player|list<player>", "Winner(s)."), reason: { type: "string" } }, ["players", "reason"]), execute: (n, ctx) => api(ctx, "results").win(playerIds(ctx, n.players), String(n.reason)) },
  { type: "declareLoser", category: "control", description: "Declares losers; with two players the other wins, otherwise the losers are eliminated.", schema: S("declareLoser", { players: E("player|list<player>", "Loser(s)."), reason: { type: "string" } }, ["players", "reason"]), execute: (n, ctx) => api(ctx, "results").lose(playerIds(ctx, n.players), String(n.reason)) },
  { type: "declareDraw", category: "control", description: "Ends the game as a draw.", schema: S("declareDraw", { reason: { type: "string" } }, ["reason"]), execute: (n, ctx) => api(ctx, "results").draw(String(n.reason)) },
  { type: "endGame", category: "control", description: "Ends the game without a winner (aborted).", schema: S("endGame", { reason: { type: "string" } }, ["reason"]), execute: (n, ctx) => api(ctx, "results").end(String(n.reason)) },
  // ── clock ──
  { type: "addTime", category: "clock", description: "Adds time to a player's clock.", schema: S("addTime", { player: E("player", "Player."), seconds: E("number", "Seconds.") }, ["seconds"]), execute: (n, ctx) => api(ctx, "clocks").adjust(playerId(ctx, n.player), num(ctx, n.seconds, "seconds") * 1000) },
  { type: "removeTime", category: "clock", description: "Removes time (penalty).", schema: S("removeTime", { player: E("player", "Player."), seconds: E("number", "Seconds.") }, ["seconds"]), execute: (n, ctx) => api(ctx, "clocks").adjust(playerId(ctx, n.player), -num(ctx, n.seconds, "seconds") * 1000) },
  { type: "setTime", category: "clock", description: "Sets a player's remaining time.", schema: S("setTime", { player: E("player", "Player."), seconds: E("number", "Seconds.") }, ["seconds"]), execute: (n, ctx) => api(ctx, "clocks").set(playerId(ctx, n.player), num(ctx, n.seconds, "seconds") * 1000) },
  { type: "startClock", category: "clock", description: "Starts a player's clock.", schema: S("startClock", { player: E("player", "Player.") }), execute: (n, ctx) => api(ctx, "clocks").start(playerId(ctx, n.player)) },
  { type: "stopClock", category: "clock", description: "Stops a player's clock.", schema: S("stopClock", { player: E("player", "Player.") }), execute: (n, ctx) => api(ctx, "clocks").stop(playerId(ctx, n.player)) },
  { type: "pauseClock", category: "clock", description: "Pauses all clocks.", schema: S("pauseClock", {}), execute: (_n, ctx) => api(ctx, "clocks").pause() },
  { type: "resumeClock", category: "clock", description: "Resumes paused clocks.", schema: S("resumeClock", {}), execute: (_n, ctx) => api(ctx, "clocks").resume() },
  {
    type: "setClockSettings", category: "clock", description: "Changes increment and/or delay (for one player or all).",
    schema: S("setClockSettings", { player: E("player|null", "Player (null = all)."), incrementSeconds: E("number", "Increment."), delaySeconds: E("number", "Delay.") }),
    execute(n, ctx) {
      api(ctx, "clocks").configure(n.player === undefined || n.player === null ? null : playerId(ctx, n.player), {
        incrementMs: n.incrementSeconds === undefined ? undefined : num(ctx, n.incrementSeconds, "incrementSeconds") * 1000,
        delayMs: n.delaySeconds === undefined ? undefined : num(ctx, n.delaySeconds, "delaySeconds") * 1000,
      });
    },
  },
  // ── engine ──
  ...(
    [
      ["requestEvaluation", "evaluate", "Requests an engine evaluation of the position; the result is stored in a variable when it arrives (engine.analysis_completed)."],
      ["requestRankedMoves", "rank", "Requests ranked moves; stored when they arrive."],
      ["requestBotMove", "move", "Asks the engine to play a move for a player."],
    ] as const
  ).map(
    ([type, kind, description]): ActionPrimitive => ({
      type, category: "engine", description,
      schema: S(type, { player: E("player|null", "Player (default $player)."), count: E("integer", "Number of ranked moves."), storeIn: { type: "object", additionalProperties: false, required: ["scope", "key"], properties: { scope: { enum: VAR_SCOPES }, key: { type: "string" }, target: { "x-expression": "any" } } } }),
      execute(n, ctx) {
        const store = n.storeIn as { scope: string; key: string; target?: unknown } | undefined;
        api(ctx, "engine").request({
          player: n.player === null ? null : playerId(ctx, n.player),
          kind,
          count: n.count === undefined ? undefined : num(ctx, n.count, "count"),
          storeIn: store ? { scope: store.scope, key: store.key, target: store.target === undefined ? null : refId(ctx.eval(store.target)) } : undefined,
          play: kind === "move",
        });
      },
    }),
  ),
  {
    type: "setEngineSettings", category: "engine", description: "Changes engine-scope variables of a player (target Elo, depth, node/time limits). The bot profile reads them.",
    schema: S("setEngineSettings", { player: E("player", "Player."), settings: { type: "object", additionalProperties: { "x-expression": "any" }, description: "Variable key → value, e.g. { \"targetElo\": 1500, \"depth\": 8 }." } }, ["settings"]),
    execute(n, ctx) {
      const p = playerId(ctx, n.player);
      for (const [k, v] of Object.entries(n.settings as Record<string, unknown>)) {
        modifyVariable(ctx.host.world.variables, ctx.host.writer, "engine", k, p, "set", ctx.eval(v));
      }
    },
  },
  // ── interaction ──
  {
    type: "showVisual", category: "interaction",
    description: "Shows a visual (particles, highlight, projectile, image, floating text, pop-up, coin flip, ripple) for something that happened. It never changes the game, does not run while moves are simulated or searched by engines, and players who may not see the targets (hidden information) do not get it.",
    schema: S("showVisual", {
      visual: { type: "string", "x-ref": { kind: "visual" }, description: "A visual definition to use (the fields below override it)." },
      ...VISUAL_OVERRIDES,
      at: E("any", "Targets: a piece, a cell, or a list of them (pieces are shown where they stand)."),
      from: E("any", "Start of a projectile (a piece or a cell)."),
      to: E("any", "End of a projectile (a piece or a cell)."),
      text: E("string", "Text (may be computed, e.g. with format)."),
      title: E("string", "Title (pop-ups, coin flips)."),
      result: E("any", "The face a coin flip lands on (matched against the faces' values)."),
      players: E("any", "Who sees it: a player or a list of players (default everyone allowed to see the targets)."),
      durationMs: { ...E("integer", "How long it shows, in milliseconds (may be computed). Pop-ups and coin flips stay at least long enough to read."), minimum: 50, maximum: 60000, examples: [1500] },
      untilDismissed: E("boolean", "Pop-ups and coin flips stay until the player closes them (may be computed)."),
    }),
    example: { type: "showVisual", style: "burst", at: "$cell", colors: ["#ff9800", "#ffd54f", "#e53935"], count: 24 },
    execute(n, ctx) {
      if (ctx.host.writer.inSimulation) return;
      const def = typeof n.visual === "string" ? (ctx.host.world.snapshot.definitions[n.visual] as Record<string, unknown> | undefined) : undefined;
      if (typeof n.visual === "string" && !def) ctx.fail(`unknown visual "${n.visual}"`);
      const data: Record<string, unknown> = {};
      for (const k of Object.keys(VISUAL_OVERRIDES)) {
        const v = n[k] !== undefined ? (k === "durationMs" || k === "untilDismissed" ? ctx.eval(n[k]) : n[k]) : def?.[k];
        if (v !== undefined && v !== null) data[k] = v;
      }
      data.style ??= "highlight";
      const st = ctx.host.state;
      const targets = (v: unknown) => {
        const cells: string[] = [];
        const pieces: string[] = [];
        const walk = (x: unknown) => {
          if (Array.isArray(x)) return x.forEach(walk);
          if (isRef(x, "piece")) {
            const p = st.pieces[x.id];
            if (p) pieces.push(p.id);
            if (p?.cell) cells.push(p.cell);
          } else if (isRef(x, "cell")) cells.push(x.id);
          else if (typeof x === "string" && st.board.cells[x]) cells.push(x);
        };
        walk(v === undefined ? undefined : ctx.eval(v));
        return { cells, pieces };
      };
      const at = targets(n.at);
      data.cells = at.cells;
      data.pieces = at.pieces;
      if (n.from !== undefined) data.from = targets(n.from).cells[0] ?? null;
      if (n.to !== undefined) data.to = targets(n.to).cells[0] ?? null;
      for (const k of ["text", "title"]) {
        const v = n[k] !== undefined ? ctx.eval(n[k]) : def?.[k];
        if (v !== undefined && v !== null) data[k] = String(v);
      }
      if (n.result !== undefined) {
        const r = ctx.eval(n.result);
        data.result = isRef(r) ? r.id : (r as unknown);
      }
      if (n.players !== undefined) {
        const p = ctx.eval(n.players);
        data.players = (Array.isArray(p) ? p : [p]).map((x) => refId(x) ?? String(x));
      }
      api(ctx, "presentation").push({ kind: "visual", data });
    },
  },
  ...(
    [
      ["showMessage", "message", "Shows a message to players."],
      ["notify", "notification", "Shows a notification."],
      ["playSound", "sound", "Plays a sound (asset or sound-set key)."],
      ["playAnimation", "animation", "Plays an animation (optionally on a cell)."],
      ["highlightCell", "highlight", "Highlights a cell."],
      ["showEffectIndicator", "effectIndicator", "Shows an effect indicator on a target."],
    ] as const
  ).map(
    ([type, kind, description]): ActionPrimitive => ({
      type, category: "interaction", description,
      schema: S(type, {
        text: E("string", "Text."), sound: { type: "string" }, animation: { type: "string" }, cell: E("cell|null", "Cell."), target: E("any", "Target."), color: { type: "string" }, players: E("any", "Recipients (default all)."),
        ...(kind === "message" || kind === "notification"
          ? {
              title: E("string", "A title shown above the text."),
              importance: { enum: ["info", "important"], default: kind === "notification" ? "important" : "info", description: "Important messages are highlighted and shown longer." },
              durationMs: { ...E("integer", "How long it stays, in milliseconds (may be computed). Default: long enough to read, scaled by the player's settings."), examples: [8000] },
              untilDismissed: E("boolean", "It stays until the player closes it (may be computed). Play is never blocked."),
            }
          : { durationMs: { type: "integer" } }),
      }),
      execute(n, ctx) {
        const data: Record<string, unknown> = {};
        for (const k of ["text", "cell", "target", "players", "title"]) if (n[k] !== undefined) data[k] = ctx.eval(n[k]);
        for (const k of ["durationMs", "untilDismissed"]) if (n[k] !== undefined) data[k] = kind === "message" || kind === "notification" ? ctx.eval(n[k]) : n[k];
        for (const k of ["sound", "animation", "color", "importance"]) if (n[k] !== undefined) data[k] = n[k];
        if (!ctx.host.writer.inSimulation) api(ctx, "presentation").push({ kind, data });
      },
    }),
  ),
  {
    type: "requestChoice", category: "interaction", description: "Asks a player to choose; `then` runs after the answer with it bound as `storeAs`. Turn advancement waits for the answer.",
    schema: S("requestChoice", {
      player: E("player", "Who chooses (default $player)."),
      kind: { enum: ["option", "piece", "cell", "direction"], default: "option" },
      prompt: { type: "string" },
      options: E("list<any>", "Options (values; for piece/cell kinds: the selectable pieces/cells)."),
      labels: E("list<string>", "Labels for options."),
      storeAs: { type: "string", default: "choice" },
      then: A("Actions run after the choice."),
    }, ["options", "then"]),
    execute(n, ctx) {
      const options = ctx.eval(n.options);
      if (!Array.isArray(options) || options.length === 0) ctx.fail("options must be a non-empty list");
      const labels = n.labels === undefined ? null : (ctx.eval(n.labels) as string[]);
      api(ctx, "choices").request({
        player: playerId(ctx, n.player),
        kind: (n.kind as "option") ?? "option",
        prompt: String(n.prompt ?? "Choose"),
        options: (options as unknown[]).map((v, i) => ({ value: v, label: labels?.[i] ?? (isRef(v) ? v.id : JSON.stringify(v)) })),
        storeAs: String(n.storeAs ?? "choice"),
        then: (n.then as unknown[]) ?? [],
        bindings: JSON.parse(JSON.stringify(ctx.bindings)),
      });
    },
  },
  {
    type: "emitEvent", category: "interaction", description: "Emits a custom event declared by the gamemode.",
    schema: S("emitEvent", { event: { type: "string" }, payload: { type: "object", additionalProperties: { "x-expression": "any" } } }, ["event"]),
    execute(n, ctx) {
      const payload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries((n.payload ?? {}) as Record<string, unknown>)) payload[k] = ctx.eval(v);
      ctx.host.emit(String(n.event), "after", payload);
    },
  },
  // ── logic ──
  { type: "sequence", category: "logic", description: "Runs actions in order.", schema: S("sequence", { actions: A("Actions.") }, ["actions"]), execute: (n, ctx) => ctx.run(n.actions) },
  {
    type: "if", category: "logic", description: "Runs `then` if the condition holds, otherwise `else`.",
    schema: S("if", { condition: C("Condition."), then: A("Actions."), else: A("Actions.") }, ["condition", "then"]),
    execute: (n, ctx) => ctx.run(ctx.test(n.condition) ? n.then : n.else),
  },
  {
    type: "randomBranch", category: "logic", description: "Runs one branch chosen at random by weight (weights may be expressions).",
    schema: S("randomBranch", { branches: { type: "array", minItems: 1, items: { type: "object", additionalProperties: false, required: ["actions"], properties: { weight: { "x-expression": "number", default: 1 }, actions: A("Actions.") } } } }, ["branches"]),
    execute(n, ctx) {
      const branches = (n.branches as { weight?: unknown; actions: unknown[] }[]).map((b) => ({ value: b.actions, weight: b.weight === undefined ? 1 : num(ctx, b.weight, "weight") }));
      ctx.run(ctx.host.writer.withRng((rng) => rng.weightedPick(branches)));
    },
  },
  {
    type: "forEach", category: "logic", description: "Runs actions for every element of a collection (bounded by the loop limit).",
    schema: S("forEach", { list: E("list<any>", "Collection."), as: { type: "string", default: "item" }, actions: A("Actions.") }, ["list", "actions"]),
    execute(n, ctx) {
      const xs = ctx.eval(n.list);
      if (!Array.isArray(xs)) ctx.fail("list must be a list");
      const max = ctx.host.world.limits.loopIterations;
      if ((xs as unknown[]).length > max) ctx.fail(`collection has ${(xs as unknown[]).length} items; the loop limit is ${max}`);
      (xs as unknown[]).forEach((x, index) => ctx.run(n.actions, { [String(n.as ?? "item")]: x, index }));
    },
  },
  {
    type: "repeat", category: "logic", description: "Repeats actions N times (bounded by the loop limit).",
    schema: S("repeat", { times: E("integer", "Count."), actions: A("Actions.") }, ["times", "actions"]),
    execute(n, ctx) {
      const t = num(ctx, n.times, "times");
      if (t > ctx.host.world.limits.loopIterations) ctx.fail(`repeat ${t} exceeds the loop limit`);
      for (let i = 0; i < t; i++) ctx.run(n.actions, { index: i });
    },
  },
  {
    type: "let", category: "logic", description: "Stores temporary values (evaluated once, in order) for the following actions of the same list.",
    schema: S("let", { bindings: { type: "object", additionalProperties: { "x-expression": "any" } } }, ["bindings"]),
    execute(n, ctx) {
      for (const [k, v] of Object.entries(n.bindings as Record<string, unknown>)) ctx.setBinding(k, ctx.eval(v));
    },
  },
  {
    type: "call", category: "logic", description: "Runs a reusable action definition with arguments.",
    schema: S("call", { action: { type: "string", "x-ref": { kind: "action", composition: true } }, args: { type: "object", additionalProperties: { "x-expression": "any" } } }, ["action"]),
    execute(n, ctx) {
      const def = ctx.host.world.snapshot.definitions[String(n.action)];
      if (!def) ctx.fail(`unknown action definition "${String(n.action)}"`);
      const args: Record<string, unknown> = {};
      for (const p of (def!.parameters ?? []) as { name: string; default?: unknown }[]) args[p.name] = p.default ?? null;
      for (const [k, v] of Object.entries((n.args ?? {}) as Record<string, unknown>)) args[k] = ctx.eval(v);
      ctx.run(def!.actions, { ...args, params: { ...(ctx.bindings.params as object), ...args } });
    },
  },
  { type: "fail", category: "logic", description: "Fails deliberately (aborts the chain unless onFailure is skip).", schema: S("fail", { message: { type: "string" } }), execute: (n, ctx) => ctx.fail(String(n.message ?? "failed")) },
];

export function registerActionPrimitives(r: ActionRegistry): void {
  for (const p of ACTION_PRIMITIVES) r.register(p);
}
