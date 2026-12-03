import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { stableStringify } from "./json.js";

/** SHA-256 hex digest of a UTF-8 string. Identical in Node, browsers and workers. */
export function sha256Hex(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

/** Content hash of JSON data with stable key ordering. */
export function hashJson(value: unknown): string {
  return sha256Hex(stableStringify(value));
}
