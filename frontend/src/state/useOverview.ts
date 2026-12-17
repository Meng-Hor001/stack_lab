import { useEffect, useState } from "react";
import { demo, desktop, hostMetrics, resourceInventory } from "../inventory";
import { sample } from "../demo/overview";
import type { HostMetrics } from "../domain/overview";
import type { Resources } from "../domain/resources";
import { commandError } from "../ipc/errors";

export function useOverview(server: string, busy: boolean, revision: string) {
  const [metrics, setMetrics] = useState<HostMetrics | undefined>(demo ? sample : undefined);
  const [resources, setResources] = useState<Resources>();
  const [issue, report] = useState("");
  const [sampled, stamp] = useState("");
  useEffect(() => {
    if (!server || busy) return;
    let active = true;
    report("");
    resourceInventory().then(data => {
      if (!active) return;
      if (data.server !== server) { report("Engine identity changed. Refresh inventory."); return; }
      setResources(data);
    }, error => { if (active) report(commandError(error).message); });
    return () => { active = false; };
  }, [server, busy, revision]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let timer: number;
    async function poll() {
      if (!document.hidden) {
        try {
          const data = await hostMetrics();
          if (!active) return;
          setMetrics(data);
          stamp(new Date().toISOString().slice(11, 19) + " UTC");
        } catch {
          if (active) { setMetrics(undefined); stamp(""); }
        }
      }
      if (active) timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [revision]);
  return { metrics, resources: resources?.server === server && !issue ? resources : undefined, issue, sampled };
}
