/**
 * StateWriter: the only way to mutate GameState. Every write is journaled with its inverse so
 * that:
 *  - action chains are transactional (spec §17): failures roll back to the savepoint;
 *  - legal-move simulation never mutates the live game (spec §7, §40): `simulate` always rolls back,
 *    including the RNG state, so previews cannot consume authoritative randomness.
 */
import { Rng } from "../core/rng.js";
import type { GameState } from "./types.js";

interface JournalEntry {
  obj: Record<string | number, unknown>;
  key: string | number;
  had: boolean;
  old: unknown;
  /** Entry changed which pieces exist or a piece's type/owner/location (see pieceEpoch). */
  structural?: boolean;
}

export class StateWriter {
  private readonly journal: JournalEntry[] = [];
  private openTransactions = 0;
  /** Number of nested simulations currently running (simulated events are flagged). */
  private simulationDepth = 0;
  /** Monotonic mutation counter (never rolled back): cache key for derived data. */
  version = 0;
  /**
   * Monotonic counter bumped whenever the set of pieces or any piece's type, owner or location
   * changes (including rollbacks of such changes). Never repeats, so it is a safe cache key for
   * per-player piece indexes (positions within the board are not covered: cells change freely).
   */
  pieceEpoch = 0;
  /** Bumped when any player's orientation (forward/right) changes; caches of oriented vectors key on it. */
  orientationEpoch = 0;

  constructor(readonly state: GameState) {}

  /**
   * The state was replaced in place (undo/redo, a host's correction, loading): every counter that
   * derived data is keyed on moves on, so nothing computed for the old contents is reused. The
   * state object keeps its identity, so caches keyed on it alone would otherwise survive.
   */
  replaced(): void {
    this.version++;
    this.pieceEpoch++;
    this.orientationEpoch++;
  }

  get inSimulation(): boolean {
    return this.simulationDepth > 0;
  }
  get inTransaction(): boolean {
    return this.openTransactions > 0;
  }

  set<T extends object, K extends keyof T>(obj: T, key: K, value: T[K]): void {
    const o = obj as unknown as Record<string | number, unknown>;
    const k = key as unknown as string | number;
    const had = Object.prototype.hasOwnProperty.call(o, k);
    const old = o[k];
    if (had && old === value) return;
    const structural = this.isStructural(o, k);
    this.journal.push(structural ? { obj: o, key: k, had, old, structural } : { obj: o, key: k, had, old });
    o[k] = value;
    this.version++;
    if (structural) this.pieceEpoch++;
    if ((k === "forward" || k === "right") && typeof o.id === "string" && (this.state.players[o.id] as unknown) === o) this.orientationEpoch++;
  }

  delete<T extends object>(obj: T, key: keyof T): void {
    const o = obj as unknown as Record<string | number, unknown>;
    const k = key as unknown as string | number;
    if (!Object.prototype.hasOwnProperty.call(o, k)) return;
    const structural = this.isStructural(o, k);
    this.journal.push({ obj: o, key: k, had: true, old: o[k], structural });
    delete o[k];
    this.version++;
    if (structural) this.pieceEpoch++;
  }

  push<T>(arr: T[], value: T): void {
    this.journal.push({ obj: arr as unknown as Record<string, unknown>, key: "length", had: true, old: arr.length });
    arr.push(value);
    this.version++;
  }

  /** Removes the first element equal (===) to value. */
  removeItem<T>(arr: T[], value: T): void {
    const i = arr.indexOf(value);
    if (i < 0) return;
    // Rewrite the tail through journaled sets so rollback restores order exactly.
    for (let j = i; j < arr.length - 1; j++) this.set(arr, j, arr[j + 1]!);
    // Record length and the tail element; rollback re-creates the tail, then restores the length.
    this.journal.push({ obj: arr as unknown as Record<string, unknown>, key: "length", had: true, old: arr.length });
    const lastIndex = arr.length - 1;
    this.journal.push({ obj: arr as unknown as Record<string, unknown>, key: lastIndex, had: true, old: arr[lastIndex] });
    arr.length = lastIndex;
    this.version++;
  }

  private isStructural(o: Record<string | number, unknown>, k: string | number): boolean {
    if (o === (this.state.pieces as unknown)) return true;
    if (k !== "type" && k !== "owner" && k !== "location") return false;
    const id = o.id;
    return typeof id === "string" && (this.state.pieces[id] as unknown) === o;
  }

  mark(): number {
    return this.journal.length;
  }

  rollbackTo(mark: number): void {
    if (this.journal.length > mark) this.version++;
    while (this.journal.length > mark) {
      const e = this.journal.pop()!;
      if (e.structural) this.pieceEpoch++;
      if (e.key === "forward" || e.key === "right") this.orientationEpoch++;
      if (e.had) e.obj[e.key] = e.old;
      else delete e.obj[e.key];
    }
  }

  /** Runs fn; on exception, undoes its writes and rethrows. Nested transactions are savepoints. */
  transaction<T>(fn: () => T): T {
    const mark = this.mark();
    this.openTransactions++;
    try {
      return fn();
    } catch (e) {
      this.rollbackTo(mark);
      throw e;
    } finally {
      this.openTransactions--;
    }
  }

  /** Runs fn and always rolls back, returning fn's result (which must not alias state). */
  simulate<T>(fn: () => T): T {
    const mark = this.mark();
    this.simulationDepth++;
    try {
      return fn();
    } finally {
      this.simulationDepth--;
      this.rollbackTo(mark);
    }
  }

  /** Async-friendly simulation: begin…end must be paired; end rolls everything back. */
  beginSimulation(): number {
    this.simulationDepth++;
    return this.mark();
  }
  endSimulation(mark: number): void {
    this.simulationDepth--;
    this.rollbackTo(mark);
  }

  /**
   * Drops journal entries up to the current point (called by the session after an action is
   * committed and recorded in history). Rollback can no longer cross this point.
   */
  commit(): void {
    if (this.openTransactions === 0 && this.simulationDepth === 0) {
      this.journal.length = 0;
      this.onCommit?.();
    }
  }

  /** Called after every committed change (network hosts use it to send positions). */
  onCommit: (() => void) | null = null;

  /** Executes fn with the authoritative RNG; the advanced RNG state is written back (journaled). */
  withRng<T>(fn: (rng: Rng) => T): T {
    const rng = new Rng(this.state.rng);
    const result = fn(rng);
    this.set(this.state, "rng", rng.snapshot());
    return result;
  }

  /** Allocates a deterministic runtime ID from a state counter. */
  nextId(counter: keyof GameState["counters"], prefix: string): string {
    const n = this.state.counters[counter] + 1;
    this.set(this.state.counters, counter, n);
    return `${prefix}${n}`;
  }
}
