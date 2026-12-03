import * as path from "node:path";
import { ReadOnlyFileSystem } from "../src/content/fs.js";
import type { ContentSource } from "../src/content/loader.js";
import { MemoryFileSystem } from "../src/platform/memory-fs.js";
import { NodeFileSystem } from "../src/platform/node-fs.js";
import { Runtime, type GameInstance } from "../src/runtime/bootstrap.js";

export const ROOT = path.resolve(__dirname, "..");

export function builtinSource(): ContentSource {
  return { fs: new ReadOnlyFileSystem(new NodeFileSystem(path.join(ROOT, "content/builtin"))), builtin: true };
}

/** A custom content root in memory: { "packid/manifest.json": {...}, "packid/pieces/x.json": {...} } */
export function memorySource(files: Record<string, unknown>): ContentSource & { fs: MemoryFileSystem } {
  return { fs: new MemoryFileSystem("custom", files as Record<string, object>), builtin: false };
}

export function manifest(id: string, deps: Record<string, string> = { standard: "^1.0.0" }, extra: Record<string, unknown> = {}) {
  return { schemaVersion: 1, id, name: id, version: "1.0.0", engineVersion: "*", dependencies: deps, ...extra };
}

export async function runtimeWith(customFiles: Record<string, unknown> = {}, opts: { safeMode?: boolean; disabledPacks?: string[] } = {}) {
  const custom = memorySource(customFiles);
  const runtime = new Runtime({ sources: [builtinSource(), custom], ...opts });
  const registry = await runtime.content.reload();
  return { runtime, registry, custom };
}

export type Placement = [type: string, owner: string, cell: string | [number, number], vars?: Record<string, unknown>];

/**
 * Builds a game from an ad-hoc position defined in a temporary custom pack.
 * Piece types without a namespace default to standard pieces ("rook" → standard:piece/rook).
 */
export async function positionGame(
  placements: Placement[],
  opts: { board?: string; players?: string[]; extraFiles?: Record<string, unknown>; seed?: string; variableDefinitions?: string[] } = {},
): Promise<GameInstance & { runtime: Runtime }> {
  const extraPacks = Object.keys(opts.extraFiles ?? {})
    .filter((k) => k.endsWith("/manifest.json"))
    .map((k) => k.split("/")[0]!);
  const deps: Record<string, string> = { standard: "^1.0.0", examples: "^1.0.0" };
  for (const p of extraPacks) deps[p] = "*";
  const files: Record<string, unknown> = {
    "t/manifest.json": manifest("t", deps),
    "t/starting_boards/pos.json": {
      schemaVersion: 1,
      id: "t:starting_board/pos",
      name: "Test position",
      board: opts.board ?? "standard:board/classic",
      players: opts.players ?? ["standard:player/white", "standard:player/black"],
      ...(opts.variableDefinitions ? { variableDefinitions: opts.variableDefinitions } : {}),
      pieces: placements.map(([type, owner, cell, vars]) => ({ type: type.includes(":") ? type : `standard:piece/${type}`, owner, cell, ...(vars ? { vars } : {}) })),
    },
    ...(opts.extraFiles ?? {}),
  };
  const { runtime, registry } = await runtimeWith(files);
  const entry = registry.entry("t:starting_board/pos");
  if (!entry || entry.status !== "valid") {
    throw new Error(`Test position invalid:\n${registry.diagnostics.filter((d) => d.severity === "error").map((d) => d.message).join("\n")}`);
  }
  const game = runtime.createGame("t:starting_board/pos", { seed: opts.seed ?? "test" });
  return Object.assign(game, { runtime });
}

/** Destination cells of a piece standing on `cell`, sorted. */
export function destinations(game: GameInstance, cell: string, mode: "moves" | "threats" = "moves"): string[] {
  const pid = game.state.occupancy[cell];
  if (!pid) throw new Error(`No piece on ${cell}`);
  return game.movement.generate(game.state, pid, mode).map((m) => m.to).sort();
}

export function sorted(xs: string[]): string[] {
  return [...xs].sort();
}
