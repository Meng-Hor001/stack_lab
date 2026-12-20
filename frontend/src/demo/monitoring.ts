import type { Container } from "../domain/containers";
import type { FleetUsage } from "../domain/monitoring";

const origin = Date.now() - 3 * 3600000;
const shapes = [[19, 182, 512], [46, 655, 1024], [4, 38, 256], [11, 96, 512], [7, 24, 256], [3, 61, 256]];

/** Simulated counters. They only grow, like the ones a container engine returns. */
export function demoUsage(rows: Container[], time: number): FleetUsage {
  const readings = rows.flatMap((row, index) => {
    if (row.state !== "running") return [];
    const [cpu, memory, limit] = shapes[index % shapes.length];
    const seconds = (time - origin) / 1000, phase = index * 1.7;
    // The integral of a positive wave, so every rate stays above zero.
    const total = (mean: number, period: number) => mean * (seconds + period / 12 * Math.sin(seconds / period * 6 + phase) + period / 100 * Math.sin(seconds / period * 31 + phase));
    return [{
      id: row.id, name: row.name, read: new Date(time).toISOString(), cpu: null, cpu_ns: Math.round(total(cpu, 420) * 1e7),
      memory: Math.round((memory + memory * .07 * Math.sin(seconds / 190 + phase)) * 1048576), limit: limit * 1048576,
      rx: Math.round(total(3100 * (index + 1), 260)), tx: Math.round(total(1900 * (index + 2), 310)),
      disk_read: Math.round(total(900 * (index + 1), 380)), disk_write: Math.round(total(2600 * (index + 1), 230)),
    }];
  });
  return { server: "Local Docker", running: readings.length, readings };
}
