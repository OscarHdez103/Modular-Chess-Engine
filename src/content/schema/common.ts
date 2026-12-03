/**
 * Schema building blocks (TypeBox → JSON Schema 2020-12).
 *
 * Custom annotation keywords (ignored by validation, used by the loader and the editor):
 *   x-ref:        { kind }         – property holds a definition ID of that kind
 *   x-expression: "<type>"         – property accepts a literal or an expression of that type
 *   x-literals:   [ ... ]          – extra literal values accepted besides the expression type
 *   x-context:    "<context>"      – expression context for this subtree
 *   x-primitive:  "<category>"     – polymorphic node dispatched on its `type` property
 *   x-editor:     { widget, group, order, hidden }
 *   x-phase:      <n>              – accepted and preserved now, interpreted from phase n
 */
import { Type, type TObject, type TProperties, type TSchema } from "@sinclair/typebox";
import { ID_PATTERN_SOURCE, NAMESPACE_PATTERN, type DefinitionKind } from "../../core/ids.js";

export const CURRENT_SCHEMA_VERSION = 1;

export const DefinitionRef = (kind: DefinitionKind, opts: Record<string, unknown> = {}) =>
  Type.String({ pattern: ID_PATTERN_SOURCE, "x-ref": { kind }, ...opts });

/** Composition references participate in cycle detection (expansion would recurse). */
export const CompositionRef = (kind: DefinitionKind, opts: Record<string, unknown> = {}) =>
  Type.String({ pattern: ID_PATTERN_SOURCE, "x-ref": { kind, composition: true }, ...opts });

export const Expr = (type: string, opts: Record<string, unknown> = {}) =>
  Type.Unsafe<unknown>({ "x-expression": type, ...opts });

export const Primitive = (category: string, opts: Record<string, unknown> = {}) =>
  Type.Unsafe<Record<string, unknown>>({
    type: "object",
    required: ["type"],
    properties: { type: { type: "string", description: `${category} primitive type` } },
    "x-primitive": category,
    ...opts,
  });

/** Not yet interpreted (later phase): any JSON accepted and preserved. */
export const Pending = (phase: number, description: string) =>
  Type.Unsafe<unknown>({ description: `${description} (interpreted from phase ${phase})`, "x-phase": phase });

export const Coordinate = Type.Tuple([Type.Integer(), Type.Integer()], {
  title: "Coordinate",
  description: "[x, y], zero-based; x = file (column), y = rank (row).",
  examples: [[4, 3]],
});

export const Vector = Type.Tuple([Type.Integer(), Type.Integer()], {
  title: "Vector",
  description: "[dx, dy] displacement (or [right, forward] in a relative frame).",
});

export const CellRef = Type.Union([Type.String({ minLength: 1, description: 'Cell ID, e.g. "e4".' }), Coordinate], {
  title: "Cell",
  description: "A cell, by ID or by [x, y] coordinate.",
});

export const Tags = Type.Array(Type.String({ pattern: "^[a-z0-9_:-]+$" }), {
  description: "Free-form tags used for filtering and by conditions.",
  default: [],
});

export function metadataProperties(kind: DefinitionKind) {
  return {
    schemaVersion: Type.Integer({ minimum: 1, description: "Version of this definition's schema (enables migrations).", default: CURRENT_SCHEMA_VERSION }),
    id: Type.String({ pattern: ID_PATTERN_SOURCE, description: `Stable namespaced identifier, e.g. "mypack:${kind}/example". Independent of the file name.` }),
    name: Type.String({ minLength: 1, description: "Display name." }),
    description: Type.Optional(Type.String({ description: "Description shown in the editor and menus." })),
    author: Type.Optional(Type.String()),
    tags: Type.Optional(Tags),
    extends: Type.Optional(
      Type.Union([DefinitionRef(kind), Type.Null()], {
        description: "Inherit from another definition of the same kind; properties given here override it.",
      }),
    ),
    comment: Type.Optional(Type.String({ description: "Free-text note, ignored by the engine." })),
  };
}

export function definitionSchema<P extends TProperties>(
  kind: DefinitionKind,
  title: string,
  description: string,
  properties: P,
  examples: unknown[] = [],
): TObject {
  return Type.Object(
    { ...metadataProperties(kind), ...properties } as TProperties,
    {
      $id: `https://modular-chess.local/schemas/${kind}.schema.json`,
      title,
      description,
      additionalProperties: false,
      examples,
      "x-kind": kind,
    },
  );
}

export const NamespacePattern = NAMESPACE_PATTERN.source;
export type { TSchema };
