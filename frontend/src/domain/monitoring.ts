import { rowKey, type Profile } from "./runtimes.ts";
import type { Container } from "./containers.ts";
import type { Sample } from "./history.ts";

export type Reading = Omit<Sample, "started"> & { id: string; name: string; cpu_ns: number | null };
export type FleetUsage = { server: string; running: number; readings: Reading[] };
export type Source = { engine: Profile; server: string; label: string };

/** Rates are per second. CPU is a percentage of one core. Null is an unknown value, never zero. */
export type Usage = {
  time: number; cpu: number | null; memory: number | null; limit: number | null;
  rx: number | null; tx: number | null; disk_read: number | null; disk_write: number | null;
};
export type Measure = Exclude<keyof Usage, "time" | "limit">;
export type Series = {
  key: string; id: string; name: string; source: Source; points: Usage[];
  last: Reading | null; live: boolean;
};
export type Rules = { cpu: number | null; memory: number | null };
export type Alert = { key: string; name: string; label: string; measure: "cpu" | "memory"; limit: number; value: number; time: number };

export const everyMs = 5000;
export const keepMs = 3600000;
/** Points further apart than this are a gap, so the line breaks instead of guessing. */
export const gapMs = 4 * everyMs;
const breaches = 3;

export const seriesKey = (source: Pick<Source, "engine" | "server">, id: string) => JSON.stringify([source.engine, source.server, id]);

function perSecond(before: number | null, after: number | null, seconds: number) {
  if (before === null || after === null || after < before || !(seconds > 0 && seconds <= gapMs / 1000)) return null;
  return (after - before) / seconds;
}

export function usage(previous: Reading | null, next: Reading, time: number): Usage {
  const seconds = previous ? (Date.parse(next.read) - Date.parse(previous.read)) / 1000 : 0;
  const rate = (key: "cpu_ns" | "rx" | "tx" | "disk_read" | "disk_write") => previous ? perSecond(previous[key], next[key], seconds) : null;
  const cpu = rate("cpu_ns");
  return { time, cpu: cpu === null ? next.cpu : cpu / 1e7, memory: next.memory, limit: next.limit,
    rx: rate("rx"), tx: rate("tx"), disk_read: rate("disk_read"), disk_write: rate("disk_write") };
}

const gap = (time: number): Usage => ({ time, cpu: null, memory: null, limit: null, rx: null, tx: null, disk_read: null, disk_write: null });

/** Adds one pass. A null result means the runtime could not be read. */
export function record(series: Map<string, Series>, passes: { source: Source; result: FleetUsage | null }[], time: number) {
  const next = new Map<string, Series>();
  const kept = (points: Usage[]) => points.filter(point => time - point.time < keepMs);
  const read = new Map(passes.map(({ source, result }) => [JSON.stringify([source.engine, source.server]),
    { source, found: result && new Map(result.readings.map(reading => [reading.id, reading])) }]));
  for (const [key, old] of series) {
    const pass = read.get(JSON.stringify([old.source.engine, old.source.server]));
    const reading = pass?.found?.get(old.id);
    if (reading) {
      pass!.found!.delete(old.id);
      next.set(key, { ...old, name: reading.name, source: pass!.source, last: reading, live: true, points: [...kept(old.points), usage(old.last, reading, time)] });
      continue;
    }
    const points = old.live ? [...kept(old.points), gap(time)] : kept(old.points);
    // Stopped containers stay until their history expires.
    if (points.some(point => point.memory !== null || point.cpu !== null)) next.set(key, { ...old, points, last: null, live: false });
  }
  for (const { source, found } of read.values()) for (const reading of found?.values() ?? []) {
    const key = seriesKey(source, reading.id);
    next.set(key, { key, id: reading.id, name: reading.name, source, last: reading, live: true, points: [usage(null, reading, time)] });
  }
  return next;
}

export function memoryPercent(point: Pick<Usage, "memory" | "limit"> | undefined) {
  return point?.memory != null && point.limit ? 100 * point.memory / point.limit : null;
}

const measured = (point: Usage | undefined, measure: Alert["measure"]) =>
  measure === "cpu" ? point?.cpu ?? null : memoryPercent(point);

/** An alert needs three readings in a row above its limit, so a short spike stays quiet. */
export function alerts(series: Iterable<Series>, rules: Rules): Alert[] {
  const found: Alert[] = [];
  for (const { key, name, source, points, live } of series) {
    if (!live) continue;
    for (const measure of ["cpu", "memory"] as const) {
      const limit = rules[measure];
      const recent = points.slice(-breaches).map(point => measured(point, measure));
      if (limit === null || recent.length < breaches || !recent.every(value => value !== null && value >= limit)) continue;
      found.push({ key, name, label: source.label, measure, limit, value: recent[breaches - 1]!, time: points[points.length - 1].time });
    }
  }
  return found;
}

export const alertKey = (alert: Alert) => alert.key + alert.measure;

export function totals(series: Iterable<Series>) {
  const sum: Record<Measure, number | null> = { cpu: null, memory: null, rx: null, tx: null, disk_read: null, disk_write: null };
  for (const { live, points } of series) {
    const last = points.at(-1);
    if (!live || !last) continue;
    for (const key of Object.keys(sum) as Measure[]) if (last[key] !== null) sum[key] = (sum[key] ?? 0) + last[key];
  }
  return sum;
}

/** The latest reading of a running container. Old readings are left out instead of looking current. */
export function currentUsage(series: Map<string, Series>, row: Pick<Container, "id" | "runtime" | "state">, now: number) {
  if (row.state !== "running") return;
  const found = row.runtime ? series.get(rowKey(row)) : [...series.values()].find(({ id }) => id === row.id);
  const last = found?.live ? found.points.at(-1) : undefined;
  return last && now - last.time <= gapMs ? last : undefined;
}

/** Adds known values. The sum stays unknown when nothing could be read. */
export function sumUsage(points: (Usage | undefined)[]) {
  const sum = (measure: "cpu" | "memory") => points.reduce<number | null>((total, point) =>
    point?.[measure] == null ? total : (total ?? 0) + point[measure], null);
  return { cpu: sum("cpu"), memory: sum("memory") };
}

export type Sort = "name" | "cpu" | "memory" | "network" | "disk";
export function sorted(series: Iterable<Series>, sort: Sort) {
  const add = (a?: number | null, b?: number | null) => a == null && b == null ? null : (a ?? 0) + (b ?? 0);
  const value = ({ points, live }: Series) => {
    const last = live ? points.at(-1) : undefined;
    return sort === "cpu" ? last?.cpu ?? null : sort === "memory" ? last?.memory ?? null :
      sort === "network" ? add(last?.rx, last?.tx) : add(last?.disk_read, last?.disk_write);
  };
  return [...series].sort((a, b) => {
    const order = a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
    if (sort === "name") return order;
    const x = value(a), y = value(b);
    return x === null ? y === null ? order : 1 : y === null ? -1 : y - x || order;
  });
}

export function bytes(value: number | null | undefined): [string, string] {
  if (value == null) return ["–", ""];
  const unit = value >= 2 ** 30 ? 3 : value >= 2 ** 20 ? 2 : value >= 1024 ? 1 : 0;
  const size = value / 1024 ** unit;
  return [unit && size < 100 ? size.toFixed(1) : String(Math.round(size)), ["B", "KiB", "MiB", "GiB"][unit]];
}
export const percent = (value: number | null | undefined) => value == null ? "–" : value.toFixed(value < 10 ? 1 : 0) + "%";

/** A round axis maximum that also halves cleanly. */
export function axisMax(peak: number, binary: boolean) {
  if (!binary) return [2, 4, 10, 20, 40, 60, 80, 100].find(n => n >= peak) ?? Math.ceil(peak / 100) * 100;
  let max = 1024;
  while (max < peak) max *= 2;
  return max;
}

/** Continuous stretches of one measure. Unknown values and long pauses split the line. */
export function runs(points: Usage[], measure: Measure) {
  const found: { time: number; value: number }[][] = [];
  let before: number | null = null;
  for (const point of points) {
    const value = point[measure];
    if (value === null) { before = null; continue; }
    if (before !== null && point.time - before <= gapMs) found[found.length - 1].push({ time: point.time, value });
    else found.push([{ time: point.time, value }]);
    before = point.time;
  }
  return found;
}

export function csv(series: Iterable<Series>, since: number) {
  const cell = (value: string | number | null) => value === null ? "" : typeof value === "number" ? String(Number(value.toFixed(2))) :
    // A leading formula character could run when a spreadsheet opens the file.
    '"' + (/^[=+\-@\t\r]/.test(value) ? "'" : "") + value.replaceAll('"', '""') + '"';
  const rows = [...series].flatMap(({ name, id, source, points }) => points.filter(point => point.time >= since).map(point => ({ point, cells: [
    new Date(point.time).toISOString(), name, id.slice(0, 12), source.label, point.cpu, point.memory, point.limit, point.rx, point.tx, point.disk_read, point.disk_write] })));
  rows.sort((a, b) => a.point.time - b.point.time);
  return ["time,container,id,runtime,cpu_percent,memory_bytes,memory_limit_bytes,received_bytes_per_second,sent_bytes_per_second,disk_read_bytes_per_second,disk_written_bytes_per_second",
    ...rows.map(row => row.cells.map(cell).join(","))].join("\r\n") + "\r\n";
}

export function readRules(saved: string | null | undefined): Rules & { background: boolean } {
  try {
    const value = JSON.parse(saved ?? "{}") ?? {};
    const limit = (n: unknown, max: number) => typeof n === "number" && n >= 1 && n <= max ? n : null;
    return { cpu: limit(value.cpu, 100000), memory: limit(value.memory, 100), background: value.background === true };
  } catch { return { cpu: null, memory: null, background: false }; }
}
