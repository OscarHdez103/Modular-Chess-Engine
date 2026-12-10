/**
 * Structured debug log (ring buffer). Subsystems record what they did and why; the UI shows it
 * only when the Debug setting is on (Settings → Debug information), so normal play is uncluttered.
 * Records are cheap; nothing is printed to the console unless `consoleLevel` asks for it.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export interface LogRecord {
  t: number;
  level: LogLevel;
  channel: string;
  message: string;
}

const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const MAX = 400;
const records: LogRecord[] = [];
const listeners = new Set<() => void>();
let seq = 0;

export const logConfig = { consoleLevel: null as LogLevel | null };

export function log(channel: string, level: LogLevel, message: string): void {
  records.push({ t: Date.now(), level, channel, message });
  if (records.length > MAX) records.splice(0, records.length - MAX);
  seq++;
  if (logConfig.consoleLevel && ORDER[level] >= ORDER[logConfig.consoleLevel]) console[level === "debug" ? "log" : level](`[${channel}] ${message}`);
  for (const l of listeners) l();
}

export function logRecords(minLevel: LogLevel = "debug", channel?: string): LogRecord[] {
  return records.filter((r) => ORDER[r.level] >= ORDER[minLevel] && (!channel || r.channel === channel));
}

/** Changes whenever a record is added (for React subscriptions). */
export const logVersion = (): number => seq;

export function onLog(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function clearLog(): void {
  records.length = 0;
  seq++;
  for (const l of listeners) l();
}
