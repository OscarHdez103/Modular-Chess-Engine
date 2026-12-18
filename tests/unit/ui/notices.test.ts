import { describe, expect, it } from "vitest";
import { cardDuration, MAX_SHOWN_NOTICES, noticeDuration, noticeQueue, readingMs, type Notice } from "../../../src/ui/notices.js";

const T = { noticeSeconds: 7, noticeScale: 1, noticeKeep: false };
const n = (id: number, text: string, extra: Partial<Notice> = {}): Notice => ({ id, text, at: 0, ...extra });

describe("notice timing", () => {
  it("lasts at least the base time and longer for long or important texts", () => {
    expect(noticeDuration(n(1, "Hi"), T)).toBe(7000);
    const long = "x".repeat(300);
    expect(noticeDuration(n(1, long), T)).toBe(readingMs(long));
    expect(noticeDuration(n(1, "Hi", { kind: "important" }), T)).toBeGreaterThan(noticeDuration(n(1, "Hi"), T));
    expect(noticeDuration(n(1, "Hi", { durationMs: 20000 }), T)).toBe(20000);
    // A content duration never makes a message unreadably short.
    expect(noticeDuration(n(1, "Hi", { durationMs: 100 }), T)).toBe(7000);
  });
  it("scales with the accessibility setting and can stay until dismissed", () => {
    expect(noticeDuration(n(1, "Hi"), { ...T, noticeScale: 2 })).toBe(14000);
    expect(noticeDuration(n(1, "Hi"), { ...T, noticeKeep: true })).toBe(Infinity);
    expect(noticeDuration(n(1, "Hi", { sticky: true }), T)).toBe(Infinity);
    expect(cardDuration("Piece White Queen (a4) transformed into a Knight", 900, { noticeScale: 1 })).toBeGreaterThan(4000);
    expect(cardDuration("x", 9000, { noticeScale: 1.5 })).toBe(13500);
  });
  it("queues notices instead of hiding them, timing each from when it appears", () => {
    const shownAt = new Map<number, number>();
    const dismissed = new Set<number>();
    const list = [1, 2, 3, 4, 5].map((i) => n(i, `Event ${i}`));
    let q = noticeQueue(list, shownAt, 0, T, dismissed);
    expect(q.shown.map((x) => x.id)).toEqual([1, 2, 3].slice(0, MAX_SHOWN_NOTICES));
    expect(q.waiting.map((x) => x.id)).toEqual([4, 5]);
    // Many moves later but before the time is up: still shown (moves never remove notices).
    q = noticeQueue(list, shownAt, 6999, T, dismissed);
    expect(q.shown.map((x) => x.id)).toEqual([1, 2, 3]);
    q = noticeQueue(list, shownAt, 7000, T, dismissed);
    expect(q.shown.map((x) => x.id)).toEqual([4, 5]);
    // The queued ones got their full time from when they appeared.
    expect(noticeQueue(list, shownAt, 13999, T, dismissed).shown.map((x) => x.id)).toEqual([4, 5]);
    dismissed.add(4);
    expect(noticeQueue(list, shownAt, 8000, T, dismissed).shown.map((x) => x.id)).toEqual([5]);
  });
});
