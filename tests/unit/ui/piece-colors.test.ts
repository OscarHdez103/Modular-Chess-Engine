/** Piece colours come from the owner's own player definition, including the drawing style. */
import { expect, it } from "vitest";
import { pieceColors } from "../../../src/ui/pieces.js";

const defs: Record<string, unknown> = {
  "a:player/white": { playerId: "white", pieceColors: { fill: "#202020", style: "light" } },
  "b:player/white": { playerId: "white", pieceColors: { fill: "#202020", style: "dark" } },
};
const world = (playerDefs?: unknown[]) => ({ snapshot: { definitions: defs }, playerDefs }) as never;
const look = { type: "x:piece/p", color: "#fff", outline: "#000", label: "", owner: "white" };

it("uses the named player definition, else the game's seat, else any definition with the id", () => {
  expect(pieceColors(world(), { ...look, player: "b:player/white" }, {}).style).toBe("dark");
  expect(pieceColors(world(), { ...look, player: "a:player/white" }, {}).style).toBe("light");
  expect(pieceColors(world([defs["b:player/white"]]), look, {}).style).toBe("dark");
  expect(pieceColors(world(), look, {}).style).toBe("light");
  // A dark fill without a style falls back to the brightness rule.
  expect(pieceColors(world(), { ...look, owner: "nobody" }, { tint: "#202020" }).style).toBe("dark");
});
