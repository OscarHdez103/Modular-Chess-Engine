/**
 * Lobby codes and join links (spec §28). One short code per lobby ("K7QM-2XRA", 40 random bits,
 * Crockford base32: no I, L, O, U) is shared with every friend. A code alone finds the lobby on
 * the same network (LAN discovery) or through an optional signalling relay; a code with an
 * address ("K7QM-2XRA@192.168.1.20:47615") connects directly (LAN, VPN overlay or a forwarded
 * port). Longer forms are links: "mchess://join/K7QM-2XRA@host:port" or "…?relay=wss://…".
 */
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A new lobby code: 8 characters (40 bits) from the platform's secure random source. */
export function newLobbyCode(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  const s = [...b].map((x) => ALPHABET[x & 31]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Canonical form of a typed code (case, separators and look-alike letters forgiven); null if not a code. */
export function normaliseCode(text: string): string | null {
  const raw = text.toUpperCase().replace(/[\s\-_.]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0").replace(/U/g, "V");
  if (!/^[0-9A-HJKMNP-TV-Z]{8}$/.test(raw)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Public identifier of a code (sent in LAN discovery and to relays instead of the code itself). */
export function codeId(code: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(`modular-chess-lobby:${code}`))).slice(0, 24);
}

/** Hash of a secret (reconnection tokens are stored and handed on only as hashes). */
export function secretHash(secret: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(`modular-chess-secret:${secret}`)));
}

export interface JoinTarget {
  code: string;
  /** host:port of a lobby listening directly (LAN, VPN overlay, forwarded port). */
  address?: string;
  /** Signalling relay URL (ws:// or wss://). */
  relay?: string;
}

/** What a player pasted: a code, code@address, or a join link. Manual WebRTC invitations are handled elsewhere. */
export function parseJoinInput(text: string): JoinTarget | null {
  let t = text.trim();
  let relay: string | undefined;
  const link = /^(?:mchess|modularchess):\/\/join\/(.+)$/i.exec(t);
  if (link) t = decodeURIComponent(link[1]!);
  const q = t.indexOf("?");
  if (q >= 0) {
    const params = new URLSearchParams(t.slice(q + 1));
    const r = params.get("relay");
    if (r && /^wss?:\/\/[^\s]+$/i.test(r)) relay = r;
    t = t.slice(0, q);
  }
  const [c, addr] = t.split("@");
  const code = normaliseCode(c ?? "");
  if (!code) return null;
  let address: string | undefined;
  if (addr) {
    const a = addr.trim().replace(/^\[|\]$/g, "");
    if (!/^[A-Za-z0-9.\-:[\]]+:\d{2,5}$/.test(addr.trim()) && !/^[A-Za-z0-9.\-]+$/.test(a)) return null;
    address = /:\d{2,5}$/.test(addr.trim()) ? addr.trim() : `${a}:${DEFAULT_LOBBY_PORT}`;
  }
  return { code, ...(address ? { address } : {}), ...(relay ? { relay } : {}) };
}

/** The text to share for a lobby (shortest form that works for the given route). */
export function formatJoin(t: JoinTarget): string {
  if (t.address) return `${t.code}@${t.address}`;
  if (t.relay) return `mchess://join/${t.code}?relay=${encodeURIComponent(t.relay)}`;
  return t.code;
}

/** Port a desktop host listens on (the next free one is used when taken). */
export const DEFAULT_LOBBY_PORT = 47615;
/** UDP port of LAN discovery. */
export const DISCOVERY_PORT = 47616;
