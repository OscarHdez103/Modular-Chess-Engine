/**
 * The startup screen (2026-12-18): plain HTML in index.html, shown before any script runs. The app
 * reports its real stages here; the bar advances by completed stages (and, while content is
 * validated, by definitions checked) — no invented percentages. Nothing happens without the page's
 * splash element (tests, other hosts).
 */
const STAGES = ["Loading the interface", "Loading settings", "Reading content packs", "Validating content", "Restoring your profile", "Preparing the main menu"] as const;
export type StartupStage = (typeof STAGES)[number];

function el<T extends HTMLElement>(id: string): T | null {
  return (globalThis.document?.getElementById(id) as T | null) ?? null;
}

/** Shows a stage; `done`/`total` add a measured count (e.g. definitions validated). */
export function splashStage(stage: StartupStage, done?: number, total?: number): void {
  const text = el("splash-stage");
  const bar = el("splash-bar");
  if (!text || !bar) return;
  const k = STAGES.indexOf(stage);
  const frac = total ? Math.min(1, (done ?? 0) / total) : 0;
  text.textContent = total ? `${stage}… ${done ?? 0} / ${total}` : `${stage}…`;
  bar.style.width = `${(((k < 0 ? 0 : k) + frac) / STAGES.length) * 100}%`;
}

/** The app is ready: the screen fades out and is removed. */
export function splashDone(): void {
  const s = el("splash");
  if (!s) return;
  const bar = el("splash-bar");
  if (bar) bar.style.width = "100%";
  s.classList.add("sp-hide");
  setTimeout(() => s.remove(), 400);
}

/** Startup failed: the app shows its recovery screen, so the splash steps aside. */
export function splashFailed(): void {
  splashDone();
}

const SAFE_KEY = "modular-chess.safe-start";
/** The next start skips custom content packs (recovery after a failed start). */
export function requestSafeStart(): void {
  try {
    globalThis.sessionStorage?.setItem(SAFE_KEY, "1");
  } catch {
    /* no storage: nothing to remember */
  }
}
/** Whether this start was asked to skip custom packs (asked once: cleared when read). */
export function takeSafeStart(): boolean {
  try {
    const v = globalThis.sessionStorage?.getItem(SAFE_KEY) === "1";
    globalThis.sessionStorage?.removeItem(SAFE_KEY);
    return v;
  } catch {
    return false;
  }
}
