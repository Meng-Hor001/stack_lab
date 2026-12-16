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
const origin = Math.floor(Date.now() / 2000) - 1200;
export function simulate(time: number): Sample {
  const n = Math.floor(time / 2000) - origin;
  return {
    read: new Date(time).toISOString(),
    started: "demo",
    cpu: 19 + 9 * Math.sin(n * 0.41) + 4 * Math.sin(n * 1.9),
    memory: Math.round((182 + 8 * Math.cos(n * 0.21)) * 1048576),
    limit: 512 * 1048576,
    rx: n * 6200 + Math.round(2500 * Math.cos(n)),
    tx: n * 3000 + Math.round(1300 * Math.sin(n)),
    disk_read: n * 5100 + Math.round(2000 * Math.sin(n * 0.45)),
    disk_write: n * 8200 + Math.round(3500 * Math.cos(n * 0.79)),
  };
}
