/**
 * Renders the authoring knowledge as the downloadable files for external AI assistants:
 *   modular-chess-pack-reference.md — everything packs can do (generated, never edited by hand);
 *   AI-INSTRUCTIONS.md             — how to generate, validate, fix and import a pack.
 * The standalone validator (mc-validate.mjs) is built from validator-cli.ts by the build.
 */
import type { FieldDoc, Knowledge, PrimitiveDoc } from "./knowledge.js";

export const REFERENCE_FILE = "modular-chess-pack-reference.md";
export const INSTRUCTIONS_FILE = "AI-INSTRUCTIONS.md";
export const VALIDATOR_FILE = "mc-validate.mjs";

const j = (v: unknown) => JSON.stringify(v);
const esc = (s: string) => s.replace(/\r?\n/g, " ").trim();

function fieldLine(f: FieldDoc, indentFrom = 0): string {
  const depth = Math.max(0, f.path.split(".").length - 1 - indentFrom);
  const bits: string[] = [`${"  ".repeat(depth)}- \`${f.path}\` *${f.type}*${f.required ? " **required**" : ""}`];
  if (f.description) bits.push(`— ${esc(f.description)}`);
  if (f.values && !f.type.includes("|")) bits.push(`Values: ${f.values.map(j).join(", ")}.`);
  if (f.literals) bits.push(`Also accepts: ${f.literals.map(j).join(", ")}.`);
  if (f.default !== undefined) bits.push(`Default: \`${j(f.default)}\`.`);
  if (f.context) bits.push(`Bindings: context \`${f.context}\`.`);
  if (f.primitive) bits.push(`See ${f.primitive} primitives.`);
  if (f.examples?.length) bits.push(`E.g. \`${j(f.examples[0])}\`.`);
  return bits.join(" ");
}

const METADATA = new Set(["schemaVersion", "id", "name", "description", "author", "tags", "extends", "comment"]);

function primitiveSection(p: PrimitiveDoc): string {
  const lines = [`#### \`${p.type}\`${p.group ? ` (${p.group})` : ""}${p.status ? ` — ${p.status}` : ""}`, "", esc(p.description)];
  const fs = p.fields.filter((f) => !["onFailure", "comment"].includes(f.path) || p.type === "");
  if (fs.length) lines.push("", ...fs.map((f) => fieldLine(f)));
  if (p.example !== undefined) lines.push("", `Example: \`${j(p.example)}\``);
  return lines.join("\n");
}

/** The complete reference, in Markdown, optimised for an AI reading it top to bottom. */
export function renderReference(k: Knowledge): string {
  const out: string[] = [];
  const h = (s: string) => out.push("", s, "");
  out.push(`# Modular Chess — content pack authoring reference`);
  out.push("");
  out.push(`> Generated from Modular Chess ${k.app.version} (definition schema version ${k.app.schemaVersion}, knowledge format ${k.version}, fingerprint \`${k.fingerprint}\`). It is produced from the application's own schemas, registries and loaded packs: do not edit it by hand — download it again from the app (Content packs → AI pack authoring) after updates. Use only what is listed here; the validator rejects anything else.`);

  out.push("", "> **Required before delivering a pack:** run the validator — `node mc-validate.mjs <pack> --strict` — fix everything it reports and run it again until it prints VALID with no warnings (section 12).");
  h("## 1. Workflow");
  out.push(...k.guide.workflow, "", ...k.guide.bundle.map((l) => `- ${l}`));

  h("## 2. Packs, ids and inheritance");
  out.push(...k.guide.pack.map((l) => `- ${l}`));
  h("### manifest.json");
  out.push(...k.manifest.filter((f) => f.path !== "$schema").map((f) => fieldLine(f)));
  out.push("", "Example:", "", "```json", j({ schemaVersion: 1, id: "mypack", name: "My pack", version: "1.0.0", engineVersion: ">=0.1.0 <1.0.0", dependencies: { standard: "^1.0.0" } }), "```");

  h("## 3. Definition kinds");
  out.push("| Kind | Folder | What it is |", "|---|---|---|", ...k.kinds.map((d) => `| \`${d.kind}\` | \`${d.folder}/\` | ${esc(d.description).replace(/\|/g, "\\|")} |`));
  out.push("", `Every definition also has the metadata fields: ${[...METADATA].map((x) => `\`${x}\``).join(", ")} (\`id\` and \`name\` required).`);
  for (const d of k.kinds) {
    h(`### 3.${k.kinds.indexOf(d) + 1} \`${d.kind}\` — ${d.title}`);
    out.push(esc(d.description), "", `Folder: \`${d.folder}/\`. Id: \`<pack>:${d.kind}/<name>\`.`, "");
    out.push(...d.fields.filter((f) => !METADATA.has(f.path)).map((f) => fieldLine(f)));
    if (d.examples.length) out.push("", `Examples (full JSON in section 11): ${d.examples.map((x) => `\`${x}\``).join(", ")}.`);
  }

  h("## 4. Primitives");
  out.push('Primitives are objects with a "type" chosen from these lists, used where a field says "<category> primitive".');
  const order = ["movement", "rule", "action", "modifier", "region", "placement", ...Object.keys(k.primitives).filter((c) => !["movement", "rule", "action", "modifier", "region", "placement"].includes(c))];
  for (const c of order) {
    const list = k.primitives[c];
    if (!list) continue;
    h(`### ${c} primitives (${list.length})`);
    out.push(`Types: ${list.map((p) => `\`${p.type}\``).join(", ")}.`);
    if (c === "action") out.push("", 'Every action also accepts `onFailure` ("abort" rolls back the whole chain, "skip" undoes only this action) and `comment`.');
    for (const p of list) out.push("", primitiveSection(p));
  }

  h("## 5. Conditions");
  out.push(...k.guide.conditions.map((l) => `- ${l}`), "", `Types: ${k.conditions.map((p) => `\`${p.type}\``).join(", ")}.`);
  for (const p of k.conditions) out.push("", primitiveSection(p));

  h("## 6. Expressions");
  out.push(...k.guide.expressions.map((l) => `- ${l}`));
  const cats = [...new Set(k.operators.map((o) => o.category))];
  out.push("", `${k.operators.length} operators in ${cats.length} categories: ${cats.join(", ")}. Parameters marked *list* take a list of expressions; *body* is evaluated per element (with the element bound to the name given in \`as\`); *literal* is a plain JSON value.`);
  for (const c of cats) {
    h(`### ${c} operators`);
    for (const o of k.operators.filter((x) => x.category === c)) {
      out.push(`- **\`${o.op}\`** → *${o.returns}*${o.purity !== "pure" ? ` (${o.purity})` : ""} — ${esc(o.description)}`);
      for (const p of o.params) out.push(`  - \`${p.name}\` ${p.kind === "expr" ? "" : `*${p.kind === "exprList" ? "list" : p.kind}* `}*${p.type}*${p.required ? " **required**" : ""} — ${esc(p.description)}${p.default !== undefined ? ` Default: \`${j(p.default)}\`.` : ""}`);
      if (o.example !== undefined) out.push(`  - Example: \`${j(o.example)}\``);
    }
  }

  h("## 7. Contexts and bindings");
  out.push("Each expression field belongs to a context, which decides the `$names` available (and whether random/effectful operators are allowed). Trigger expressions also get the event's payload fields (section 9) as `$<field>`, plus `$event`.", "");
  out.push("| Context | Purity | Bindings | Used for |", "|---|---|---|---|", ...k.contexts.map((c) => `| \`${c.name}\` | ${c.purity} | ${Object.entries(c.bindings).map(([n, t]) => `\`$${n}\`: ${t}`).join(", ") || "—"} | ${esc(c.description)} |`));

  h("## 8. Facts (fields of objects)");
  out.push("Read with dots: `$piece.owner.name`, `$cell.occupant.type`, `$state.ply`.");
  for (const [obj, fs] of Object.entries(k.facts)) out.push("", `### ${obj}`, "", ...fs.map((f) => `- \`${f.name}\` *${f.type}* — ${esc(f.description)}`));

  h("## 9. Events");
  out.push('Triggers listen to an `event` (or a `checkpoint`). Before-phase events (marked "before") can be cancelled or modified by before-triggers (`"timing": "before"`). Payload fields are available as `$<field>`.', "");
  for (const e of k.events) out.push(`- \`${e.type}\`${e.hasBefore ? " (before + after)" : ""}${e.cancellable ? " cancellable" : ""}${e.modifiable.length ? ` modifiable: ${e.modifiable.join(", ")}` : ""} — ${esc(e.description)} Payload: ${Object.entries(e.payload).map(([n, t]) => `\`$${n}\` ${t}`).join(", ")}.`);
  out.push("", `Aliases: ${Object.entries(k.eventAliases).map(([a, x]) => `\`${a}\` = ${x.type} (${x.timing})`).join(", ")}.`);

  h("## 10. Available packs and definitions");
  out.push("Reference these by id (declare the pack in `dependencies`) or inherit from them with `extends`.");
  for (const p of k.packs) {
    out.push("", `### Pack \`${p.id}\` — ${p.name} ${p.version}${p.builtin ? " (built-in, read-only)" : " (custom)"}`);
    if (p.description) out.push("", esc(p.description));
    if (Object.keys(p.dependencies).length) out.push("", `Dependencies: ${Object.entries(p.dependencies).map(([a, v]) => `${a} ${v}`).join(", ")}.`);
    const byKind = new Map<string, typeof p.definitions>();
    for (const d of p.definitions) byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d]);
    for (const [kind, ds] of byKind) out.push("", `**${kind}** (${ds.length}): ${ds.map((d) => `\`${d.id}\` ${d.name}${d.description ? ` — ${esc(d.description).slice(0, 140)}` : ""}`).join("; ")}`);
  }

  h("## 11. Example definitions");
  out.push("Real, valid definitions as written in their packs.");
  for (const e of k.examples) out.push("", `### \`${e.id}\``, "", "```json", JSON.stringify(e.json, null, 1), "```");

  h("## 12. Validation");
  out.push(
    "- **Always validate before delivering:** `node mc-validate.mjs <pack folder | pack.zip | pack.json> --strict` checks the pack exactly like Modular Chess and its editor: folders and file placement, schemas, ids and namespaces, references and dependencies, inheritance, expression types and bindings per context, conditions, primitive parameters, semantic checks (e.g. starting boards against their boards), then starts every gamemode and plays random legal moves to catch runtime errors.",
    "- Each problem is printed with the file, the JSON pointer and a message (unknown types list the known ones; misspelt folders suggest the right one). Fix them all and validate again until it prints VALID with no warnings (`--strict` makes warnings fail). `--json` prints a machine-readable report. Exit code 0 means valid.",
    "- The validator contains the built-in packs (and, when exported with them, the user's custom packs), so dependencies on them resolve.",
  );
  return out.join("\n") + "\n";
}

/** The instructions file for an external AI (or a person working with one). */
export function renderInstructions(k: Knowledge, opts: { customPacks?: string[] } = {}): string {
  return [
    "# Making a Modular Chess content pack with an AI assistant",
    "",
    `These files come from Modular Chess ${k.app.version} (reference fingerprint \`${k.fingerprint}\`).`,
    "",
    "## Files",
    "",
    `- \`${REFERENCE_FILE}\` — everything content packs can do: kinds, fields, primitives, conditions, operators, bindings, events, available definitions and examples.`,
    `- \`${VALIDATOR_FILE}\` — the app's own validator. Run it with Node.js 20 or newer: \`node ${VALIDATOR_FILE} my-pack/\` (or a .zip, or a JSON bundle). No installation needed.`,
    `- \`${INSTRUCTIONS_FILE}\` — this file.`,
    ...(opts.customPacks?.length ? ["", `The reference and the validator include these custom packs: ${opts.customPacks.map((p) => `\`${p}\``).join(", ")}.`] : []),
    "",
    "## Prompt to give the AI",
    "",
    "> You are writing a content pack for Modular Chess. Read the attached reference completely; it is the only source of truth: use only the kinds, fields, folders, primitive types, condition types, expression operators, bindings and events it lists. Make a pack that does the following: <describe your gamemode, piece, rule…>. Reuse built-in definitions (by id or with extends) where possible. Produce the pack as a JSON bundle { \"files\": { \"manifest.json\": …, \"<kind folder>/<name>.json\": … } }. Then validate it — required: save it, run `node mc-validate.mjs pack.json --strict`, fix every error and warning it reports and run it again until it prints VALID with no warnings. If you cannot run programs, give me the bundle and ask me to run the validator and send you its output, and keep fixing until it is valid. Show me the final validator output with the pack.",
    "",
    "## Steps",
    "",
    ...k.guide.workflow.map((l) => l),
    "",
    "## Before delivering a pack (checklist)",
    "",
    "1. `node mc-validate.mjs pack.json --strict` prints **VALID** with no warnings (run it again after every fix; the validator applies exactly the app's rules).",
    "2. Every definition sits in its kind's folder (subfolders inside it are fine): abilities/, pieces/, gamemodes/, … — not \"abilitys/\" or the pack's top level.",
    "3. Every pack referenced by an id (\"standard:…\", \"examples:…\") is in the manifest's dependencies.",
    "4. Show the user the final validator output.",
    "",
    "## Rules that matter most",
    "",
    ...k.guide.pack.map((l) => `- ${l}`),
    ...k.guide.expressions.map((l) => `- ${l}`),
    ...k.guide.conditions.map((l) => `- ${l}`),
    "",
    "## Importing",
    "",
    "In Modular Chess open **Content packs → Import pack** and pick the pack's .zip, .mcpack archive or JSON bundle. Imported packs never overwrite existing packs silently: a pack whose id is taken is refused unless you allow updates there. Then choose the gamemode under Play, or open the pack in the Editor.",
    "",
  ].join("\n");
}
