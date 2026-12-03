import { describe, expect, it } from "vitest";
import { LimitExceededError } from "../../../src/core/errors.js";
import { makeLimits } from "../../../src/core/limits.js";
import { EventBus } from "../../../src/events/bus.js";
import { EventCatalog } from "../../../src/events/catalog.js";

const bus = (limits = makeLimits()) => new EventBus(new EventCatalog(), limits, { keepLog: true });

describe("event bus (spec §15, §16)", () => {
  it("runs handlers by priority, then registration order (deterministic)", () => {
    const b = bus();
    const order: string[] = [];
    for (const [id, priority] of [["low", 0], ["high", 10], ["low2", 0], ["mid", 5]] as const) {
      b.on({ id, event: "piece.captured", priority, handle: () => void order.push(id) });
    }
    b.emit("piece.captured", "after", {});
    expect(order).toEqual(["high", "mid", "low", "low2"]);
  });

  it("dispatches depth-first with parent links and depth", () => {
    const b = bus();
    const seen: string[] = [];
    b.on({ id: "a", event: "piece.captured", handle: (e, bb) => { seen.push(`captured@${e.depth}`); bb.emit("variable.changed", "after", { key: "x" }); seen.push("after-nested"); } });
    b.on({ id: "b", event: "variable.changed", handle: (e) => void seen.push(`var@${e.depth} parent=${e.parentId}`) });
    b.beginRoot("a1");
    b.emit("piece.captured", "after", {});
    expect(seen).toEqual(["captured@0", "var@1 parent=e1", "after-nested"]);
    expect(b.log.map((e) => e.rootActionId)).toEqual(["a1", "a1"]);
  });

  it("before-events can be cancelled or patched only when allowed", () => {
    const b = bus();
    b.on({ id: "veto", event: "capture.before", handle: () => ({ cancel: true, reason: "immune" }) });
    const r = b.emit("piece.captured", "before", { capturedPiece: "p1" });
    expect(r).toMatchObject({ cancelled: true, cancelReason: "immune" });

    const b2 = bus();
    b2.on({ id: "redirect", event: "move.before", handle: () => ({ patch: { to: "e5" } }) });
    expect(b2.emit("move.executed", "before", { to: "e4" }).event.payload.to).toBe("e5");

    const b3 = bus();
    b3.on({ id: "bad", event: "move.before", handle: () => ({ patch: { from: "a1" } }) });
    expect(() => b3.emit("move.executed", "before", { to: "e4" })).toThrow(/not.*modif|allowed/);

    const b4 = bus();
    b4.on({ id: "late", event: "piece.moved", handle: () => ({ cancel: true }) });
    expect(() => b4.emit("piece.moved", "after", {})).toThrow(/not cancellable/);
  });

  it("aliases move.before/move.after and capture.before/capture.after", () => {
    const b = bus();
    const seen: string[] = [];
    b.on({ id: "x", event: "move.after", handle: (e) => void seen.push(`${e.type}:${e.timing}`) });
    b.on({ id: "y", event: "capture.before", handle: (e) => void seen.push(`${e.type}:${e.timing}`) });
    b.emit("move.executed", "after", {});
    b.emit("piece.captured", "before", {});
    expect(seen).toEqual(["move.executed:after", "piece.captured:before"]);
  });

  it("rejects unknown events and before-phases that do not exist", () => {
    const b = bus();
    expect(() => b.on({ id: "x", event: "piece.exploded", handle: () => {} })).toThrow(/Unknown event/);
    expect(() => b.emit("turn.started", "before", {})).toThrow(/no before-phase/);
  });

  it("supports custom content-defined events", () => {
    const cat = new EventCatalog();
    cat.declare({ type: "storm.started", description: "A storm", payload: { strength: "integer" }, hasBefore: false, cancellable: false, modifiable: [] });
    const b = new EventBus(cat);
    let strength = 0;
    b.on({ id: "s", event: "storm.started", handle: (e) => void (strength = e.payload.strength as number) });
    b.emit("storm.started", "after", { strength: 3 });
    expect(strength).toBe(3);
    expect(() => cat.declare({ type: "Bad Name", description: "", payload: {}, hasBefore: false, cancellable: false, modifiable: [] })).toThrow();
  });

  it("protects against infinite trigger loops", () => {
    const b = bus(makeLimits({ eventDepth: 16 }));
    b.on({ id: "loop", event: "variable.changed", handle: (_e, bb) => void bb.emit("variable.changed", "after", {}) });
    b.beginRoot("r");
    expect(() => b.emit("variable.changed", "after", {})).toThrow(LimitExceededError);
  });

  it("protects against event explosions within one root action", () => {
    const b = bus(makeLimits({ eventsPerRootAction: 50 }));
    b.on({ id: "fan", event: "piece.captured", handle: (_e, bb) => { for (let i = 0; i < 100; i++) bb.emit("variable.changed", "after", {}); } });
    b.beginRoot("r");
    expect(() => b.emit("piece.captured", "after", {})).toThrow(/eventsPerRootAction/);
  });

  it("simulated events reach only handlers that opt in", () => {
    const b = bus();
    const seen: string[] = [];
    b.on({ id: "committed-only", event: "piece.moved", handle: () => void seen.push("committed-only") });
    b.on({ id: "both", event: "piece.moved", includeSimulated: true, handle: () => void seen.push("both") });
    b.emit("piece.moved", "after", {}, { simulated: true });
    expect(seen).toEqual(["both"]);
  });

  it("handlers can be removed", () => {
    const b = bus();
    let n = 0;
    const off = b.on({ id: "x", event: "turn.started", handle: () => void n++ });
    b.emit("turn.started", "after", {});
    off();
    b.emit("turn.started", "after", {});
    expect(n).toBe(1);
  });
});
