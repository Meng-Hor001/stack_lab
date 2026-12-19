export type Counter = "rx" | "tx" | "disk_read" | "disk_write";
export type Sample = Record<
  Counter | "cpu" | "memory" | "limit",
  number | null
> & { read: string; started: string };
export type Point = { time: number; sample: Sample | null };
export const windowMs = 300000;
export function append(
  history: Point[],
  sample: Sample | null,
  time = Date.now(),
) {
  const last = history.reduce<Sample | null>((prior, point) => point.sample ?? prior, null);
  if (sample && last && sample.started!==last.started) return [{time,sample}];
  return [
    ...history.filter((p) => time - p.time < windowMs),
    { time, sample },
  ].slice(-150);
}
export function rate(
  previous: Point | undefined,
  current: Point,
  key: Counter,
) {
  const a = previous?.sample,
    b = current.sample;
  if (!a || !b || a.started !== b.started) return null;
  const seconds = (Date.parse(b.read) - Date.parse(a.read)) / 1000;
  const before = a[key],
    after = b[key];
  if (
    before === null ||
    after === null ||
    after < before ||
    !(seconds > 0 && seconds <= 6)
  )
    return null;
  return (after - before) / seconds;
}
