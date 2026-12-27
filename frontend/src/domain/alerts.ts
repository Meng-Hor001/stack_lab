/** A container that ended by itself or changed health. `code` is null when it ran out of memory. */
export type Problem = { id: string; name: string; kind: "stopped" | "restarting" | "unhealthy" | "healthy"; code: number | null };
export type Seen = Map<string, number>;

/** Repeats of a problem stay quiet until it was gone for this long. */
const quietMs = 600000;

/** Leaves out repeats: every stop is news, but a restart loop or a failing health check is told once. */
export function fresh(problems: Problem[], runtime: string, seen: Seen, now: number): Problem[] {
  for (const [key, time] of seen) if (now - time > quietMs) seen.delete(key);
  return problems.filter(({ id, kind }) => {
    const key = JSON.stringify([runtime, id, kind === "healthy" ? "unhealthy" : kind]);
    if (kind === "healthy") { seen.delete(key); return false; }
    const repeated = kind !== "stopped" && seen.has(key);
    seen.set(key, now);
    return !repeated;
  });
}

const cause = (code: number | null) => code === null ? "It ran out of memory" : "It failed with exit code " + code;

/** One notice for each problem, or a single one when many happen together. */
export function describe(problems: Problem[]): { title: string; detail: string }[] {
  if (problems.length > 3) return [{ title: problems.length + " containers have a problem", detail: problems.slice(0, 3).map(p => p.name).join(", ") + " and " + (problems.length - 3) + " more" }];
  return problems.map(({ name, kind, code }) => kind === "unhealthy" ? { title: name + " is unhealthy", detail: "Its health check is failing" } :
    kind === "restarting" ? { title: name + " keeps restarting", detail: cause(code) } : { title: name + " stopped", detail: cause(code) });
}
