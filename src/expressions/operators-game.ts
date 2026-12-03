/**
 * Game-query operators (spec §14 board/game conditions are built on these): threats, check,
 * legal actions, repetition, clocks, geometry helpers (adjacency, line of sight, cells within a
 * distance). All are pure: they read state through the host / GameServices.
 */
import { ExpressionError } from "../core/errors.js";
import type { EvalApi, GameServices, OperatorSpec } from "./registry.js";
import { T } from "./types.js";
import { isCoordinate, isRef, makeRef, refId, type Ref } from "./values.js";

function services(api: EvalApi): GameServices {
  const s = api.host.services;
  if (!s) throw new ExpressionError("This value needs a running game session (threats, legal actions, repetition or clocks are unavailable here)");
  return s;
}
function cellId(api: EvalApi, v: unknown, what: string): string {
  if (isRef(v, "cell")) return v.id;
  if (typeof v === "string") return v;
  if (isCoordinate(v)) {
    const c = api.host.cellAt(v);
    if (c) return c.id;
  }
  return api.fail(`${what} must be a cell`);
}
function coord(api: EvalApi, v: unknown, what: string): [number, number] {
  if (isCoordinate(v)) return v;
  const id = cellId(api, v, what);
  const c = api.host.getField(makeRef("cell", id), "coordinate");
  if (!isCoordinate(c)) api.fail(`${what} has no coordinate`);
  return c as [number, number];
}
function players(api: EvalApi, v: unknown): string[] | null {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map((x) => String(refId(x)));
  return [String(refId(v))];
}
/** Cells strictly between two cells on a rank, file or diagonal; null if not aligned. */
function between(api: EvalApi, a: [number, number], b: [number, number]): Ref[] | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (!(dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy))) return null;
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const out: Ref[] = [];
  for (let i = 1; i < n; i++) {
    const c = api.host.cellAt([a[0] + sx * i, a[1] + sy * i]);
    out.push(c ?? makeRef("cell", `missing:${a[0] + sx * i},${a[1] + sy * i}`));
  }
  return out;
}

const playerParam = { kind: "expr", type: T.union(T.nullable(T.player), T.list(T.player)), description: "Attacking player(s). Default: every player hostile to `perspective`." } as const;
const perspectiveParam = { kind: "expr", type: T.nullable(T.player), description: "Player whose enemies attack (default: the player to act)." } as const;

export const GAME_OPERATORS: OperatorSpec[] = [
  {
    op: "pliesSince", category: "state", purity: "pure",
    description: "Committed actions since the last one carrying any of the tags (all actions if none ever did).",
    params: { tags: { kind: "expr", type: T.list(T.string), required: true, description: "Action tags, e.g. [\"capture\", \"pawn_move\"]." } },
    result: () => T.integer,
    evaluate: (api) => {
      const tags = api.arg("tags");
      if (!Array.isArray(tags)) return api.fail("tags must be a list");
      const history = api.host.getField(makeRef("state", "state"), "history") as { data: { tags?: string[] } }[];
      let n = 0;
      for (let i = history.length - 1; i >= 0; i--) {
        if ((history[i]!.data.tags ?? []).some((t) => tags.includes(t))) break;
        n++;
      }
      return n;
    },
  },
  {
    op: "threatened", category: "board", purity: "pure",
    description: "True if the cell is attacked (threat rules, pseudo-legal) by the given players or by the enemies of `perspective`.",
    params: { cell: { kind: "expr", type: T.cell, required: true, description: "Cell." }, by: playerParam, perspective: perspectiveParam },
    result: () => T.boolean,
    evaluate: (api) => services(api).isThreatened(cellId(api, api.arg("cell"), "cell"), players(api, api.arg("by")), refId(api.arg("perspective"))),
  },
  {
    op: "attackers", category: "board", purity: "pure",
    description: "Pieces attacking the cell.",
    params: { cell: { kind: "expr", type: T.cell, required: true, description: "Cell." }, by: playerParam, perspective: perspectiveParam },
    result: () => T.list(T.piece),
    evaluate: (api) => services(api).attackers(cellId(api, api.arg("cell"), "cell"), players(api, api.arg("by")), refId(api.arg("perspective"))).map((id) => makeRef("piece", id)),
  },
  {
    op: "inCheck", category: "state", purity: "pure",
    description: "True if a royal piece of the player is attacked (the game's check definition).",
    params: { player: { kind: "expr", type: T.player, required: true, description: "Player." } },
    result: () => T.boolean,
    evaluate: (api) => services(api).inCheck(String(refId(api.arg("player")))),
  },
  {
    op: "legalActions", category: "state", purity: "pure",
    description: "Summaries of the legal actions of a player (default: player to act): { kind, piece, from, to, tags, captures, key }.",
    params: { player: { kind: "expr", type: T.nullable(T.player), description: "Player." } },
    result: () => T.list(T.object),
    evaluate: (api) => services(api).legalActions(refId(api.arg("player"))),
  },
  {
    op: "positionCount", category: "state", purity: "pure",
    description: "How many times the current position has occurred (including now).",
    params: {},
    result: () => T.integer,
    evaluate: (api) => services(api).positionCount(),
  },
  {
    op: "clockRemaining", category: "state", purity: "pure",
    description: "Remaining clock time of a player in milliseconds (null without a clock).",
    params: { player: { kind: "expr", type: T.player, required: true, description: "Player." } },
    result: () => T.nullable(T.number),
    evaluate: (api) => services(api).clockRemaining(String(refId(api.arg("player")))),
  },
  {
    op: "cellsBetween", category: "board", purity: "pure",
    description: "Cells strictly between two aligned cells (rank, file or diagonal); null if not aligned.",
    params: { from: { kind: "expr", type: T.cell, required: true, description: "First cell." }, to: { kind: "expr", type: T.cell, required: true, description: "Second cell." } },
    result: () => T.nullable(T.list(T.cell)),
    evaluate: (api) => between(api, coord(api, api.arg("from"), "from"), coord(api, api.arg("to"), "to")),
  },
  {
    op: "lineOfSight", category: "board", purity: "pure",
    description: "True if two cells are aligned and every cell between them exists and is empty.",
    params: { from: { kind: "expr", type: T.cell, required: true, description: "First cell." }, to: { kind: "expr", type: T.cell, required: true, description: "Second cell." } },
    result: () => T.boolean,
    evaluate: (api) => {
      const cells = between(api, coord(api, api.arg("from"), "from"), coord(api, api.arg("to"), "to"));
      return cells !== null && cells.every((c) => !c.id.startsWith("missing:") && api.host.getField(c, "empty") === true);
    },
  },
  {
    op: "pathClear", category: "board", purity: "pure",
    description: "True if every cell of the list exists and is empty (e.g. a movement's $path).",
    params: { cells: { kind: "expr", type: T.list(T.cell), required: true, description: "Cells." } },
    result: () => T.boolean,
    evaluate: (api) => {
      const cells = api.arg("cells");
      if (!Array.isArray(cells)) return api.fail("cells must be a list");
      return cells.every((c) => api.host.getField(makeRef("cell", cellId(api, c, "cell")), "empty") === true);
    },
  },
  {
    op: "adjacent", category: "board", purity: "pure",
    description: "True if two cells touch (orthogonally, or also diagonally when `diagonal` is true).",
    params: {
      a: { kind: "expr", type: T.cell, required: true, description: "First cell." },
      b: { kind: "expr", type: T.cell, required: true, description: "Second cell." },
      diagonal: { kind: "literal", schema: { type: "boolean" }, description: "Count diagonal contact.", default: true },
    },
    result: () => T.boolean,
    evaluate: (api) => {
      const [ax, ay] = coord(api, api.arg("a"), "a");
      const [bx, by] = coord(api, api.arg("b"), "b");
      const dx = Math.abs(ax - bx);
      const dy = Math.abs(ay - by);
      if (dx === 0 && dy === 0) return false;
      return api.literal("diagonal") === false ? dx + dy === 1 : Math.max(dx, dy) === 1;
    },
  },
  {
    op: "cellsWithin", category: "board", purity: "pure",
    description: "Existing cells within a distance of a cell (excluding the cell itself unless includeSelf).",
    params: {
      cell: { kind: "expr", type: T.cell, required: true, description: "Centre." },
      distance: { kind: "expr", type: T.integer, required: true, description: "Radius." },
      metric: { kind: "literal", schema: { type: "string", enum: ["chebyshev", "manhattan"] }, description: "Metric.", default: "chebyshev" },
      includeSelf: { kind: "literal", schema: { type: "boolean" }, description: "Include the centre.", default: false },
    },
    result: () => T.list(T.cell),
    evaluate: (api) => {
      const [cx, cy] = coord(api, api.arg("cell"), "cell");
      const r = api.arg("distance");
      if (!Number.isInteger(r) || (r as number) < 0) return api.fail("distance must be a non-negative integer");
      const n = r as number;
      api.checkCollectionSize((2 * n + 1) ** 2);
      const out: Ref[] = [];
      for (let y = cy - n; y <= cy + n; y++) {
        for (let x = cx - n; x <= cx + n; x++) {
          if (x === cx && y === cy && api.literal("includeSelf") !== true) continue;
          if (api.literal("metric") === "manhattan" && Math.abs(x - cx) + Math.abs(y - cy) > n) continue;
          const c = api.host.cellAt([x, y]);
          if (c) out.push(c);
        }
      }
      return out;
    },
  },
  {
    op: "neighbors", category: "board", purity: "pure",
    description: "Existing cells adjacent to a cell (orthogonal, plus diagonal when `diagonal` is true), following wrapping and links.",
    params: {
      cell: { kind: "expr", type: T.cell, required: true, description: "Cell." },
      diagonal: { kind: "literal", schema: { type: "boolean" }, description: "Include diagonals.", default: true },
    },
    result: () => T.list(T.cell),
    evaluate: (api) => {
      const c = makeRef("cell", cellId(api, api.arg("cell"), "cell"));
      const vs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      if (api.literal("diagonal") !== false) vs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
      const out: Ref[] = [];
      for (const v of vs) {
        const n = api.host.offsetCell(c, v);
        if (n && !out.some((o) => o.id === n.id)) out.push(n);
      }
      return out;
    },
  },
];
