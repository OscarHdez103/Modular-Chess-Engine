/**
 * Compact encoding of large payloads (game states, rule snapshots): JSON → deflate → base64.
 * Decoding is bounded (size after decompression) because the data comes from another device.
 */
import { strFromU8, strToU8, unzlibSync, zlibSync } from "fflate";

export const NET_LIMITS = {
  /** Largest decoded JSON text of one message or payload (rule snapshots with images can be large). */
  payloadBytes: 48 * 1024 * 1024,
  /** Largest raw message on the wire. */
  messageBytes: 256 * 1024,
  /** Content transfer chunk (base64 characters). */
  chunkChars: 128 * 1024,
  chatChars: 500,
  nameChars: 40,
};

export function toB64(u8: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

export function pack(value: unknown): string {
  return toB64(zlibSync(strToU8(JSON.stringify(value)), { level: 6 }));
}

export function unpack<T = unknown>(b64: string, maxBytes = NET_LIMITS.payloadBytes): T {
  if (typeof b64 !== "string" || b64.length > maxBytes) throw new Error("payload too large");
  const raw = unzlibSync(fromB64(b64));
  if (raw.length > maxBytes) throw new Error("payload too large");
  return JSON.parse(strFromU8(raw)) as T;
}

/** A short hash (FNV-1a, 52 bits) to identify payloads such as rule snapshots. */
export function hashText(t: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(36) + (h2 & 0xfffff).toString(36);
}

export function randomToken(bytes = 12): string {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}
