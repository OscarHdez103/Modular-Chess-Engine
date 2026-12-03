/**
 * Diagnostics: the single structured format for errors, warnings and suggestions produced by
 * content loading, validation, expression checking and runtime limits (spec §38).
 */

export type Severity = "error" | "warning" | "info";

export interface Diagnostic {
  severity: Severity;
  /** Stable machine-readable code, e.g. "content.duplicate-id". */
  code: string;
  /** User-facing message naming the definition by its display name where possible. */
  message: string;
  packId?: string;
  /** Path of the file relative to its pack root. */
  file?: string;
  /** JSON pointer to the offending property. */
  pointer?: string;
  definitionId?: string;
  relatedIds?: string[];
  line?: number;
  column?: number;
}

export class DiagnosticBag {
  readonly items: Diagnostic[] = [];

  add(d: Diagnostic): void {
    this.items.push(d);
  }
  error(code: string, message: string, extra: Partial<Diagnostic> = {}): void {
    this.add({ severity: "error", code, message, ...extra });
  }
  warning(code: string, message: string, extra: Partial<Diagnostic> = {}): void {
    this.add({ severity: "warning", code, message, ...extra });
  }
  info(code: string, message: string, extra: Partial<Diagnostic> = {}): void {
    this.add({ severity: "info", code, message, ...extra });
  }
  merge(other: Iterable<Diagnostic>): void {
    for (const d of other) this.items.push(d);
  }
  get hasErrors(): boolean {
    return this.items.some((d) => d.severity === "error");
  }
  errors(): Diagnostic[] {
    return this.items.filter((d) => d.severity === "error");
  }
  forDefinition(id: string): Diagnostic[] {
    return this.items.filter((d) => d.definitionId === id);
  }
}

export function formatDiagnostic(d: Diagnostic): string {
  const where = [d.packId, d.file].filter(Boolean).join("/");
  const loc = d.line ? `:${d.line}:${d.column ?? 1}` : "";
  const ptr = d.pointer ? ` at ${d.pointer}` : "";
  const prefix = d.severity.toUpperCase();
  return `${prefix} [${d.code}] ${d.message}${where ? ` (${where}${loc}${ptr})` : ptr}`;
}
