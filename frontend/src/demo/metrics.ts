import type { Sample } from "../domain/history";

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
