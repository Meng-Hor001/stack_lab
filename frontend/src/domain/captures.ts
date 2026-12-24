import { readPointer } from "./responseChecks.ts";
import { secretName } from "./shellWords.ts";
import type { Variable } from "./apiLibrary.ts";
import type { Pair, Reply } from "./requests.ts";

/** Copies values out of a JSON response into variables. Names that look like secrets are marked, so they are never written to disk. */
export function capture(variables: Variable[], reply: Reply, captures: Pair[]) {
  const next = new Map(variables.map(entry => [entry.key, entry]));
  const saved: string[] = [], missing: string[] = [];
  for (const [pointer, key] of captures) {
    let value: unknown;
    try { value = readPointer(reply, pointer); } catch { /* Not JSON, so nothing can be read from it. */ }
    if (!["string", "number", "boolean"].includes(typeof value) || String(value).length > 8192) { missing.push(pointer); continue; }
    const secret = !!next.get(key)?.secret || secretName(key) || secretName(pointer.split("/").at(-1)!);
    next.set(key, { key, value: String(value), secret });
    saved.push(key);
  }
  return { variables: [...next.values()], saved, missing };
}
