# Making a Modular Chess content pack with an AI assistant

These files come from Modular Chess 0.1.0 (reference fingerprint `ff8fa67523a1d193`).

## Files

- `modular-chess-pack-reference.md` — everything content packs can do: kinds, fields, primitives, conditions, operators, bindings, events, available definitions and examples.
- `mc-validate.mjs` — the app's own validator. Run it with Node.js 20 or newer: `node mc-validate.mjs my-pack/` (or a .zip, or a JSON bundle). No installation needed.
- `AI-INSTRUCTIONS.md` — this file.

## Prompt to give the AI

> You are writing a content pack for Modular Chess. Read the attached reference completely; it is the only source of truth: use only the kinds, fields, folders, primitive types, condition types, expression operators, bindings and events it lists. Make a pack that does the following: <describe your gamemode, piece, rule…>. Reuse built-in definitions (by id or with extends) where possible. Produce the pack as a JSON bundle { "files": { "manifest.json": …, "<kind folder>/<name>.json": … } }. Then validate it — required: save it, run `node mc-validate.mjs pack.json --strict`, fix every error and warning it reports and run it again until it prints VALID with no warnings. If you cannot run programs, give me the bundle and ask me to run the validator and send you its output, and keep fixing until it is valid. Show me the final validator output with the pack.

## Steps

1. Decide which definitions you need (usually a gamemode that extends standard:gamemode/classic, plus new pieces, rulesets, triggers, effects…). Reuse built-in definitions by id or with extends wherever possible.
2. Write the manifest and the definition files. Use only kinds, fields, primitive types, condition types, operators, bindings and events listed in this reference: anything else is rejected.
3. Validate — this step is required, never skip it: run `node mc-validate.mjs <pack folder | pack.zip | pack.json> --strict`, read every reported line (each has the file and the JSON pointer), fix every error and warning, and run it again; repeat until it prints VALID with no warnings. If you cannot run programs, ask the user to run it and send you the output. Never deliver a pack you have not seen validate.
4. Import into Modular Chess: Content packs → Import pack (a .zip, an .mcpack archive or the JSON bundle), then play it or open it in the editor. The validator and the app give the same verdict.

## Before delivering a pack (checklist)

1. `node mc-validate.mjs pack.json --strict` prints **VALID** with no warnings (run it again after every fix; the validator applies exactly the app's rules).
2. Every definition sits in its kind's folder (subfolders inside it are fine): abilities/, pieces/, gamemodes/, … — not "abilitys/" or the pack's top level.
3. Every pack referenced by an id ("standard:…", "examples:…") is in the manifest's dependencies.
4. Show the user the final validator output.

## Rules that matter most

- A content pack is a folder with a manifest.json (fields below) and definition files (*.json). Each definition goes in its kind's folder (the Folder column of section 3, e.g. abilities/, pieces/, gamemodes/), optionally in subfolders inside it (pieces/fairy/dragon.json). Misspelt or wrong folders (e.g. "abilitys/") are reported as warnings: fix them.
- Every definition has "schemaVersion": 1, an "id" of the form "<pack id>:<kind>/<path>" (lower case letters, digits, _ / -), a "name", and optionally "description", "tags", "author", "extends", "comment". A pack may only define ids in its own namespace.
- Referencing another pack's definitions (e.g. "standard:piece/rook") requires that pack in the manifest's "dependencies" (e.g. { "standard": "^1.0.0" }).
- Inheritance: "extends": "<id of the same kind>" copies that definition; your properties override it. Objects merge recursively, lists replace, and { "$delete": true } removes an inherited property.
- If id is omitted it is generated from the file path: pieces/dragon.json in pack mypack becomes mypack:piece/dragon. Give explicit ids anyway.
- Built-in packs (standard, examples, challenges) are read-only: extend or reference them, never edit them.
- Wherever a field accepts an expression (marked "expression of <type>"), write a literal, a reference "$name.field.field" (e.g. "$piece.owner", "$state.ply"; "$$x" is the literal string "$x"), an operation { "op": "<operator>", …parameters }, or a list/object whose values are expressions.
- Which $names exist depends on the expression's context (see Contexts). Fields of objects ($piece.x, $cell.x, …) are listed under Facts. Expressions are type-checked when the pack loads.
- Random operators are only allowed in effectful contexts (triggers, actions, initial values), never in movement rules or conditions.
- A condition is a boolean expression, or a condition object { "type": "<condition type>", … } from the Conditions list (e.g. { "type": "pieceType", "pieceType": "standard:piece/pawn" }), or a list of them (all must hold), or { "type": "expression", "value": <boolean expression> }.

## Importing

In Modular Chess open **Content packs → Import pack** and pick the pack's .zip, .mcpack archive or JSON bundle. Imported packs never overwrite existing packs silently: a pack whose id is taken is refused unless you allow updates there. Then choose the gamemode under Play, or open the pack in the Editor.
