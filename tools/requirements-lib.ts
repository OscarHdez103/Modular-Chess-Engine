/**
 * Parses PROJECT_SPEC.md into individually tracked requirements.
 *
 * Every bullet, numbered item, table row and normative paragraph in sections 1–44 becomes a
 * requirement with ID R<section>.<n> (n counts within the section, in document order). Lead-in
 * lines ending with ":" are not requirements themselves but are recorded as context of the items
 * that follow. Code blocks are examples and are skipped. The spec text is frozen; changes go to the
 * change log, so IDs are stable.
 */
import { createHash } from "node:crypto";

export interface Requirement {
  id: string;
  section: number;
  sectionTitle: string;
  subsection: string | null;
  leadIn: string | null;
  kind: "bullet" | "numbered" | "table" | "paragraph";
  text: string;
  hash: string;
}

export function parseSpec(markdown: string): Requirement[] {
  const lines = markdown.split("\n");
  const out: Requirement[] = [];
  let started = false;
  let inCode = false;
  let section = 0;
  let sectionTitle = "";
  let subsection: string | null = null;
  let leadIn: string | null = null;
  let counter = 0;
  let tableHeaderSeen = false;

  const push = (kind: Requirement["kind"], text: string) => {
    counter++;
    const clean = text.trim();
    out.push({
      id: `R${section}.${counter}`,
      section,
      sectionTitle,
      subsection,
      leadIn,
      kind,
      text: clean,
      hash: createHash("sha256").update(clean).digest("hex").slice(0, 12),
    });
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (!started) {
      if (line === "# Modular Chess Engine, Game and Gamemode Editor") started = true;
      continue;
    }
    if (line.startsWith("## Specification change log")) break;
    if (line.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const h2 = /^## (\d+)\. (.+)$/.exec(line);
    if (h2) {
      section = Number(h2[1]);
      sectionTitle = h2[2]!;
      subsection = null;
      leadIn = null;
      counter = 0;
      continue;
    }
    const h3 = /^### (.+)$/.exec(line);
    if (h3) {
      subsection = h3[1]!;
      leadIn = null;
      continue;
    }
    if (section === 0 || line.trim() === "" || line.trim() === "---") {
      if (!line.trim().startsWith("|")) tableHeaderSeen = false;
      continue;
    }
    if (line.startsWith("|")) {
      if (/^\|[\s|:-]+\|$/.test(line)) continue; // separator
      if (!tableHeaderSeen) {
        tableHeaderSeen = true; // header row
        continue;
      }
      push("table", line.split("|").map((c) => c.trim()).filter(Boolean).join(" — "));
      continue;
    }
    const bullet = /^- (.+)$/.exec(line);
    if (bullet) {
      push("bullet", bullet[1]!);
      continue;
    }
    const numbered = /^\d+\. (.+)$/.exec(line);
    if (numbered) {
      push("numbered", numbered[1]!);
      continue;
    }
    if (line.endsWith(":")) {
      leadIn = line.trim();
      continue;
    }
    leadIn = null;
    push("paragraph", line);
  }
  return out;
}

export type Status = "not_started" | "partial" | "implemented" | "tested" | "informational";

export interface StatusEntry {
  status: Status;
  /** Test files or modules that verify / implement it. */
  evidence?: string[];
  note?: string;
  /** Hash of the requirement text when the status was assessed. */
  hash: string;
}
