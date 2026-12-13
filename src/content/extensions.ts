/**
 * Extension points that let higher layers (movement, conditions, actions, …) describe their
 * primitives to the content layer without the content layer importing them.
 *
 *  - Primitive schemas: JSON-schema for each `type` of a primitive category (e.g. movement "ray").
 *    Content schemas mark polymorphic nodes with `"x-primitive": "<category>"`.
 *  - Expression contexts: which `$names` are available (and with which types) in expressions at
 *    a given place, and whether that place is pure or effectful. Schemas mark nodes with
 *    `"x-context": "<context>"`; it is inherited by nested properties.
 */
import type { ExprType } from "../expressions/types.js";
import type { EvalPurity } from "../expressions/evaluator.js";
import type { Diagnostic } from "../core/diagnostics.js";
import type { DefinitionKind } from "../core/ids.js";
import type { JsonObject } from "../core/json.js";

export interface PrimitiveSchema {
  type: string;
  description: string;
  /** JSON Schema of the primitive's object (including the `type` property). */
  schema: Record<string, unknown>;
  /** Implementation phase marker; primitives that are declared but not executable yet say so. */
  status?: "implemented" | "planned";
  /** Grouping in the editor's type selector (e.g. piece, board, control). */
  category?: string;
  /** A small valid instance (shown and insertable in the editor). */
  example?: unknown;
  /** More instances demonstrating other parameters. */
  examples?: { label: string; value: unknown }[];
}

export interface ExpressionContext {
  name: string;
  description: string;
  purity: EvalPurity;
  bindings: Record<string, ExprType>;
  /**
   * Facts about the content around an expression (given the whole definition and the expression's
   * JSON pointer) that operators may use to refine their types — e.g. the movement context gives
   * the enclosing rule's vectors, so rotateAs(…, to: $vector) is known not to be null.
   */
  facts?(definition: unknown, pointer: string): Record<string, unknown> | undefined;
}

/**
 * Semantic validator for a definition kind, run after schema/reference checks on valid entries.
 * Used for checks that need domain knowledge (e.g. a starting board placing a piece on a cell
 * that does not exist on its board).
 */
export type SemanticValidator = (
  def: JsonObject,
  ctx: { lookup(id: string): JsonObject | undefined },
) => Diagnostic[];

export type ConditionExpander = (node: unknown, pointer: string) => { expression: unknown; diagnostics: Diagnostic[] };

export class ContentExtensions {
  /** Expands condition syntax into expressions (installed by the conditions layer). */
  conditionExpander: ConditionExpander | null = null;
  /** Static types of an event's payload fields (installed from the event catalogue). */
  eventBindings: ((event: string) => Record<string, ExprType> | null) | null = null;
  private readonly validators = new Map<string, SemanticValidator[]>();

  registerValidator(kind: DefinitionKind, v: SemanticValidator): void {
    const list = this.validators.get(kind) ?? [];
    list.push(v);
    this.validators.set(kind, list);
  }
  validatorsFor(kind: DefinitionKind): SemanticValidator[] {
    return this.validators.get(kind) ?? [];
  }

  private readonly primitives = new Map<string, Map<string, PrimitiveSchema>>();
  private readonly contexts = new Map<string, ExpressionContext>();

  registerPrimitive(category: string, p: PrimitiveSchema): void {
    let m = this.primitives.get(category);
    if (!m) this.primitives.set(category, (m = new Map()));
    if (m.has(p.type)) throw new Error(`Primitive ${category}/${p.type} already registered`);
    m.set(p.type, p);
  }
  primitive(category: string, type: string): PrimitiveSchema | undefined {
    return this.primitives.get(category)?.get(type);
  }
  primitiveTypes(category: string): PrimitiveSchema[] {
    return [...(this.primitives.get(category)?.values() ?? [])];
  }
  categories(): string[] {
    return [...this.primitives.keys()];
  }

  registerContext(ctx: ExpressionContext): void {
    if (this.contexts.has(ctx.name)) throw new Error(`Expression context ${ctx.name} already registered`);
    this.contexts.set(ctx.name, ctx);
  }
  context(name: string): ExpressionContext | undefined {
    return this.contexts.get(name);
  }
  contextList(): ExpressionContext[] {
    return [...this.contexts.values()];
  }
}
