/**
 * Lobby pastimes (spec §28 lobby): small shared games anyone in the lobby can join or leave at any
 * time, independent of readiness and game settings. The host runs them (validation, timing,
 * scores) and pauses them while a game is played. Two are available and can be switched:
 *
 *  - Territory: a 12×12 grid; paint cells next to your colour (others' too); ★ paints a 3×3 burst
 *    (stars caught in a burst burst too). Biggest territory after the round wins.
 *  - Knight rush: one knight each on a chess board; jump (knight moves) onto coins; landing on
 *    another knight sends it home and steals a coin. Most coins after the round wins.
 */

export type ActivityKind = "territory" | "knights";
export const ACTIVITY_KINDS: { kind: ActivityKind; name: string; icon: string }[] = [
  { kind: "knights", name: "Knight rush", icon: "♞" },
  { kind: "territory", name: "Territory", icon: "▦" },
];

export const ACTIVITY = { size: 12, boardSize: 8, roundMs: 60_000, breakMs: 6_000, cooldownMs: 120, stars: 3, coins: 3, maxPlayers: 16 } as const;
/**
 * Host-side pace limit: at most this many moves per player per second. A rate (not a gap between
 * arrivals) so moves that the network delivers bunched together are never refused.
 */
const HOST_MOVES_PER_SECOND = 10;

export interface ActivityPlayer {
  id: string;
  name: string;
  color: string;
  score: number;
}

/** What every participant sees. */
export interface ActivityView {
  kind: ActivityKind;
  players: ActivityPlayer[];
  phase: "idle" | "playing" | "break" | "paused";
  /** Time left in the round or break (ms) when the view was made. */
  remainingMs: number;
  round: number;
  /** Winner names of the last round. */
  lastWinners: string[];
  /** Territory: cells row by row, "." empty or "a".."p" player index. */
  grid?: string;
  /** Territory: star cells. Knight rush: coin squares. */
  stars: number[];
  /** Territory: last painted cell per player index. */
  last?: number[];
  /** Knight rush: square of each player's knight (by player id). */
  knights?: Record<string, number>;
  /**
   * Per player id: sequence number of the last move the host has handled (applied or refused).
   * Lets a device drop exactly the predictions the host has answered, in order.
   */
  acks?: Record<string, number>;
  /** Local receipt time (set by the receiving device; not sent). */
  at?: number;
}

export type ActivityOp = { op: "join" } | { op: "leave" } | { op: "paint"; cell: number; seq?: number } | { op: "switch"; kind: ActivityKind };

export function activityOpOk(o: unknown): o is ActivityOp {
  if (!o || typeof o !== "object") return false;
  const x = o as { op?: unknown; cell?: unknown; kind?: unknown; seq?: unknown };
  const seqOk = x.seq === undefined || (Number.isSafeInteger(x.seq) && (x.seq as number) >= 0);
  return x.op === "join" || x.op === "leave" || (x.op === "paint" && seqOk && Number.isInteger(x.cell) && (x.cell as number) >= 0 && (x.cell as number) < ACTIVITY.size * ACTIVITY.size) || (x.op === "switch" && ACTIVITY_KINDS.some((k) => k.kind === x.kind));
}

const COLORS = ["#e8590c", "#1c7ed6", "#2f9e44", "#ae3ec9", "#f08c00", "#0c8599", "#e03131", "#5f3dc4", "#66a80f", "#c2255c", "#1971c2", "#d9480f", "#087f5b", "#9c36b5", "#f59f00", "#495057"];
const KNIGHT_JUMPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const;

/** Squares a knight on `cell` can jump to on an n×n board. */
export function knightTargets(cell: number, n: number = ACTIVITY.boardSize): number[] {
  const x = cell % n, y = Math.floor(cell / n);
  return KNIGHT_JUMPS.map(([dx, dy]) => [x + dx, y + dy] as const).filter(([a, b]) => a >= 0 && b >= 0 && a < n && b < n).map(([a, b]) => b * n + a);
}

/** Cells a Territory player may paint (also used by guests to predict their own moves). */
export function territoryTargets(grid: string, letter: string, n: number = ACTIVITY.size): Set<number> {
  const out = new Set<number>();
  const has = grid.includes(letter);
  for (let k = 0; k < grid.length; k++) {
    if (grid[k] === letter) continue;
    const x = k % n, y = Math.floor(k / n);
    const adj = (x > 0 && grid[k - 1] === letter) || (x < n - 1 && grid[k + 1] === letter) || (y > 0 && grid[k - n] === letter) || (y < n - 1 && grid[k + n] === letter);
    if (adj || (!has && grid[k] === ".")) out.add(k);
  }
  return out;
}

/** Cells painted by a Territory move: the cell, plus bursts of every star reached (chains). */
export function territoryPaint(cell: number, stars: number[], n: number = ACTIVITY.size): { cells: number[]; starsHit: number[] } {
  const cells = new Set<number>([cell]);
  const starsHit: number[] = [];
  const queue = stars.includes(cell) ? [cell] : [];
  while (queue.length) {
    const s = queue.shift()!;
    if (starsHit.includes(s)) continue;
    starsHit.push(s);
    const x = s % n, y = Math.floor(s / n);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const k = ny * n + nx;
        cells.add(k);
        if (stars.includes(k) && !starsHit.includes(k)) queue.push(k);
      }
  }
  return { cells: [...cells], starsHit };
}

export class LobbyActivities {
  kind: ActivityKind = "knights";
  private grid: string[] = [];
  private stars: number[] = [];
  private knights = new Map<string, number>();
  private players: ActivityPlayer[] = [];
  private recentMoves = new Map<string, number[]>();
  private acks = new Map<string, number>();
  private last: number[] = [];
  phase: ActivityView["phase"] = "idle";
  private phaseEndsAt = 0;
  private pausedLeft = 0;
  private round = 0;
  private lastWinners: string[] = [];
  private seed: number;

  constructor(private readonly now: () => number, seed = 1) {
    this.seed = seed >>> 0 || 1;
    this.clearBoard();
  }

  private rand(n: number): number {
    this.seed ^= this.seed << 13;
    this.seed ^= this.seed >>> 17;
    this.seed ^= this.seed << 5;
    return (this.seed >>> 0) % Math.max(1, n);
  }
  private get cells(): number {
    return this.kind === "territory" ? ACTIVITY.size * ACTIVITY.size : ACTIVITY.boardSize * ACTIVITY.boardSize;
  }
  private clearBoard(): void {
    this.grid = Array(ACTIVITY.size * ACTIVITY.size).fill(".");
    this.stars = [];
    this.knights.clear();
    this.last = [];
  }

  view(): ActivityView {
    this.advance();
    const remaining = this.phase === "paused" ? this.pausedLeft : this.phase === "idle" ? 0 : Math.max(0, this.phaseEndsAt - this.now());
    const base = { kind: this.kind, players: this.players.map((p) => ({ ...p })), phase: this.phase, remainingMs: Math.round(remaining), round: this.round, lastWinners: [...this.lastWinners], stars: [...this.stars], acks: Object.fromEntries(this.acks) };
    return this.kind === "territory" ? { ...base, grid: this.grid.join(""), last: [...this.last] } : { ...base, knights: Object.fromEntries(this.knights) };
  }

  /** Applies a participant's request; returns whether anything changed. `mayRule` = host (may switch any time). */
  apply(id: string, name: string, op: ActivityOp, mayRule = false): boolean {
    this.advance();
    if (op.op === "join") return this.join(id, name);
    if (op.op === "leave") return this.leave(id);
    if (op.op === "paint") {
      const changed = this.kind === "territory" ? this.paint(id, op.cell) : this.jump(id, op.cell);
      // An answered move (applied or refused) is acknowledged so the mover stops predicting it.
      if (op.seq === undefined || !this.players.some((p) => p.id === id)) return changed;
      this.acks.set(id, op.seq);
      return true;
    }
    if (op.op === "switch") return this.switchTo(op.kind, mayRule);
    return false;
  }

  /** Another pastime (anyone between rounds; the host at any time). Players stay in. */
  switchTo(kind: ActivityKind, force = false): boolean {
    if (kind === this.kind || !ACTIVITY_KINDS.some((k) => k.kind === kind)) return false;
    if (!force && this.phase === "playing") return false;
    this.kind = kind;
    this.lastWinners = [];
    this.round = 0;
    if (this.phase === "paused") {
      this.clearBoard();
      this.pausedLeft = ACTIVITY.roundMs;
      return true;
    }
    this.newRound();
    return true;
  }

  rename(id: string, name: string): void {
    const p = this.players.find((x) => x.id === id);
    if (p) p.name = name;
  }

  /** Pauses (a game started) or resumes the pastime. */
  setPaused(paused: boolean): void {
    this.advance();
    if (paused && this.phase !== "paused" && this.phase !== "idle") {
      this.pausedLeft = Math.max(0, this.phaseEndsAt - this.now());
      this.phase = "paused";
    } else if (!paused && this.phase === "paused") {
      this.phase = this.players.length ? "playing" : "idle";
      this.phaseEndsAt = this.now() + Math.max(5_000, this.pausedLeft);
    }
  }

  /** Moves between rounds when time is up. Returns whether the phase changed. */
  advance(): boolean {
    if (this.phase === "paused" || this.phase === "idle") return false;
    if (this.now() < this.phaseEndsAt) return false;
    if (this.phase === "playing") {
      const best = Math.max(0, ...this.players.map((p) => p.score));
      this.lastWinners = best > 0 ? this.players.filter((p) => p.score === best).map((p) => p.name) : [];
      this.phase = "break";
      this.phaseEndsAt = this.now() + ACTIVITY.breakMs;
    } else this.newRound();
    return true;
  }

  private newRound(): void {
    this.round++;
    this.clearBoard();
    for (const p of this.players) p.score = 0;
    this.players.forEach((p, i) => this.spawn(p.id, i));
    this.refill();
    this.phase = this.players.length ? "playing" : "idle";
    this.phaseEndsAt = this.now() + ACTIVITY.roundMs;
  }

  private join(id: string, name: string): boolean {
    if (this.players.some((p) => p.id === id) || this.players.length >= ACTIVITY.maxPlayers) return false;
    const used = new Set(this.players.map((p) => p.color));
    this.players.push({ id, name, color: COLORS.find((c) => !used.has(c)) ?? "#888", score: 0 });
    if (this.phase === "idle") this.newRound();
    else this.spawn(id, this.players.length - 1);
    return true;
  }

  private leave(id: string): boolean {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return false;
    const ch = String.fromCharCode(97 + i);
    this.players.splice(i, 1);
    this.knights.delete(id);
    this.acks.delete(id);
    // Re-letter the grid for the remaining players.
    this.grid = this.grid.map((c) => (c === ch ? "." : c > ch && c !== "." ? String.fromCharCode(c.charCodeAt(0) - 1) : c));
    this.last.splice(i, 1);
    if (!this.players.length) this.phase = "idle";
    if (this.kind === "territory") this.rescore();
    return true;
  }

  private free(): number[] {
    const taken = new Set([...this.stars, ...this.knights.values()]);
    const out: number[] = [];
    for (let k = 0; k < this.cells; k++) if (!taken.has(k) && (this.kind !== "territory" || this.grid[k] === ".")) out.push(k);
    return out;
  }

  private spawn(id: string, i: number): void {
    const free = this.free();
    if (!free.length) return;
    const k = free[this.rand(free.length)]!;
    if (this.kind === "territory") {
      this.grid[k] = String.fromCharCode(97 + i);
      this.last[i] = k;
      this.rescore();
    } else this.knights.set(id, k);
  }

  private cooled(id: string): boolean {
    const t = this.now();
    const recent = (this.recentMoves.get(id) ?? []).filter((x) => t - x < 1000);
    if (recent.length >= HOST_MOVES_PER_SECOND) return false;
    recent.push(t);
    this.recentMoves.set(id, recent);
    return true;
  }

  private paint(id: string, cell: number): boolean {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0 || this.phase !== "playing" || !Number.isInteger(cell) || cell < 0 || cell >= this.grid.length) return false;
    const ch = String.fromCharCode(97 + i);
    if (!territoryTargets(this.grid.join(""), ch).has(cell) || !this.cooled(id)) return false;
    const { cells, starsHit } = territoryPaint(cell, this.stars);
    for (const k of cells) this.grid[k] = ch;
    this.last[i] = cell;
    // Every star in a burst is used up (and replaced elsewhere).
    if (starsHit.length) {
      this.stars = this.stars.filter((s) => !starsHit.includes(s));
      this.refill();
    }
    this.rescore();
    return true;
  }

  private jump(id: string, cell: number): boolean {
    const from = this.knights.get(id);
    const me = this.players.find((p) => p.id === id);
    if (from === undefined || !me || this.phase !== "playing" || !knightTargets(from).includes(cell) || !this.cooled(id)) return false;
    // Landing on another knight sends it home and takes one of its coins.
    for (const [other, at] of this.knights) {
      if (other === id || at !== cell) continue;
      const victim = this.players.find((p) => p.id === other);
      if (victim && victim.score > 0) {
        victim.score--;
        me.score++;
      }
      const free = this.free().filter((k) => k !== cell);
      this.knights.set(other, free[this.rand(free.length)] ?? from);
    }
    this.knights.set(id, cell);
    const c = this.stars.indexOf(cell);
    if (c >= 0) {
      this.stars.splice(c, 1);
      me.score++;
      this.refill();
    }
    return true;
  }

  private refill(): void {
    const want = this.kind === "territory" ? ACTIVITY.stars : ACTIVITY.coins;
    let guard = 0;
    while (this.stars.length < want && guard++ < 300) {
      const k = this.rand(this.cells);
      const bad = this.kind === "territory" ? this.grid[k] !== "." || this.stars.some((s) => Math.abs((s % ACTIVITY.size) - (k % ACTIVITY.size)) <= 1 && Math.abs(Math.floor(s / ACTIVITY.size) - Math.floor(k / ACTIVITY.size)) <= 1) : [...this.knights.values()].includes(k) || this.stars.includes(k);
      if (!bad) this.stars.push(k);
    }
  }

  private rescore(): void {
    this.players.forEach((p, i) => (p.score = this.grid.filter((c) => c === String.fromCharCode(97 + i)).length));
  }

  /** State for a new host after a host change. */
  export(): ActivityView {
    const v = this.view();
    delete v.at;
    return v;
  }
  import(s: ActivityView): void {
    this.kind = s.kind ?? "territory";
    this.clearBoard();
    if (s.grid) this.grid = [...s.grid];
    this.stars = [...(s.stars ?? [])];
    this.knights = new Map(Object.entries(s.knights ?? {}));
    this.acks = new Map(Object.entries(s.acks ?? {}));
    this.players = s.players.map((p) => ({ ...p }));
    this.round = s.round;
    this.lastWinners = [...s.lastWinners];
    this.last = [...(s.last ?? [])];
    this.phase = s.phase;
    this.pausedLeft = s.remainingMs;
    this.phaseEndsAt = this.now() + s.remainingMs;
  }
}
