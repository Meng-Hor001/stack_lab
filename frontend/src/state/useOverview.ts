import { useEffect, useState } from "react";
import { demo, desktop, dockerDesktop, hostMetrics } from "../inventory";
import { sample, sampleHistory } from "../demo/overview";
import type { HostMetrics } from "../domain/overview";

export type HostPoint = { time: number; rx: number; tx: number };
export const hostSample = { metrics: sample, history: sampleHistory };

export function useOverview() {
  const [metrics, setMetrics] = useState<HostMetrics | undefined>(demo ? sample : undefined);
  const [history, record] = useState<HostPoint[]>(demo ? sampleHistory : []);
  const [sampled, stamp] = useState("");
  useEffect(() => {
    if (!desktop || dockerDesktop) return;
    let active = true;
    let timer: number;
    async function poll() {
      if (!document.hidden) {
        try {
          const data = await hostMetrics();
          if (!active) return;
          setMetrics(data);
          const { rx, tx } = data, time = Date.now();
          record(old => rx == null || tx == null ? [] : [...old.filter(p => time - p.time <= 40000), { time, rx, tx }]);
          stamp(new Date().toLocaleTimeString());
        } catch {
          if (active) { setMetrics(undefined); stamp(""); }
        }
      } else if (active) {
        setMetrics(undefined);
        stamp("");
      }
      if (active) timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);
  return { metrics, sampled, history };
}

import { resourceInventory, runtimeClient } from "../inventory";
import type { Runtime } from "../domain/runtimes";
import type { Resources } from "../domain/resources";

export type ResourceSnapshot = {
  refreshing?: boolean;
  groups: {runtime: string; data: Resources}[];
  failed: string[];
};

export function useResourceSummary(sources?: Runtime[]) {
  const [summary, set] = useState<ResourceSnapshot & {sources: Runtime[]}>();
  useEffect(() => {
    if (!sources?.length) return;
    let active = true;
    void Promise.allSettled(sources.map(async source => {
      const data = await (demo ? resourceInventory() : runtimeClient(source.engine).resourceInventory());
      if (data.server !== source.server) throw Error("Runtime changed");
      return {runtime: source.label, data};
    })).then(results => {
      if (!active) return;
      set({
        sources,
        groups: results.flatMap(r => r.status === "fulfilled" ? [r.value] : []),
        failed: results.flatMap((r,i) => r.status === "rejected" ? [sources[i].label] : []),
      });
    });
    return () => { active = false; };
  }, [sources]);
  if (!summary || !sources || summary.sources.length!==sources.length ||
      summary.sources.some((previous,i)=>previous.server!==sources[i].server ||
        previous.engine!==sources[i].engine || previous.connection?.generation!==sources[i].connection?.generation)) return;
  return {
    ...summary,
    refreshing:summary.sources!==sources,
    data: summary.groups.length ? summary.groups.map(g => g.data) : undefined,
    issue: summary.failed.length ? "Unavailable · " + summary.failed.join(", ") : undefined,
  };
}
