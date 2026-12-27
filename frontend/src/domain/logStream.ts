import { parseLog } from "./logs.ts";

export type LogSource = { key: string; name: string; lines: string[] };
export type LogEntry = ReturnType<typeof parseLog> & { id: string; key: string; name: string; at: number; line: string; level?: string };

const stamp = /^(\d{4}-\d\d-\d\d)?T?(\d\d:\d\d:\d\d)(?:[.,](\d+))?(Z|[+-]\d\d:?\d\d)?\s/;

/** Milliseconds, exact to the microsecond. Lines without a date share one day. */
export function logTime(line: string) {
  const [whole, date = "1970-01-01", time, fraction = "", zone = "Z"] = stamp.exec(line) ?? [];
  if (!whole) return NaN;
  const offset = zone === "Z" ? zone : zone.slice(0, 3) + ":" + zone.slice(-2);
  return Date.parse(date + "T" + time + offset) + Number("0." + (fraction || "0")) * 1000;
}

/** One list in time order. A line without a time stays below the line it followed. */
export function mergeLogs(sources: LogSource[]): LogEntry[] {
  return sources.flatMap(({ key, name, lines }) => {
    let last = 0;
    const seen = new Map<string, number>();
    return lines.map((line): LogEntry => {
      const at = logTime(line);
      if (!Number.isNaN(at)) last = at;
      // The same text can repeat, so the id also counts its copies. It survives the next read.
      const copy = (seen.get(line) ?? 0) + 1;
      seen.set(line, copy);
      const { name: level, ...parsed } = parseLog(line);
      const message = parsed.message.replace(/ ?\[(?:stdout|stderr)\]$/, "");
      return { ...parsed, message, level, id: JSON.stringify([key, line, copy]), key, name, at: last, line };
    });
  }).sort((a, b) => a.at - b.at);
}

/** Returns undefined when the pattern is not a valid regular expression. */
export function logMatcher(query: string, pattern: boolean): ((entry: LogEntry) => boolean) | undefined {
  const text = query.trim();
  if (!text) return () => true;
  if (pattern) {
    try {
      const wanted = new RegExp(text, "i");
      return entry => wanted.test(entry.line);
    } catch { return undefined; }
  }
  const wanted = text.toLowerCase();
  return entry => entry.line.toLowerCase().includes(wanted) || entry.name.toLowerCase().includes(wanted);
}

/** HTTP servers often log failures as INFO, so a 4xx or 5xx status counts too. */
export function logTone(entry: Pick<LogEntry, "severity" | "message">) {
  const status = /(?:\bstatus[=: ]+|\bHTTP\/[\d.]+"? |^(?:GET|HEAD|POST|PUT|PATCH|DELETE) \S+ )([45])\d\d\b/.exec(entry.message)?.[1];
  return entry.severity === "error" || status === "5" ? "error" : entry.severity === "warn" || status === "4" ? "warn" : undefined;
}

export type LogBar = { from: number; count: number; warn: number; error: number };
export function logBars(entries: LogEntry[], bars = 60): LogBar[] {
  const timed = entries.filter(entry => entry.at > 0);
  if (timed.length < 2) return [];
  const from = timed[0].at, step = (timed[timed.length - 1].at - from) / bars;
  if (!step) return [];
  const result = Array.from({ length: bars }, (_, i): LogBar => ({ from: from + i * step, count: 0, warn: 0, error: 0 }));
  for (const entry of timed) {
    const bar = result[Math.min(bars - 1, Math.floor((entry.at - from) / step))], tone = logTone(entry);
    bar.count++;
    if (tone) bar[tone]++;
  }
  return result;
}

/** The request that a line describes, when it names a method and a path. */
export function loggedRequest(message: string) {
  const [, method, path] = /\b(GET|HEAD|POST|PUT|PATCH|DELETE)\s+(\/[^\s"]*)/.exec(message) ?? [];
  return method ? { method: method as "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE", path } : undefined;
}
export const requestId = (message: string) => /x-request-id["']?\s*[=:]\s*["']?([\w-]{8,64})/i.exec(message)?.[1];
