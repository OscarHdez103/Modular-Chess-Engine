/**
 * Game-panel messages (notices): how long each stays and which are shown now.
 *
 * Every notice is readable for at least its reading time (based on its length), scaled by the
 * player's accessibility setting; important ones get longer, some stay until dismissed. A notice's
 * time starts when it becomes visible (not when it was created), moves never remove notices,
 * and when many arrive at once they queue instead of hiding each other.
 */
export type NoticeKind = "info" | "message" | "event" | "important" | "error";

export interface Notice {
  id: number;
  text: string;
  at: number;
  kind?: NoticeKind;
  title?: string;
  /** Requested duration (content or app); the reading time still applies. */
  durationMs?: number;
  /** Stays until the player closes it. */
  sticky?: boolean;
}

export interface NoticeInput {
  text: string;
  kind?: NoticeKind;
  title?: string;
  durationMs?: number;
  sticky?: boolean;
}

export interface NoticeTiming {
  /** Base seconds for ordinary messages. */
  noticeSeconds: number;
  /** Accessibility multiplier (≥ 1). */
  noticeScale: number;
  /** Keep every message until dismissed. */
  noticeKeep: boolean;
}

/** How many notices are on screen at once (the rest wait, nothing is dropped). */
export const MAX_SHOWN_NOTICES = 3;

/** Time needed to read a text: about 15 characters a second, plus a moment to notice it. */
export function readingMs(text: string): number {
  return 1500 + Math.ceil(text.length / 15) * 1000;
}

const KIND_FACTOR: Record<NoticeKind, number> = { info: 1, message: 1, event: 1.25, important: 1.6, error: 1.6 };

/** How long a notice stays once shown (Infinity = until dismissed). */
export function noticeDuration(n: Pick<Notice, "text" | "title" | "kind" | "durationMs" | "sticky">, t: NoticeTiming): number {
  if (n.sticky || t.noticeKeep) return Infinity;
  const text = [n.title, n.text].filter(Boolean).join(" ");
  const base = Math.max(2, t.noticeSeconds || 7) * 1000 * KIND_FACTOR[n.kind ?? "info"];
  const own = n.durationMs !== undefined && Number.isFinite(n.durationMs) ? Math.max(500, n.durationMs) : 0;
  return Math.max(base, readingMs(text), own) * Math.max(1, t.noticeScale || 1);
}

/** Minimum time a pop-up card (text over the board) stays, so it can be read. */
export function cardDuration(text: string, requestedMs: number, t: Pick<NoticeTiming, "noticeScale">): number {
  return Math.max(requestedMs, readingMs(text) + 600) * Math.max(1, t.noticeScale || 1);
}

/**
 * Notices visible now and those waiting. `shownAt` remembers when each became visible (updated
 * in place); expired and dismissed notices are left out.
 */
export function noticeQueue(notices: Notice[], shownAt: Map<number, number>, now: number, t: NoticeTiming, dismissed: Set<number>): { shown: Notice[]; waiting: Notice[]; nextChange: number | null } {
  const live = notices.filter((n) => !dismissed.has(n.id) && !(shownAt.has(n.id) && now - shownAt.get(n.id)! >= noticeDuration(n, t)));
  const shown: Notice[] = [];
  const waiting: Notice[] = [];
  for (const n of live) {
    if (shown.length < MAX_SHOWN_NOTICES) {
      if (!shownAt.has(n.id)) shownAt.set(n.id, now);
      shown.push(n);
    } else waiting.push(n);
  }
  const ends = shown.map((n) => shownAt.get(n.id)! + noticeDuration(n, t)).filter(Number.isFinite);
  return { shown, waiting, nextChange: ends.length ? Math.min(...ends) : null };
}
