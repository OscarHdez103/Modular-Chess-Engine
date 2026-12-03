/**
 * Player orientation and coordinate frames (spec §8 "coordinate reference frame", "movement
 * dependent on player orientation"). A relative vector [right, forward] maps to the absolute
 * vector right·R + forward·F where R and F are the player's right and forward vectors.
 */
import type { Vec } from "./topology.js";

export interface Orientation {
  forward: Vec;
  right: Vec;
}

export const ORIENTATION_PRESETS: Record<string, Orientation> = {
  north: { forward: [0, 1], right: [1, 0] },
  south: { forward: [0, -1], right: [-1, 0] },
  east: { forward: [1, 0], right: [0, -1] },
  west: { forward: [-1, 0], right: [0, 1] },
};

export function resolveOrientation(o: string | Orientation): Orientation {
  if (typeof o === "string") {
    const p = ORIENTATION_PRESETS[o];
    if (!p) throw new Error(`Unknown orientation preset "${o}"`);
    return { forward: [...p.forward] as Vec, right: [...p.right] as Vec };
  }
  return { forward: [...o.forward] as Vec, right: [...o.right] as Vec };
}

export function toAbsolute(v: Vec, o: Orientation): Vec {
  return [v[0] * o.right[0] + v[1] * o.forward[0], v[0] * o.right[1] + v[1] * o.forward[1]];
}

export type Symmetry = "none" | "mirror" | "rotate4" | "rotate8";

/**
 * Expands vectors by symmetry, de-duplicated, order-preserving.
 *  - mirror:  (x, y), (-x, y)           (left/right mirror in the movement frame)
 *  - rotate4: the four 90° rotations
 *  - rotate8: rotate4 of (x, y) and of its mirror (e.g. all 8 knight jumps from [1, 2])
 */
export function expandSymmetry(vectors: Vec[], symmetry: Symmetry = "none"): Vec[] {
  const out: Vec[] = [];
  const seen = new Set<string>();
  const add = (v: Vec) => {
    const k = `${v[0]},${v[1]}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(v);
    }
  };
  const rot = ([x, y]: Vec): Vec[] => [[x, y], [-y, x], [-x, -y], [y, -x]];
  for (const v of vectors) {
    switch (symmetry) {
      case "none":
        add(v);
        break;
      case "mirror":
        add(v);
        add([-v[0], v[1]]);
        break;
      case "rotate4":
        rot(v).forEach(add);
        break;
      case "rotate8":
        rot(v).forEach(add);
        rot([-v[0], v[1]]).forEach(add);
        break;
    }
  }
  return out.map(([x, y]) => [x + 0, y + 0] as Vec); // normalise -0
}
