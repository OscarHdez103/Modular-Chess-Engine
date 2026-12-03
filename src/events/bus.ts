/**
 * Event bus (spec §15, §16).
 *
 * Ordering contract (documented in docs/ARCHITECTURE.md §7):
 *  1. Dispatch is synchronous and depth-first: an event emitted by a handler is fully processed
 *     before the emitting handler continues.
 *  2. For one event, handlers run by descending `priority`, then by registration order
 *     (triggers register in gamemode declaration order, then by ID).
 *  3. Before-events run before the change; a handler may cancel or patch the payload only if the
 *     event type allows it. After-events observe the committed outcome.
 *  4. Limits: nesting depth, events per root action and handler activations per root action.
 *     Exceeding one throws LimitExceededError, which aborts (rolls back) the root action.
 */
import { EngineError, LimitExceededError } from "../core/errors.js";
import { DEFAULT_LIMITS, type Limits } from "../core/limits.js";
import type { EventCatalog } from "./catalog.js";

export type EventTiming = "before" | "after";

export interface GameEvent {
  id: string;
  type: string;
  timing: EventTiming;
  payload: Record<string, unknown>;
  parentId: string | null;
  rootActionId: string | null;
  depth: number;
  simulated: boolean;
  source: string;
}

export type HandlerResult = void | { cancel: true; reason?: string } | { patch: Record<string, unknown> };

export interface EventHandler {
  id: string;
  /** Event type (aliases like "move.before" accepted) or "*" for all. */
  event: string;
  timing?: EventTiming;
  priority?: number;
  /** Receive simulated events too (default false: only committed actions). */
  includeSimulated?: boolean;
  handle(event: GameEvent, bus: EventBus): HandlerResult;
}

export interface EmitResult {
  event: GameEvent;
  cancelled: boolean;
  cancelReason?: string;
}

interface Registered {
  handler: EventHandler;
  type: string;
  timing: EventTiming;
  priority: number;
  order: number;
}

export class EventBus {
  private readonly handlers: Registered[] = [];
  private order = 0;
  private depth = 0;
  private stack: GameEvent[] = [];
  private rootActionId: string | null = null;
  private eventsInRoot = 0;
  private simulatedInChain = 0;
  private activationsInRoot = 0;
  private idCounter = 0;
  readonly log: GameEvent[] = [];
  /** Handlers indexed by "type|timing" (and "*|timing"), sorted by priority then order. */
  private readonly fastIndex = new Map<string, Partial<Record<EventTiming, { all: Registered[]; simulated: boolean }>>>();

  constructor(
    private readonly catalog: EventCatalog,
    private readonly limits: Limits = DEFAULT_LIMITS,
    private readonly options: { keepLog?: boolean; nextId?: () => string } = {},
  ) {}

  on(handler: EventHandler): () => void {
    let type = handler.event;
    let timing = handler.timing ?? "after";
    if (type !== "*") {
      const r = this.catalog.resolve(type);
      if (!r) throw new EngineError("events.unknown-type", `Unknown event type "${type}"`);
      type = r.type;
      if (!handler.timing) timing = r.timing;
      const info = this.catalog.get(type)!;
      if (timing === "before" && !info.hasBefore) throw new EngineError("events.no-before", `Event "${type}" has no before-phase`);
    }
    const reg: Registered = { handler, type, timing, priority: handler.priority ?? 0, order: this.order++ };
    this.handlers.push(reg);
    this.fastIndex.clear();
    this.anySimulated = null;
    return () => {
      const i = this.handlers.indexOf(reg);
      if (i >= 0) this.handlers.splice(i, 1);
      this.fastIndex.clear();
      this.anySimulated = null;
    };
  }

  private anySimulated: boolean | null = null;
  /** True if any handler listens to simulated (hypothetical) events. */
  hasSimulatedListeners(): boolean {
    return (this.anySimulated ??= this.handlers.some((h) => h.handler.includeSimulated === true));
  }

  private handlersFor(type: string, timing: EventTiming): Registered[] {
    return this.indexed(type, timing).all;
  }

  private indexed(type: string, timing: EventTiming): { all: Registered[]; simulated: boolean } {
    let byTiming = this.fastIndex.get(type);
    if (!byTiming) this.fastIndex.set(type, (byTiming = {}));
    let entry = byTiming[timing];
    if (!entry) {
      const all = this.handlers.filter((h) => (h.type === "*" || h.type === type) && h.timing === timing).sort((a, b) => b.priority - a.priority || a.order - b.order);
      entry = byTiming[timing] = { all, simulated: all.some((h) => h.handler.includeSimulated) };
    }
    return entry;
  }

  /** Fast check used by hot paths to skip building events nobody listens to. */
  hasListeners(type: string, timing: EventTiming, simulated: boolean): boolean {
    const e = this.indexed(type, timing);
    if (!simulated) return e.all.length > 0 || this.options.keepLog === true;
    return e.simulated;
  }

  /** Starts a root action: resets per-action counters. */
  beginRoot(rootActionId: string): void {
    this.rootActionId = rootActionId;
    this.eventsInRoot = 0;
    this.activationsInRoot = 0;
  }
  endRoot(): void {
    this.rootActionId = null;
  }

  emit(type: string, timing: EventTiming, payload: Record<string, unknown>, opts: { simulated?: boolean; source?: string } = {}): EmitResult {
    const info = this.catalog.get(type);
    if (!info) throw new EngineError("events.unknown-type", `Unknown event type "${type}"`);
    if (timing === "before" && !info.hasBefore) throw new EngineError("events.no-before", `Event "${type}" has no before-phase`);
    if (this.depth >= this.limits.eventDepth) throw new LimitExceededError("eventDepth", this.depth + 1, this.limits.eventDepth);
    // Committed events count per root action; simulated events (legality checks, searches) count
    // per top-level chain, since hypothetical play is rolled back and is not part of the action.
    if (opts.simulated) {
      if (this.depth === 0) this.simulatedInChain = 0;
      if (++this.simulatedInChain > this.limits.eventsPerRootAction) throw new LimitExceededError("eventsPerRootAction", this.simulatedInChain, this.limits.eventsPerRootAction);
    } else if (++this.eventsInRoot > this.limits.eventsPerRootAction) throw new LimitExceededError("eventsPerRootAction", this.eventsInRoot, this.limits.eventsPerRootAction);

    const parent = this.stack[this.stack.length - 1] ?? null;
    const event: GameEvent = {
      id: this.options.nextId ? this.options.nextId() : `e${++this.idCounter}`,
      type,
      timing,
      payload: { ...payload },
      parentId: parent?.id ?? null,
      rootActionId: this.rootActionId,
      depth: this.depth,
      simulated: opts.simulated ?? false,
      source: opts.source ?? "engine",
    };
    if (this.options.keepLog && !event.simulated) this.log.push(event);

    const all = this.handlersFor(type, timing);
    const matching = event.simulated ? all.filter((h) => h.handler.includeSimulated) : all;

    this.depth++;
    this.stack.push(event);
    try {
      for (const h of matching) {
        if (!event.simulated && ++this.activationsInRoot > this.limits.handlerActivationsPerRootAction) {
          throw new LimitExceededError("handlerActivationsPerRootAction", this.activationsInRoot, this.limits.handlerActivationsPerRootAction);
        }
        const r = h.handler.handle(event, this);
        if (!r) continue;
        if ("cancel" in r) {
          if (timing !== "before" || !info.cancellable) throw new EngineError("events.not-cancellable", `Handler "${h.handler.id}" tried to cancel "${type}" (${timing}), which is not cancellable.`);
          return { event, cancelled: true, cancelReason: r.reason };
        }
        if ("patch" in r) {
          for (const k of Object.keys(r.patch)) {
            if (timing !== "before" || !info.modifiable.includes(k)) {
              throw new EngineError("events.not-modifiable", `Handler "${h.handler.id}" tried to modify "${k}" of "${type}" (${timing}); allowed: ${info.modifiable.join(", ") || "none"}.`);
            }
          }
          Object.assign(event.payload, r.patch);
        }
      }
      return { event, cancelled: false };
    } finally {
      this.stack.pop();
      this.depth--;
    }
  }
}
