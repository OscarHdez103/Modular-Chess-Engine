/**
 * Opening explorer data (2026-12-22): the opening books of a game as a tree of moves — names of
 * openings and variations, book continuations with their book weights, where a game leaves the
 * book, and search by name. Books are opening_book definitions (any gamemode with SAN notation);
 * nothing here is invented: weights are the book's own, and "ideas" only appear when a book line
 * carries them.
 */
import type { JsonObject } from "../core/json.js";

const bare = (san: string) => san.replace(/[+#!?]+$/, "");

export interface OpeningNode {
  san: string;
  /** Sum of the weights of the book lines through this node. */
  weight: number;
  /** Name of a line that ends here (the most specific name), if any. */
  name: string | null;
  /** Names of all lines through this node (for the common name of a branch). */
  names: string[];
  ideas: string[];
  eco: string | null;
  children: Map<string, OpeningNode>;
  /** Book ids the node comes from. */
  books: Set<string>;
}

export interface Continuation {
  san: string;
  weight: number;
  /** Share of the book weight from this position (0–1). */
  share: number;
  name: string | null;
  /** Leads to more book moves. */
  more: boolean;
}

const node = (san: string): OpeningNode => ({ san, weight: 0, name: null, names: [], ideas: [], eco: null, children: new Map(), books: new Set() });

/** Common leading part of opening names ("Ruy Lopez, Closed" + "Ruy Lopez, Berlin" → "Ruy Lopez"). */
function commonName(names: string[]): string | null {
  if (!names.length) return null;
  const split = names.map((n) => n.split(/\s*[,:]\s*/));
  const out: string[] = [];
  for (let i = 0; ; i++) {
    const part = split[0]![i];
    if (part === undefined || !split.every((s) => s[i] === part)) break;
    out.push(part);
  }
  return out.length ? out.join(", ") : null;
}

export class OpeningTree {
  readonly root = node("");
  readonly lines: { moves: string[]; name: string | null; book: string; ideas?: string; eco?: string }[] = [];

  static fromBooks(books: JsonObject[]): OpeningTree {
    const t = new OpeningTree();
    for (const b of books) {
      const bookId = String(b.id ?? b.name ?? "book");
      for (const l of (b.lines ?? []) as { moves: string; weight?: number; name?: string; ideas?: string; eco?: string }[]) {
        const moves = l.moves.trim().split(/\s+/).map(bare).filter(Boolean);
        if (!moves.length) continue;
        const w = l.weight ?? 1;
        t.lines.push({ moves, name: l.name ?? null, book: bookId, ...(l.ideas ? { ideas: l.ideas } : {}), ...(l.eco ? { eco: l.eco } : {}) });
        let at = t.root;
        at.weight += w;
        for (const m of moves) {
          let c = at.children.get(m);
          if (!c) at.children.set(m, (c = node(m)));
          c.weight += w;
          c.books.add(bookId);
          if (l.name) c.names.push(l.name);
          at = c;
        }
        if (l.name && (!at.name || at.name.length > l.name.length)) at.name = l.name;
        if (l.ideas && !at.ideas.includes(l.ideas)) at.ideas.push(l.ideas);
        if (l.eco) at.eco = l.eco;
      }
    }
    return t;
  }

  get empty(): boolean {
    return this.root.children.size === 0;
  }

  /** The node reached by `history` (SAN), or null when the game left the book. */
  at(history: string[]): OpeningNode | null {
    let n: OpeningNode | undefined = this.root;
    for (const m of history) {
      n = n.children.get(bare(m));
      if (!n) return null;
    }
    return n;
  }

  /** Number of leading moves of `history` that are book moves. */
  bookPlies(history: string[]): number {
    let n: OpeningNode | undefined = this.root;
    let k = 0;
    for (const m of history) {
      n = n.children.get(bare(m));
      if (!n) break;
      k++;
    }
    return k;
  }

  /** The opening's name at the deepest book position of `history` (most specific name known). */
  nameAt(history: string[]): { name: string | null; plies: number; eco: string | null } {
    let n: OpeningNode | undefined = this.root;
    let name: string | null = null;
    let eco: string | null = null;
    let k = 0;
    for (const m of history) {
      n = n.children.get(bare(m));
      if (!n) break;
      k++;
      const here = n.name ?? commonName(n.names);
      if (here) name = here;
      if (n.eco) eco = n.eco;
    }
    return { name, plies: k, eco };
  }

  /** Book moves from the position after `history`, most played first. */
  continuations(history: string[]): Continuation[] {
    const n = this.at(history);
    if (!n) return [];
    const total = [...n.children.values()].reduce((s, c) => s + c.weight, 0) || 1;
    return [...n.children.values()]
      .map((c) => ({ san: c.san, weight: c.weight, share: c.weight / total, name: c.name ?? commonName(c.names), more: c.children.size > 0 }))
      .sort((a, b) => b.weight - a.weight || a.san.localeCompare(b.san));
  }

  /** Opening lines whose name contains `q` (case-insensitive), shortest first, one per name. */
  search(q: string, limit = 30): { name: string; moves: string[] }[] {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const seen = new Map<string, string[]>();
    for (const l of this.lines) {
      if (!l.name || !l.name.toLowerCase().includes(s)) continue;
      const prev = seen.get(l.name);
      if (!prev || prev.length > l.moves.length) seen.set(l.name, l.moves);
    }
    return [...seen].map(([name, moves]) => ({ name, moves })).sort((a, b) => a.moves.length - b.moves.length || a.name.localeCompare(b.name)).slice(0, limit);
  }
}
