# Extending the engine with new primitives

Content composes primitives; code defines primitives. A new primitive never requires changing
existing content or other subsystems. Every primitive follows the spec §44 checklist:
generic → documented parameters → registered → JSON schema → editor exposure → validation →
tests → documentation.

All registration happens in one composition root: `src/runtime/bootstrap.ts` (`createRegistries`).

## Expression operator

```ts
// src/expressions/operators.ts (or your own module, registered in createRegistries)
const square: OperatorSpec = {
  op: "square",
  category: "math",
  purity: "pure",                       // "random" / "stateful" are refused in pure contexts
  description: "value × value",
  params: { value: { kind: "expr", type: T.number, required: true, description: "Number." } },
  result: (c) => c.typeOf("value"),      // static type rule used by the checker
  evaluate: (api) => {
    const v = api.arg("value");
    if (typeof v !== "number") return api.fail("value must be a number");
    return v * v;
  },
  example: { op: "square", value: 3 },
};
registry.register(square);
```

The checker, evaluator, `schemas/expression-operators.json` (and later the editor's expression
builder) pick it up automatically.

## Movement primitive

1. Schema: add a `PrimitiveSchema` to `MOVEMENT_PRIMITIVES` (`src/movement/schemas.ts`) or call
   `extensions.registerPrimitive("movement", …)`. Mark expression-valued properties with
   `"x-expression": "<type>"` and the context (`"x-context": "movement" | "pieceStatic"`).
2. Implementation: register a `MovementPrimitiveImpl` (`type`, `generate(rule, ctx)`) in the
   `MovementRegistry`. Use `ctx.vectors` (already converted to absolute), `ctx.intParam`, and the
   shared `resolveDestination` helper so destination/capture semantics stay consistent.
3. Tests in `tests/unit/movement/`.

## Region primitive

Add a schema to `REGION_PRIMITIVES` and a case in `RegionTable.evaluate` (`src/board/regions.ts`).

## Domain validation

`extensions.registerValidator(kind, (def, { lookup }) => Diagnostic[])` adds load-time checks that
need domain knowledge (see the board / player / starting-board validators in bootstrap.ts).

## Expression contexts

`extensions.registerContext({ name, description, purity, bindings })` declares which `$names`
exist where. Schema nodes opt in with `"x-context": "<name>"`.

## Event types

Built-in events live in `src/events/catalog.ts`. Content-defined custom events are declared with
`EventCatalog.declare` (wired to gamemode definitions in Phase 2).
