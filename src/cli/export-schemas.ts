/**
 * Writes the official JSON Schemas (spec §5) to schemas/: one per definition kind, the pack
 * manifest, every primitive category and the expression operator catalogue.
 *   npm run schemas
 */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { DEFINITION_KINDS } from "../core/ids.js";
import { DEFINITION_SCHEMAS, manifestSchema } from "../content/schema/definitions.js";
import { createRegistries } from "../runtime/bootstrap.js";
import { typeToString } from "../expressions/types.js";
import { PROJECT_ROOT } from "./paths.js";

const out = path.join(PROJECT_ROOT, "schemas");
await fs.mkdir(out, { recursive: true });
const write = (name: string, data: unknown) => fs.writeFile(path.join(out, name), JSON.stringify(data, null, 2) + "\n");
const strip = (s: unknown) => JSON.parse(JSON.stringify(s));

for (const kind of DEFINITION_KINDS) await write(`${kind}.schema.json`, { $schema: "http://json-schema.org/draft-07/schema#", ...strip(DEFINITION_SCHEMAS[kind]) });
await write("manifest.schema.json", { $schema: "http://json-schema.org/draft-07/schema#", ...strip(manifestSchema) });

// Envelope of saved games / replays (the state itself follows src/state/types.ts; see
// docs/guides/saves-and-sharing.md). Loading also replays and verifies the records.
await write("game-file.schema.json", {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://modular-chess.local/schemas/game-file.schema.json",
  title: "Modular Chess saved game / replay (modular-chess/game v1)",
  type: "object",
  required: ["format", "version", "meta", "content", "initial", "state", "setup"],
  properties: {
    format: { const: "modular-chess/game" },
    version: { const: 1 },
    meta: {
      type: "object",
      required: ["id", "name", "kind", "createdAt", "updatedAt", "gamemode", "players", "plies"],
      properties: {
        id: { type: "string", maxLength: 64 }, name: { type: "string", maxLength: 200 },
        kind: { enum: ["manual", "autosave", "finished", "imported"] },
        createdAt: { type: "number" }, updatedAt: { type: "number" },
        gamemode: { type: "string" }, gamemodeName: { type: "string" }, startingBoard: { type: "string" },
        players: { type: "array", items: { type: "object", required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" }, color: { type: "string" }, controller: { type: "string" } } } },
        result: { type: ["string", "null"] }, plies: { type: "integer", minimum: 0 }, preview: { type: "string" }, profile: { type: "string" }, tags: { type: "array", items: { type: "string" } },
      },
    },
    content: { type: "object", required: ["snapshot", "gamemode", "startingBoard"], properties: { snapshot: { type: "object", required: ["definitions"] }, gamemode: { type: "string" }, startingBoard: { type: "string" } } },
    initial: { type: "object", description: "Game state right after the start (GameState)." },
    state: { type: "object", description: "Game state when saved (GameState; clocks frozen)." },
    setup: { type: "object", required: ["controllers", "seed", "params", "clock"], properties: { controllers: { type: "object" }, seed: { type: "string" }, params: { type: "object" }, clock: { type: ["string", "null"] }, fen: { type: ["string", "null"] } } },
    annotations: { type: "object", additionalProperties: { type: "string" }, description: "Comments by position index (after that many actions)." },
  },
});

const reg = createRegistries();
for (const category of reg.extensions.categories()) {
  const prims = reg.extensions.primitiveTypes(category);
  await write(`primitives.${category}.schema.json`, {
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: `https://modular-chess.local/schemas/primitives.${category}.schema.json`,
    title: `${category} primitives`,
    oneOf: prims.map((p) => ({ title: p.type, description: p.description, ...p.schema })),
  });
}
await write("expression-operators.json", {
  description: "Expression operators (spec §6). Generated from the operator registry.",
  operators: reg.operators.list().map((o) => ({
    op: o.op,
    category: o.category,
    purity: o.purity,
    description: o.description,
    params: Object.fromEntries(Object.entries(o.params).map(([k, p]) => [k, { kind: p.kind, required: !!p.required, description: p.description, ...("type" in p ? { type: typeToString(p.type) } : {}), ...("schema" in p ? { schema: p.schema } : {}) }])),
    ...(o.example ? { example: o.example } : {}),
  })),
});
await write("expression-contexts.json", {
  description: "Bindings available to expressions in each context.",
  contexts: reg.extensions.contextList().map((c) => ({ name: c.name, purity: c.purity, description: c.description, bindings: Object.fromEntries(Object.entries(c.bindings).map(([k, t]) => [k, typeToString(t)])) })),
});
console.log(`Wrote schemas to ${out}`);
