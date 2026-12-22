/**
 * Study trees (analysis playground): every line tried from a position, as a tree of moves. The
 * first child of a node is its main continuation; the others are variations. Nodes keep comments.
 * The tree only stores action keys and their notation; positions are rebuilt by playing the keys.
 */
export interface StudyNode {
  id: string;
  parent: string | null;
  /** Action key (the rules' identity of the move) and its notation. */
  key: string;
  san: string;
  children: string[];
  comment?: string;
}

export interface StudyData {
  nodes: StudyNode[];
  /** The line shown when the study was saved (node ids from the root's child). */
  current: string[];
}

export const ROOT = "root";

export class StudyTree {
  private nodes = new Map<string, StudyNode>();
  private seq = 0;

  constructor(data?: StudyData) {
    this.nodes.set(ROOT, { id: ROOT, parent: null, key: "", san: "", children: [] });
    if (data) {
      for (const n of data.nodes) this.nodes.set(n.id, { ...n, children: [...n.children] });
      this.seq = Math.max(0, ...data.nodes.map((n) => Number(n.id.replace(/\D/g, "")) || 0));
    }
  }

  get(id: string): StudyNode | undefined {
    return this.nodes.get(id);
  }

  get root(): StudyNode {
    return this.nodes.get(ROOT)!;
  }

  get size(): number {
    return this.nodes.size - 1;
  }

  /** Adds a line of moves from the root (existing moves are followed); returns the node ids. */
  addLine(moves: { key: string; san: string }[]): string[] {
    let at = ROOT;
    const ids: string[] = [];
    for (const m of moves) {
      const node = this.nodes.get(at)!;
      let child = node.children.map((c) => this.nodes.get(c)!).find((c) => c.key === m.key);
      if (!child) {
        child = { id: `n${++this.seq}`, parent: at, key: m.key, san: m.san, children: [] };
        this.nodes.set(child.id, child);
        node.children.push(child.id);
      }
      ids.push(child.id);
      at = child.id;
    }
    return ids;
  }

  /** Node ids from the root to `id` (excluding the root). */
  path(id: string): string[] {
    const out: string[] = [];
    let n = this.nodes.get(id);
    while (n && n.id !== ROOT) {
      out.unshift(n.id);
      n = n.parent ? this.nodes.get(n.parent) : undefined;
    }
    return out;
  }

  keysOf(id: string): string[] {
    return this.path(id).map((x) => this.nodes.get(x)!.key);
  }

  /** The main continuation from `id` (first children) down to the end. */
  mainline(id = ROOT): string[] {
    const out: string[] = [];
    let n = this.nodes.get(id);
    while (n && n.children.length) {
      n = this.nodes.get(n.children[0]!);
      if (n) out.push(n.id);
    }
    return out;
  }

  /** Makes `id` the main continuation of its parent. */
  promote(id: string): void {
    const n = this.nodes.get(id);
    const p = n?.parent ? this.nodes.get(n.parent) : undefined;
    if (!n || !p) return;
    p.children = [id, ...p.children.filter((c) => c !== id)];
  }

  /** Removes a move and everything after it. */
  remove(id: string): void {
    const n = this.nodes.get(id);
    if (!n || id === ROOT) return;
    const p = n.parent ? this.nodes.get(n.parent) : undefined;
    if (p) p.children = p.children.filter((c) => c !== id);
    const drop = (x: string) => {
      const m = this.nodes.get(x);
      if (!m) return;
      for (const c of m.children) drop(c);
      this.nodes.delete(x);
    };
    drop(id);
  }

  comment(id: string, text: string): void {
    const n = this.nodes.get(id);
    if (!n) return;
    if (text.trim()) n.comment = text.trim();
    else delete n.comment;
  }

  /** The deepest node of the tree along `keys` (null: the root). */
  find(keys: string[]): string | null {
    let at = ROOT;
    for (const k of keys) {
      const c = this.nodes.get(at)!.children.find((x) => this.nodes.get(x)!.key === k);
      if (!c) return null;
      at = c;
    }
    return at === ROOT ? null : at;
  }

  toJSON(current: string | null): StudyData {
    return { nodes: [...this.nodes.values()].filter((n) => n.id !== ROOT).concat([this.root]).map((n) => ({ ...n, children: [...n.children] })), current: current ? this.path(current) : [] };
  }
}
