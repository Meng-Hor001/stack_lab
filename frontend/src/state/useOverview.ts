import { useEffect, useState } from "react";
import { demo, desktop, dockerDesktop, hostMetrics } from "../inventory";
import { sample } from "../demo/overview";
import type { HostMetrics } from "../domain/overview";

export function useOverview() {
  const [metrics, setMetrics] = useState<HostMetrics | undefined>(demo ? sample : undefined);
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
  return { metrics, sampled };
}

import { resourceInventory, runtimeClient } from "../inventory";
import type { Runtime } from "../domain/runtimes";
import type { Resources } from "../domain/resources";

export function useResourceSummary(sources?: Runtime[]) {
  const [summary, set] = useState<{key: string; data?: Resources[]; issue?: string}>();
  const key = JSON.stringify(sources?.map(s => [s.engine, s.server]));
  useEffect(() => {
    if (!sources?.length) return;
    let active = true;
    Promise.all(sources.map(async source => {
      const data = await (demo ? resourceInventory() : runtimeClient(source.engine).resourceInventory());
      if (data.server !== source.server) throw Error("Runtime changed");
      return data;
    })).then(data => {
      if (active) set({key, data});
    }, () => {
      if (active) set({key, issue: "Open the resource pages to check individual runtimes."});
    });
    return () => { active = false; };
  }, [sources, key]);
  return summary?.key === key ? summary : undefined;
}
