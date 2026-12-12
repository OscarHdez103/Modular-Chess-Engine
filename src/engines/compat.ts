/**
 * Engine compatibility (spec §26 R26.14–R26.24, R26.45–R26.46): decided from the engine
 * definition's declared compatibility, checked against the game's actual rules. An engine that is
 * not authoritative for these rules is never offered for them.
 */
import type { JsonObject } from "../core/json.js";
import type { GameSession } from "../session/session.js";
import { translateFairy, turnOrderFit } from "./fairy.js";

export interface Compatibility {
  ok: boolean;
  /** full: authoritative for every rule; partial: plays an approximation (moves validated, evaluations approximate). */
  level: "full" | "partial" | "none";
  reasons: string[];
  /** What a partial engine does not take into account. */
  approximations: string[];
}

export function engineCompatibility(engine: JsonObject, session: GameSession): Compatibility {
  const c = (engine.compatibility ?? {}) as { anyGamemode?: boolean; gamemodes?: string[]; boards?: string[]; pieceTypes?: string[]; requiresFen?: boolean; rulesets?: string[]; translator?: "fairy" };
  const reasons: string[] = [];
  const world = session.world;
  const gm = world.gamemode!;
  if (c.anyGamemode) return { ok: true, level: "full", reasons, approximations: [] };
  // Engines with their own fixed piece values (Stockfish, Fairy-Stockfish) would ignore them.
  if (((gm.pieceValues ?? []) as unknown[]).length) return { ok: false, level: "none", reasons: ["the gamemode changes piece values (only engines using the game's own rules can follow them)"], approximations: [] };
  if (c.translator === "fairy") {
    const r = translateFairy(session);
    return r.ok ? { ok: true, level: r.level, reasons, approximations: r.approximations } : { ok: false, level: "none", reasons: r.reasons, approximations: [] };
  }
  // Rules outside the rulesets: an engine that implements fixed rules cannot know about them.
  if (((gm.triggers ?? []) as unknown[]).length) reasons.push("the gamemode adds its own triggers");
  if (((gm.abilityGrants ?? []) as unknown[]).length) reasons.push("the gamemode has abilities");
  if (((world.startingBoard.initialEffects ?? []) as unknown[]).length) reasons.push("the starting position has effects");
  const approximations: string[] = [];
  if (String(gm.control) !== "standard:control/alternating_turns") {
    // Only who moves next differs (e.g. Marseillais): every position is still a position of these rules.
    const t = session.state.playerOrder.length === 2 ? turnOrderFit(world.snapshot.definitions[String(gm.control)] as JsonObject) : "other";
    if (t === "other") reasons.push("the turn order is not simple alternation");
    else if (t) approximations.push(t);
  }
  if (c.gamemodes && !c.gamemodes.includes(String(gm.id))) reasons.push(`not made for gamemode "${String(gm.name ?? gm.id)}"`);
  if (c.rulesets) {
    const used = [...((gm.rulesets ?? []) as string[])].sort();
    const allowed = [...c.rulesets].sort();
    if (used.length !== allowed.length || used.some((r, i) => r !== allowed[i])) reasons.push("the gamemode's rules differ from the rules this engine implements");
  }
  if (c.boards && !c.boards.includes(String(world.startingBoard.board))) reasons.push("unsupported board");
  if (c.pieceTypes) {
    const bad = Object.values(session.state.pieces).map((p) => p.type).filter((t) => !c.pieceTypes!.includes(t));
    if (bad.length) reasons.push(`unsupported piece types: ${[...new Set(bad)].join(", ")}`);
  }
  if (c.requiresFen && session.currentFen() === null) reasons.push("the position cannot be written as FEN");
  if (!c.gamemodes && !c.rulesets && !c.boards && !c.pieceTypes && !c.requiresFen) reasons.push("the engine declares no compatible rules");
  if (approximations.length && (gm.engineCompatibility as { allowPartial?: boolean } | undefined)?.allowPartial === false) reasons.push(...approximations.map((a) => `${a} (partial compatibility is disabled for this gamemode)`));
  return { ok: reasons.length === 0, level: reasons.length ? "none" : approximations.length ? "partial" : "full", reasons, approximations: reasons.length ? [] : approximations };
}
