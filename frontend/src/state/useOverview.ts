import { useEffect, useState } from "react";
import { demo, desktop, dockerDesktop, hostMetrics } from "../inventory";
import { sample } from "../demo/overview";
import type { HostMetrics } from "../domain/overview";

export function useOverview() {
  const [metrics, setMetrics] = useState<HostMetrics | undefined>(demo ? sample : undefined);
  const [history, update] = useState<HostMetrics[]>([]);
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
          update(old => [...old.slice(-19), data]);
          stamp(new Date().toLocaleTimeString());
        } catch {
          if (active) { setMetrics(undefined); update([]); stamp(""); }
        }
      } else if (active) {
        update([]);
        setMetrics(undefined);
        stamp("");
      }
      if (active) timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);
  return { metrics, history, sampled };
}
