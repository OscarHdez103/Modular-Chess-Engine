/**
 * Turns pictures of a piece into a recolourable piece shape (definition kind glyph), the way the
 * built-in shapes work: a drawing for light colours and one for dark colours, with colour slots
 * {B} (body, the player's fill), {L} (outline) and {D} (inner lines on dark pieces).
 *
 * Pure: works on RGBA rasters (decoding pictures is the caller's job), so it runs in tests too.
 *
 *  1. What belongs to the piece: transparency, or — for pictures without it — everything not
 *     connected to the border through background-coloured pixels.
 *  2. Body and lines: the piece's pixels split by brightness (automatic threshold unless given);
 *     the larger group is the body, the other the lines.
 *  3. Vectorised outlines of each group (pixel edges → loops → simplified, smoothed curves), placed
 *     in the 45×45 box the built-in shapes use: the whole picture maps onto the box (keeping its
 *     framing), or the piece is enlarged to fill it (`fit`).
 *  4. Light drawing: body in {B} with an {L} outline, lines in {L}. Dark drawing (from the dark
 *     picture, or derived from the one picture): body in {B}, lines on the piece's edge in {L},
 *     inner lines in {D} — so a dark body keeps visible details, like the built-in dark pieces.
 */

export interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row by row. */
  data: Uint8Array | Uint8ClampedArray;
}

export interface TraceOptions {
  /** 0 = smoothest curves, 1 = follow every pixel. Default 0.5. */
  detail?: number;
  /** Brightness (0–1) splitting body from lines; absent = automatic (Otsu). */
  threshold?: number;
  /**
   * Enlarge the piece to fill the box (longest side 38 of 45). Default false: the picture's own
   * framing is kept (the whole picture maps onto the box), so a set of pictures drawn at the same
   * scale keeps its relative sizes — a pawn stays smaller than a king.
   */
  fit?: boolean;
}

export interface TracedShape {
  viewBox: string;
  light: string;
  dark: string;
}

const BOX = 45;
const FIT = 38; // the piece's longest side, in box units (the built-in shapes span about 37–38)

export function traceGlyph(light: Raster, dark?: Raster | null, opts: TraceOptions = {}): TracedShape {
  const a = analyse(light, opts);
  if (!a.pixels) throw new Error("The picture has no visible piece (is it empty or a single colour?).");
  const lightSvg = drawing(a, "light", opts);
  let darkSvg: string;
  if (dark) {
    const b = analyse(dark, opts);
    if (!b.pixels) throw new Error("The dark picture has no visible piece.");
    darkSvg = drawing(b, "dark", opts);
  } else darkSvg = drawing(a, "dark", opts);
  return { viewBox: `0 0 ${BOX} ${BOX}`, light: lightSvg, dark: darkSvg };
}

interface Analysis {
  w: number;
  h: number;
  /** Pixel belongs to the piece. */
  piece: Uint8Array;
  /** Pixel is a line (the minority brightness group). */
  line: Uint8Array;
  /** Line pixel on the piece's edge (within 2 px of the outside). */
  edge: Uint8Array;
  pixels: number;
  /** Lines are lighter than the body (a dark picture). */
  lightLines: boolean;
  /** Share of the piece's border already drawn as a line (the picture has its own outline). */
  outlined: number;
  bbox: [number, number, number, number];
}

const lum = (d: Raster["data"], i: number) => (0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) / 255;

function analyse(img: Raster, opts: TraceOptions): Analysis {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const piece = new Uint8Array(n);
  let translucent = 0;
  for (let i = 0; i < n; i++) if (d[i * 4 + 3]! < 200) translucent++;
  if (translucent > n * 0.01) {
    for (let i = 0; i < n; i++) piece[i] = d[i * 4 + 3]! >= 128 ? 1 : 0;
  } else {
    // No transparency: the background is what touches the border with the border's colour.
    const border: number[] = [];
    for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
    const med = (k: number) => {
      const v = border.map((p) => d[p * 4 + k]!).sort((x, y) => x - y);
      return v[v.length >> 1]!;
    };
    const bg = [med(0), med(1), med(2)];
    const near = (p: number) => Math.abs(d[p * 4]! - bg[0]!) + Math.abs(d[p * 4 + 1]! - bg[1]!) + Math.abs(d[p * 4 + 2]! - bg[2]!) < 60;
    const outside = new Uint8Array(n);
    const stack = border.filter(near);
    for (const p of stack) outside[p] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && !outside[q] && near(q)) {
          outside[q] = 1;
          stack.push(q);
        }
      }
    }
    for (let i = 0; i < n; i++) piece[i] = outside[i] ? 0 : 1;
  }
  // Brightness split of the piece's pixels.
  const hist = new Array<number>(256).fill(0);
  let pixels = 0;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < n; i++) {
    if (!piece[i]) continue;
    pixels++;
    hist[Math.round(lum(d, i * 4) * 255)]!++;
    const x = i % w, y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const t = opts.threshold !== undefined ? opts.threshold * 255 : otsu(hist, pixels);
  let darkCount = 0;
  for (let i = 0; i < n; i++) if (piece[i] && lum(d, i * 4) * 255 < t) darkCount++;
  const lightLines = darkCount > pixels / 2; // mostly dark: the body is dark, the lines light
  const line = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (piece[i]) line[i] = (lum(d, i * 4) * 255 < t) !== lightLines ? 1 : 0;
  // Lines on the edge: within 2 px of a pixel outside the piece.
  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!line[i]) continue;
    const x = i % w, y = (i - x) / w;
    search: for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || !piece[yy * w + xx]) {
          edge[i] = 1;
          break search;
        }
      }
    }
  }
  let border = 0, lined = 0;
  for (let i = 0; i < n; i++) {
    if (!piece[i]) continue;
    const x = i % w, y = (i - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !piece[i - 1] || !piece[i + 1] || !piece[i - w] || !piece[i + w]) {
      border++;
      if (line[i]) lined++;
    }
  }
  return { w, h, piece, line, edge, pixels, lightLines, outlined: border ? lined / border : 0, bbox: [x0, y0, x1 + 1, y1 + 1] };
}

/** Otsu's threshold on a 256-bin histogram. */
function otsu(hist: number[], total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i]!;
  let sumB = 0, wB = 0, best = 0, at = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]!;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i]!;
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      at = i + 0.5;
    }
  }
  return at;
}

function drawing(a: Analysis, tone: "light" | "dark", opts: TraceOptions): string {
  const [x0, y0, x1, y1] = opts.fit ? a.bbox : [0, 0, a.w, a.h];
  const s = (opts.fit ? FIT : BOX) / Math.max(x1 - x0, y1 - y0);
  const ox = (BOX - (x1 - x0) * s) / 2 - x0 * s;
  const oy = (BOX - (y1 - y0) * s) / 2 - y0 * s;
  const eps = 0.2 + (1 - Math.min(1, Math.max(0, opts.detail ?? 0.5))) * 0.7;
  const path = (mask: Uint8Array) => toPath(contours(mask, a.w, a.h), eps, s, ox, oy);
  const body = path(a.piece);
  // Pictures with their own outline only get a hairline (sealing the edge); others get an outline.
  const sw = a.outlined > 0.6 ? 0.4 : 1.2;
  const parts = [`<path d="${body}" fill="{B}" stroke="{L}" stroke-width="${sw}" stroke-linejoin="round"/>`];
  if (tone === "light") {
    const lines = path(a.line);
    if (lines) parts.push(`<path d="${lines}" fill="{L}"/>`);
  } else {
    const inner = a.line.map((v, i) => (v && !a.edge[i] ? 1 : 0));
    const outer = a.line.map((v, i) => (v && a.edge[i] ? 1 : 0));
    const o = path(outer);
    const d = path(inner);
    if (o) parts.push(`<path d="${o}" fill="${a.lightLines ? "{D}" : "{L}"}"/>`);
    if (d) parts.push(`<path d="${d}" fill="{D}"/>`);
  }
  return `<g fill-rule="evenodd">${parts.join("")}</g>`;
}

/** Closed loops along pixel edges of a mask (vertex coordinates on the pixel grid). */
export function contours(mask: Uint8Array, w: number, h: number): [number, number][][] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  // Directed edges with the inside on the right (clockwise in screen coordinates).
  const out = new Map<number, number[]>();
  const W = w + 1;
  const add = (ax: number, ay: number, bx: number, by: number) => {
    const k = ay * W + ax;
    const list = out.get(k);
    const v = by * W + bx;
    if (list) list.push(v);
    else out.set(k, [v]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const loops: [number, number][][] = [];
  for (const [start, targets] of out) {
    while (targets.length) {
      const loop: [number, number][] = [];
      let from = start;
      let to = targets.pop()!;
      let px = from % W, py = (from - px) / W;
      loop.push([px, py]);
      for (let guard = 0; guard < 4 * (w + 1) * (h + 1) && to !== start; guard++) {
        const tx = to % W, ty = (to - tx) / W;
        loop.push([tx, ty]);
        const next = out.get(to);
        if (!next?.length) break;
        // Where two loops touch at a corner, turn right (keeps diagonal neighbours apart).
        let pick = next.length - 1;
        if (next.length > 1) {
          const dx = tx - px, dy = ty - py;
          const rx = -dy, ry = dx; // right-hand turn in screen coordinates
          const i = next.findIndex((v) => {
            const vx = v % W, vy = (v - vx) / W;
            return vx - tx === rx && vy - ty === ry;
          });
          if (i >= 0) pick = i;
        }
        from = to;
        to = next.splice(pick, 1)[0]!;
        px = tx;
        py = ty;
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

function simplify(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 4) return pts;
  // Split the closed loop at the point farthest from the first one, simplify both halves.
  let far = 0, fd = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i]![0] - pts[0]![0]) ** 2 + (pts[i]![1] - pts[0]![1]) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = rdp(pts.slice(0, far + 1), eps);
  const b = rdp([...pts.slice(far), pts[0]!], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function rdp(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0]!, [bx, by] = pts[pts.length - 1]!;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i]!;
    const d = Math.abs((by - ay) * px - (bx - ax) * py + bx * ay - by * ax) / len;
    if (d > max) {
      max = d;
      idx = i;
    }
  }
  if (max <= eps) return [pts[0]!, pts[pts.length - 1]!];
  const left = rdp(pts.slice(0, idx + 1), eps);
  return [...left.slice(0, -1), ...rdp(pts.slice(idx), eps)];
}

/**
 * Closed curves scaled into the box: gentle bends become smooth quadratic curves (through edge
 * midpoints), sharp corners stay sharp, so both round and angular pieces keep their look.
 */
function toPath(loops: [number, number][][], eps: number, s: number, ox: number, oy: number): string {
  const f = (v: number) => (Math.round(v * 100) / 100).toString();
  const out: string[] = [];
  for (const raw of loops) {
    // Small loops (thin gaps, dots) keep their points; collinear ones are dropped either way.
    const perimeter = raw.length;
    const base = perimeter < 40 ? dropCollinear(raw) : simplify(raw, eps);
    const p = base.map(([x, y]) => [x * s + ox, y * s + oy] as [number, number]);
    if (p.length < 3) continue;
    const n = p.length;
    const mid = (i: number): [number, number] => {
      const a = p[((i % n) + n) % n]!, b = p[(((i + 1) % n) + n) % n]!;
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    };
    const sharp = (i: number) => {
      const a = p[(i - 1 + n) % n]!, b = p[i % n]!, c = p[(i + 1) % n]!;
      const v1x = a[0] - b[0], v1y = a[1] - b[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
      const cos = (v1x * v2x + v1y * v2y) / ((Math.hypot(v1x, v1y) || 1) * (Math.hypot(v2x, v2y) || 1));
      return cos > -0.55; // the bend is sharper than about 123°
    };
    const m0 = mid(0);
    let d = `M${f(m0[0])} ${f(m0[1])}`;
    for (let i = 1; i <= n; i++) {
      const c = p[i % n]!, m = mid(i);
      d += sharp(i) ? `L${f(c[0])} ${f(c[1])}L${f(m[0])} ${f(m[1])}` : `Q${f(c[0])} ${f(c[1])} ${f(m[0])} ${f(m[1])}`;
    }
    out.push(`${d}Z`);
  }
  return out.join("");
}

function dropCollinear(pts: [number, number][]): [number, number][] {
  const n = pts.length;
  return pts.filter((b, i) => {
    const a = pts[(i - 1 + n) % n]!, c = pts[(i + 1) % n]!;
    return (b[0] - a[0]) * (c[1] - b[1]) !== (b[1] - a[1]) * (c[0] - b[0]);
  });
}
