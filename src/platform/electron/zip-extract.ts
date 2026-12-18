/**
 * Extracts chosen files from a zip (a Python wheel) without loading it in memory: the central
 * directory gives each entry's place, and the data is streamed through inflate to its file.
 * Used for NVIDIA's CUDA libraries (hundreds of MB). No zip64 (wheels used here are < 4 GB).
 */
import { createReadStream, createWriteStream, openSync, readSync, closeSync, fstatSync, renameSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";

interface Entry {
  name: string;
  method: number;
  compressed: number;
  size: number;
  localOffset: number;
}

function centralDirectory(fd: number): Entry[] {
  const size = fstatSync(fd).size;
  const tailLen = Math.min(size, 65_557);
  const tail = Buffer.alloc(tailLen);
  readSync(fd, tail, 0, tailLen, size - tailLen);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("Not a zip file");
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error("zip64 archives are not supported");
  const cd = Buffer.alloc(cdSize);
  readSync(fd, cd, 0, cdSize, cdOffset);
  const out: Entry[] = [];
  for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; ) {
    const n = cd.readUInt16LE(p + 28);
    const e = cd.readUInt16LE(p + 30);
    const c = cd.readUInt16LE(p + 32);
    out.push({ name: cd.toString("utf8", p + 46, p + 46 + n), method: cd.readUInt16LE(p + 10), compressed: cd.readUInt32LE(p + 20), size: cd.readUInt32LE(p + 24), localOffset: cd.readUInt32LE(p + 42) });
    p += 46 + n + e + c;
  }
  return out;
}

/** Writes each wanted entry (zip path → destination file); fails if one is missing or damaged. */
export async function extractZipEntries(zipPath: string, wanted: Record<string, string>): Promise<void> {
  const fd = openSync(zipPath, "r");
  let plan: { entry: Entry; dest: string; start: number }[];
  try {
    const entries = centralDirectory(fd);
    plan = Object.entries(wanted).map(([name, dest]) => {
      const entry = entries.find((x) => x.name === name);
      if (!entry) throw new Error(`"${name}" is not in ${zipPath}`);
      if (entry.method !== 0 && entry.method !== 8) throw new Error(`"${name}" uses an unsupported compression`);
      const lh = Buffer.alloc(30);
      readSync(fd, lh, 0, 30, entry.localOffset);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`Damaged zip entry "${name}"`);
      return { entry, dest, start: entry.localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28) };
    });
  } finally {
    closeSync(fd);
  }
  for (const { entry, dest, start } of plan) {
    const part = `${dest}.part`;
    const src = createReadStream(zipPath, { start, end: start + entry.compressed - 1 });
    if (entry.method === 8) await pipeline(src, createInflateRaw(), createWriteStream(part));
    else await pipeline(src, createWriteStream(part));
    const fd2 = openSync(part, "r");
    const got = fstatSync(fd2).size;
    closeSync(fd2);
    if (got !== entry.size) throw new Error(`"${entry.name}" was not extracted completely (${got} of ${entry.size} bytes)`);
    renameSync(part, dest);
  }
}
