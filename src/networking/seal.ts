/**
 * Sealed game backups (host migration with hidden information). The deputy keeps the full state
 * encrypted (AES-GCM, WebCrypto); a different participant keeps the key. Neither can read hidden
 * information alone; together, after the host is gone, they restore the game.
 */
import { fromB64, toB64 } from "./codec.js";

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("This device has no WebCrypto (needed for protected backups)");
  return s;
};

export async function newSealKey(): Promise<string> {
  const k = await subtle().generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  return toB64(new Uint8Array(await subtle().exportKey("raw", k)));
}

async function importKey(key: string): Promise<CryptoKey> {
  return subtle().importKey("raw", fromB64(key) as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function seal(text: string, key: string): Promise<{ iv: string; data: string }> {
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const data = await subtle().encrypt({ name: "AES-GCM", iv }, await importKey(key), new TextEncoder().encode(text));
  return { iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}

export async function unseal(s: { iv: string; data: string }, key: string): Promise<string> {
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(s.iv) as BufferSource }, await importKey(key), fromB64(s.data) as BufferSource);
  return new TextDecoder().decode(plain);
}
