/**
 * Drawing of content-defined visuals (showVisual, effect visuals) and of fog of war. Board-space
 * visuals (particles, highlights, projectiles, images, floating text, ripples, fog) are SVG drawn
 * inside the board so they rotate with it; pop-ups and coin flips are HTML cards over the board.
 * Everything here only shows committed outcomes: the controller filters what the viewer may see.
 */
import { useEffect, useState, type CSSProperties } from "react";
import type { ActiveVisual, VisualData } from "./controller.js";

const S = 100;
/** Small deterministic pseudo-random numbers (same particles on every render of one visual). */
const rand = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

export type VisualMode = "full" | "calm" | "off";

interface BoardVisualProps {
  visuals: ActiveVisual[];
  center(id: string): [number, number];
  asset(id: string | undefined): string | null;
  mode: VisualMode;
}

const dur = (d: VisualData) => Math.max(50, Number(d.durationMs ?? 900));
const delay = (d: VisualData) => Math.max(0, Number(d.delayMs ?? 0));
const anim = (name: string, d: VisualData, extra = ""): CSSProperties => ({ animation: `${name} ${dur(d)}ms ${extra || "ease-out"} ${delay(d)}ms both` });
const colorsOf = (d: VisualData): string[] => (Array.isArray(d.colors) && d.colors.length ? (d.colors as string[]) : [String(d.color ?? "#ffb300")]);

/** Visuals drawn in board coordinates (inside the board's rotated group). */
export function BoardVisuals({ visuals, center, asset, mode }: BoardVisualProps) {
  if (mode === "off" || !visuals.length) return null;
  return (
    <g className="board-visuals" pointerEvents="none" data-testid="board-visuals">
      {visuals.map((v) => <OneVisual key={v.id} v={v} center={center} asset={asset} mode={mode} />)}
    </g>
  );
}

function OneVisual({ v, center, asset, mode }: { v: ActiveVisual; center(id: string): [number, number]; asset(id: string | undefined): string | null; mode: VisualMode }) {
  const d = v.data;
  const style = String(d.style ?? "highlight");
  const cells = (d.cells ?? []).filter(Boolean);
  const size = Number(d.size ?? 1) * S;
  const col = colorsOf(d);
  const calm = mode === "calm";
  const tag = { "data-visual": style, "data-visual-cells": cells.join(" ") };
  switch (style) {
    case "burst": {
      if (calm) return <g {...tag}>{cells.map((c) => <Glow key={c} at={center(c)} d={d} color={col[0]!} name="vis-fade" />)}</g>;
      const r = rand(v.id * 7919 + 1);
      const n = Math.min(120, Number(d.count ?? 18));
      const spread = Number(d.spread ?? 1.2) * S;
      return (
        <g {...tag}>
          {cells.map((c) => {
            const [x, y] = center(c);
            return (
              <g key={c} transform={`translate(${x} ${y})`}>
                <circle r={size * 0.42} fill={col[0]} opacity={0.5} style={anim("vis-flash", d)} />
                {Array.from({ length: n }, (_, i) => {
                  const a = (i / n) * Math.PI * 2 + r() * 0.6;
                  const dist = spread * (0.45 + r() * 0.6);
                  const pr = size * (0.05 + r() * 0.07);
                  const c2 = col[Math.floor(r() * col.length)]!;
                  const st = { ...anim("vis-particle", d, "cubic-bezier(.15,.7,.3,1)"), ["--dx" as string]: `${Math.cos(a) * dist}px`, ["--dy" as string]: `${Math.sin(a) * dist}px` } as CSSProperties;
                  return <Particle key={i} shape={String(d.shape ?? "circle")} r={pr} fill={c2} style={st} href={asset(d.asset as string | undefined)} />;
                })}
              </g>
            );
          })}
        </g>
      );
    }
    case "ripple":
      return <g {...tag}>{cells.map((c) => { const [x, y] = center(c); return [0, 1, 2].slice(0, calm ? 1 : 3).map((i) => <circle key={`${c}${i}`} cx={x} cy={y} r={size * 0.45} fill="none" stroke={col[0]} strokeWidth={S * 0.06} style={{ ...anim("vis-ripple", d), animationDelay: `${delay(d) + i * 180}ms`, transformOrigin: `${x}px ${y}px`, ["--spread" as string]: String(Number(d.spread ?? 1.2) * 1.6) } as CSSProperties} />); })}</g>;
    case "projectile": {
      if (!d.from || !d.to) return null;
      const [x1, y1] = center(d.from);
      const [x2, y2] = center(d.to);
      const href = asset(d.asset as string | undefined);
      if (calm) return <g {...tag}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col[0]} strokeWidth={S * 0.08} strokeLinecap="round" style={anim("vis-fade", d)} /></g>;
      const arc = Number(d.arc ?? 0.3) * S;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - arc;
      const path = `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`;
      const st = { offsetPath: `path("${path}")`, offsetRotate: "auto", ...anim("vis-fly", d, "ease-in") } as CSSProperties;
      return (
        <g {...tag} data-visual-from={d.from} data-visual-to={d.to}>
          <path d={path} fill="none" stroke={col[0]} strokeWidth={S * 0.03} strokeDasharray={`${S * 0.08} ${S * 0.08}`} opacity={0.6} style={anim("vis-fade", d)} />
          {href ? <image href={href} x={-size * 0.25} y={-size * 0.25} width={size * 0.5} height={size * 0.5} style={st} /> : <g style={st}><circle r={size * 0.12} fill={col[0]} /><circle r={size * 0.22} fill={col[0]} opacity={0.3} /></g>}
          {/* Impact flash: scaled around the target (an SVG transform's origin is the board's corner otherwise). */}
          <g transform={`translate(${x2} ${y2})`}>
            <circle className="vis-impact" r={size * 0.4} fill={col[0]} opacity={0} style={{ ...anim("vis-flash", d), animationDelay: `${delay(d) + dur(d) * 0.85}ms`, transformOrigin: "0px 0px", transformBox: "view-box" } as CSSProperties} />
          </g>
        </g>
      );
    }
    case "image": {
      const href = asset(d.asset as string | undefined);
      if (!href) return null;
      const a = calm ? "vis-fade" : `vis-${String(d.animation ?? "appear")}`;
      return <g {...tag}>{cells.map((c) => { const [x, y] = center(c); return <image key={c} href={href} x={x - size / 2} y={y - size / 2} width={size} height={size} style={{ ...anim(a, d), transformOrigin: `${x}px ${y}px` }} />; })}</g>;
    }
    case "text":
      return (
        <g {...tag}>
          {cells.map((c) => {
            const [x, y] = center(c);
            return <text key={c} x={x} y={y} textAnchor="middle" dy="0.35em" fontSize={S * 0.32 * Number(d.size ?? 1)} fontWeight={800} fill={col[0]} stroke="#000" strokeWidth={S * 0.02} paintOrder="stroke" style={calm ? anim("vis-fade", d) : anim("vis-rise", d)}>{String(d.text ?? "")}</text>;
          })}
        </g>
      );
    default: // highlight; pop-ups and coin flips highlight their targets on the board too
      return <g {...tag}>{cells.map((c) => <Glow key={c} at={center(c)} d={d} color={col[0]!} name={calm ? "vis-fade" : `vis-${String(d.animation ?? "pulse")}`} square />)}</g>;
  }
}

function Glow({ at: [x, y], d, color, name, square }: { at: [number, number]; d: VisualData; color: string; name: string; square?: boolean }) {
  const st = { ...anim(name, d), transformOrigin: `${x}px ${y}px` } as CSSProperties;
  return square ? (
    <rect x={x - S / 2 + 3} y={y - S / 2 + 3} width={S - 6} height={S - 6} rx={10} fill={color} fillOpacity={0.35} stroke={color} strokeWidth={6} style={st} />
  ) : (
    <circle cx={x} cy={y} r={S * 0.45} fill={color} opacity={0.6} style={st} />
  );
}

function Particle({ shape, r, fill, style, href }: { shape: string; r: number; fill: string; style: CSSProperties; href: string | null }) {
  if (href) return <image href={href} x={-r * 2} y={-r * 2} width={r * 4} height={r * 4} style={style} />;
  if (shape === "square") return <rect x={-r} y={-r} width={r * 2} height={r * 2} fill={fill} style={style} />;
  if (shape === "star") return <path d={`M0 ${-r * 1.6}L${r * 0.47} ${-r * 0.5}L${r * 1.5} ${-r * 0.5}L${r * 0.7} ${r * 0.2}L${r} ${r * 1.4}L0 ${r * 0.7}L${-r} ${r * 1.4}L${-r * 0.7} ${r * 0.2}L${-r * 1.5} ${-r * 0.5}L${-r * 0.47} ${-r * 0.5}Z`} fill={fill} style={style} />;
  if (shape === "spark") return <rect x={-r * 0.3} y={-r * 1.8} width={r * 0.6} height={r * 3.6} rx={r * 0.3} fill={fill} style={style} />;
  return <circle r={r} fill={fill} style={style} />;
}

/** Fog of war: cells this viewer cannot see, covered (drawn only from what the viewer may know). */
export function FogOverlay({ cells, rect, color, opacity, texture }: { cells: string[]; rect(id: string): [number, number]; color?: string; opacity?: number; texture?: string | null }) {
  if (!cells.length) return null;
  const c = color ?? "#8d99a6";
  return (
    <g className="fog" pointerEvents="none" data-testid="fog" data-fog-cells={cells.length}>
      <defs>
        <filter id="fog-noise" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="7" />
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.55 0" />
          <feComposite in2="SourceGraphic" operator="in" />
        </filter>
      </defs>
      {cells.map((id) => {
        const [x, y] = rect(id);
        return (
          <g key={id} data-fog={id}>
            <rect x={x} y={y} width={S} height={S} fill={c} opacity={opacity ?? 0.82} />
            {texture ? <image href={texture} x={x} y={y} width={S} height={S} preserveAspectRatio="xMidYMid slice" opacity={0.7} /> : <rect x={x} y={y} width={S} height={S} fill="#fff" filter="url(#fog-noise)" opacity={0.75} />}
          </g>
        );
      })}
    </g>
  );
}

/** Pop-ups and coin flips over the board (HTML, so text wraps and images keep their size). */
export function VisualCards({ visuals, asset, mode, playerName, onDismiss }: { visuals: ActiveVisual[]; asset(id: string | undefined): string | null; mode: VisualMode; playerName(id: string): string; onDismiss?: (id: number) => void }) {
  const cards = visuals.filter((v) => v.data.style === "popup" || v.data.style === "flip");
  if (mode === "off" || !cards.length) return null;
  // Cards at one position stack (newest last) instead of covering each other; at most 3 per position.
  const groups = (["top", "center", "bottom"] as const).map((pos) => [pos, cards.filter((v) => String(v.data.position ?? "center") === pos).slice(-3)] as const).filter(([, l]) => l.length);
  return (
    <div className="visual-cards" aria-live="polite">
      {groups.map(([pos, list]) => <div key={pos} className={`visual-stack pos-${pos}`}>{list.map((v) => {
        const d = v.data;
        const sticky = d.untilDismissed === true;
        const close = onDismiss ? <button className="visual-x" aria-label="Close" title="Close" onClick={() => onDismiss(v.id)} data-testid="visual-dismiss">✕</button> : null;
        const st = { animationDuration: `${dur(d)}ms`, animationDelay: `${delay(d)}ms`, ["--vis-color" as string]: String(d.color ?? "#2f7fd1") } as CSSProperties;
        if (d.style === "flip") {
          const faces = (Array.isArray(d.faces) && d.faces.length ? d.faces : [{ value: "white", label: "White", color: "#f5f5f5", textColor: "#222" }, { value: "black", label: "Black", color: "#222", textColor: "#f5f5f5" }]) as { value: unknown; label?: string; color?: string; textColor?: string; asset?: string }[];
          const idx = Math.max(0, faces.findIndex((f) => JSON.stringify(f.value) === JSON.stringify(d.result)));
          const face = faces[idx]!;
          const other = faces[(idx + 1) % faces.length]!;
          const faceEl = (f: typeof face, cls: string) => (
            <div className={`coin-face ${cls}`} style={{ background: f.color ?? "#ddd", color: f.textColor ?? "#111" }}>
              {f.asset && asset(f.asset) ? <img src={asset(f.asset)!} alt="" /> : null}
              <span>{f.label ?? String(f.value ?? "")}</span>
            </div>
          );
          return (
            <div key={v.id} className={`visual-card flip${mode === "calm" ? " calm" : ""}${sticky ? " sticky" : ""}`} style={st} data-testid="visual-flip" data-result={String(face.label ?? face.value)} data-duration={dur(d)} role="status">
              {close}
              {d.title ? <div className="visual-title">{d.title}</div> : null}
              <div className="coin" style={{ animationDuration: `${Math.round(dur(d) * 0.6)}ms`, animationDelay: `${delay(d)}ms` }}>
                {faceEl(face, "front")}
                {faceEl(other, "back")}
              </div>
              <div className="visual-text">{d.text ?? `${face.label ?? playerName(String(face.value))}`}</div>
            </div>
          );
        }
        const img = asset(d.asset as string | undefined);
        return (
          <div key={v.id} className={`visual-card popup${mode === "calm" ? " calm" : ""}${sticky ? " sticky" : ""}`} style={st} data-testid="visual-popup" data-duration={dur(d)} role="status">
            {close}
            {img ? <img className="visual-img" src={img} alt="" /> : null}
            <div>
              {d.title ? <div className="visual-title">{d.title}</div> : null}
              {d.text ? <div className="visual-text">{d.text}</div> : null}
            </div>
          </div>
        );
      })}</div>)}
    </div>
  );
}

/** Editor preview of a visual on a small 3×3 board (replays every few seconds). */
export function VisualPreview({ spec, asset }: { spec: Record<string, unknown>; asset(id: string | undefined): string | null }) {
  const [tick, setTick] = useState(0);
  const total = Math.max(50, Number(spec.durationMs ?? 900)) + Math.max(0, Number(spec.delayMs ?? 0)) + 700;
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), total);
    return () => clearInterval(t);
  }, [total]);
  const ids = ["a1", "b1", "c1", "a2", "b2", "c2", "a3", "b3", "c3"];
  const pos = (id: string): [number, number] => ["abc".indexOf(id[0]!), 3 - Number(id[1])];
  const center = (id: string): [number, number] => { const [c, r] = pos(id); return [c * S + S / 2, r * S + S / 2]; };
  const data: VisualData = { ...spec, cells: ["b2"], pieces: [], from: "a1", to: "c3", text: String(spec.text ?? "Text"), title: String(spec.title ?? "Title"), result: (spec.faces as { value?: unknown }[] | undefined)?.[0]?.value ?? "white" };
  const v: ActiveVisual = { id: tick + 1, startedAt: 0, data };
  return (
    <div className="visual-preview" data-testid="visual-preview" style={{ position: "relative", width: 240 }}>
      <svg viewBox={`0 0 ${3 * S} ${3 * S}`} width={240} height={240} key={tick}>
        {ids.map((id) => { const [c, r] = pos(id); return <rect key={id} x={c * S} y={r * S} width={S} height={S} fill={(c + r) % 2 ? "#b58863" : "#f0d9b5"} />; })}
        <BoardVisuals visuals={[v]} center={center} asset={asset} mode="full" />
      </svg>
      <div className="board-wrap" style={{ position: "absolute", inset: 0 }} key={`c${tick}`}>
        <VisualCards visuals={[v]} asset={asset} mode="full" playerName={(x) => x} />
      </div>
    </div>
  );
}
