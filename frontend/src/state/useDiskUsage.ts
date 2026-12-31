import { useEffect, useRef, useState } from "react";
import { runtimeClient } from "../inventory";
import { runtimeKey, type Runtime } from "../domain/runtimes";
import type { DiskUsage } from "../domain/cleanup";
import { commandError } from "../ipc/errors";

/** Measures disk use when a page needs it. Large volumes are slow to measure, so ordinary refreshes never repeat it. */
export function useDiskUsage(sources: Runtime[], active: boolean) {
  const [state, set] = useState<{ key: string; usage: DiskUsage[]; failed: { label: string; reason: string }[]; time: string }>();
  const [busy, wait] = useState(false);
  const key = sources.map(runtimeKey).join("\n");
  const run = useRef(0);
  async function reload() {
    const request = ++run.current;
    wait(true);
    const results = await Promise.allSettled(sources.map(async source => {
      const data = await runtimeClient(source.engine).diskUsage();
      if (data.server !== source.server) throw Error("Engine changed");
      return data;
    }));
    if (request !== run.current) return;
    set({ key, time: new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
      usage: results.flatMap(result => result.status === "fulfilled" ? [result.value] : []),
      failed: results.flatMap((result, i) => result.status === "rejected" ? [{ label: sources[i].label, reason: commandError(result.reason).message }] : []) });
    wait(false);
  }
  useEffect(() => {
    if (active && key) void reload();
    return () => { run.current++; wait(false); };
  }, [active, key]);
  const current = state?.key === key ? state : undefined;
  return { usage: current?.usage ?? [], failed: current?.failed ?? [], time: current?.time ?? "", busy, reload };
}
