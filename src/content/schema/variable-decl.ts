/** Variable declaration schema (shared by several definition kinds). */
import { Type } from "@sinclair/typebox";
import { Expr } from "./common.js";

export const VARIABLE_SCOPES = ["game", "player", "team", "piece", "pieceType", "cell", "turn", "event", "trigger", "engine", "temporary"] as const;

export const VariableDeclaration = Type.Object(
  {
    key: Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$", description: "Variable name, unique within its scope." }),
    scope: Type.Optional(Type.Union(VARIABLE_SCOPES.map((s) => Type.Literal(s)), { description: "Scope (implied when declared inline on a piece/player/cell)." })),
    type: Type.String({ description: 'Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any".', default: "integer" }),
    default: Type.Optional(Type.Unsafe<unknown>({ description: "Initial value. May be an expression evaluated at initialisation.", "x-expression": "any", "x-context": "initialization" })),
    min: Type.Optional(Type.Number({ description: "Minimum for numeric variables." })),
    max: Type.Optional(Type.Number({ description: "Maximum for numeric variables." })),
    bounds: Type.Optional(Type.Union([Type.Literal("clamp"), Type.Literal("error")], { description: "What happens when a write leaves [min, max].", default: "clamp" })),
    readOnly: Type.Optional(Type.Boolean({ description: "Content actions may not modify it.", default: false })),
    visibility: Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("owner"), Type.Literal("team"), Type.Literal("none")], { default: "all", description: "Who may see the value (enforced in player views)." })),
    resetOn: Type.Optional(Type.String({ description: 'Event type that resets it to its default, e.g. "turn.started".' })),
    persistence: Type.Optional(Type.Union([Type.Literal("game"), Type.Literal("transient")], { default: "game", description: '"transient" values are not saved.' })),
    derived: Type.Optional(Expr("any", { description: "If set, the variable is computed from this pure expression and cannot be written.", "x-context": "derivedVariable" })),
    label: Type.Optional(Type.String({ description: "Label shown in the UI." })),
    description: Type.Optional(Type.String()),
    display: Type.Optional(
      Type.Object(
        {
          location: Type.Optional(Type.String({ description: 'Where the UI shows it: "playerBar", "piece", "sidebar", "hidden".', default: "hidden" })),
          format: Type.Optional(Type.String({ description: 'Display format, e.g. "{value} Elo".' })),
          icon: Type.Optional(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false, title: "Variable declaration" },
);

