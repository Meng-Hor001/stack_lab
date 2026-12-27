/** Minutes in a row that StackLab Engine had nothing to do. Counting ticks ignores the time a computer sleeps. */
export function idleMinutes(previous: number, now: { running: boolean; busy: boolean; used: boolean }) {
  return !now.running || now.busy || now.used ? 0 : previous + 1;
}
