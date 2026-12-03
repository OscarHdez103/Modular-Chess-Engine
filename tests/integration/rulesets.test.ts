/** Spec §20: royal pieces and safety modes, action filters, legal-action levels, ability targeting. */
import { describe, expect, it } from "vitest";
import { play, sans } from "./chess-helpers.js";
import { STD_RULESETS, gamemode, meta, session } from "./pack-helpers.js";

/** White: kings e1 and a1 (both royal), rook h1; Black: king h8, rook e8 giving check to e1. */
async function twoKings(rules: unknown[]) {
  return session({
    "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [
      { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "white", cell: "a3" }, { type: "standard:piece/rook", owner: "white", cell: "h2" },
      { type: "standard:piece/king", owner: "black", cell: "h8" }, { type: "standard:piece/rook", owner: "black", cell: "e8" }, { type: "standard:piece/pawn", owner: "black", cell: "a7" },
    ] },
    "m/rulesets/r.json": { ...meta("m:ruleset/r"), rules },
    "m/gamemodes/g.json": gamemode({ startingBoards: ["m:starting_board/b"], rulesets: [...STD_RULESETS, "m:ruleset/r"] }),
  });
}
const rookMoves = (s: Awaited<ReturnType<typeof twoKings>>) => sans(s).filter((m) => m.startsWith("R"));

describe("royal safety modes", () => {
  it("all: every royal must be safe (the checked king must be dealt with)", async () => {
    const s = await twoKings([{ key: "royal_safety", type: "royalSafety", mode: "all" }]);
    expect(rookMoves(s)).toEqual(["Re2"]);
  });
  it("atLeastOne: a move is legal while one royal remains safe", async () => {
    const s = await twoKings([{ key: "royal_safety", type: "royalSafety", mode: "atLeastOne" }]);
    expect(rookMoves(s).length).toBeGreaterThan(5);
  });
  it("one: only the primary royal (first created) must be safe", async () => {
    const s = await twoKings([{ key: "royal_safety", type: "royalSafety", mode: "one" }]);
    expect(rookMoves(s)).toEqual(["Re2"]); // e1 is the primary royal
  });
  it("ignore: no restriction", async () => {
    const s = await twoKings([{ key: "royal_safety", type: "royalSafety", mode: "ignore" }]);
    expect(rookMoves(s).length).toBeGreaterThan(5);
  });
  it("custom condition: legal if the condition holds after the move", async () => {
    // Safe as long as the a3 king is not attacked (e1 may be left in check).
    const s = await twoKings([{ key: "royal_safety", type: "royalSafety", mode: "custom", condition: { type: "not", condition: { type: "cellThreatened", cell: "a3", perspective: "white" } } }]);
    expect(rookMoves(s).length).toBeGreaterThan(5);
  });
  it("royalPieces: which pieces are royal is configurable", async () => {
    const s = await twoKings([{ key: "royal_pieces", type: "royalPieces", pieces: { types: ["standard:piece/rook"] } }]);
    // Now the kings are ordinary; the white rook on h2 is royal and safe, so any move is fine.
    expect(sans(s).filter((m) => m.startsWith("K")).length).toBeGreaterThan(5);
  });
});

describe("action filters", () => {
  const gm = (rule: Record<string, unknown>) => session({ "m/rulesets/r.json": { ...meta("m:ruleset/r"), rules: [{ key: "f", type: "actionFilter", ...rule }] }, "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/r"] }) });
  it("forbid: no knight moves", async () => {
    const s = await gm({ mode: "forbid", match: { type: "pieceType", piece: "$piece", types: ["standard:piece/knight"] } });
    expect(sans(s)).toHaveLength(16);
  });
  it("restrictTo: only pawn moves", async () => {
    const s = await gm({ mode: "restrictTo", match: { type: "pieceHasTag", piece: "$piece", tags: ["pawn"] } });
    expect(sans(s)).toHaveLength(16);
  });
});

describe("legal-action levels (spec §20)", () => {
  it("geometric ⊇ pseudo-legal ⊇ legal; threats differ from captures; premoves are geometric", async () => {
    const s = await session({});
    play(s, "e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6");
    const legal = s.rules.legal("white").length;
    const pseudo = s.rules.pseudoLegal("white").length;
    expect(pseudo).toBeGreaterThanOrEqual(legal);
    const pre = s.rules.premoves("black");
    expect(pre.length).toBeGreaterThan(0);
    // Pawn diagonals are threats even when empty; pawn pushes (a2-a4) are moves but not threats.
    const threats = s.rules.threatMap("white");
    expect(threats.has("d3")).toBe(true);
    expect(threats.has("f7")).toBe(true);
    expect(threats.has("a4")).toBe(false);
    expect(sans(s)).toContain("a4");
  });
});

describe("ability targeting (spec §19)", () => {
  it("multi-stage targets: pick an own piece, then an empty adjacent cell to teleport it to", async () => {
    const s = await session({
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", actionsPerTurn: 1, phases: [{ id: "play", permits: ["move", "ability"] }] },
      "m/abilities/blink.json": { ...meta("m:ability/blink"), maxUses: 1, targets: [
        { name: "who", kind: "piece", from: { op: "filter", list: "$state.pieces", as: "p", where: { op: "and", args: [{ op: "eq", args: ["$p.owner", "$player"] }, { op: "eq", args: ["$p.type", "standard:piece/knight"] }] } } },
        { name: "where", kind: "cell", from: { op: "cellsWithin", cell: "$who.cell", distance: 2 }, filter: { type: "cellEmpty", cell: "$candidate" } },
      ], actions: [{ type: "teleportPiece", piece: "$who", to: "$where" }] },
      "m/gamemodes/g.json": gamemode({ control: "m:control/c", abilities: ["m:ability/blink"], abilityGrants: [{ ability: "m:ability/blink" }] }),
    });
    const blinks = s.legalActions().filter((a) => a.kind === "ability");
    expect(blinks.length).toBe(8); // b1 → a3–d3 and g1 → e3–h3 (empty cells within 2)
    const toC3 = blinks.find((a) => JSON.stringify(a.targets).includes("c3"))!;
    expect(s.submit(toC3.key).ok).toBe(true);
    expect(s.state.pieces[s.state.occupancy.c3!]!.type).toBe("standard:piece/knight");
  });
});
