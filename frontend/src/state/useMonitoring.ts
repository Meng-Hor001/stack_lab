import { useEffect, useRef, useState } from "react";
import { demo, desktop, inventory, runtimeClient } from "../inventory";
import { demoUsage } from "../demo/monitoring";
import { alertKey, alerts, everyMs, readRules, record, type Alert, type FleetUsage, type Series, type Source } from "../domain/monitoring";
import type { Runtime } from "../domain/runtimes";

const key = "stacklab.monitoring.v1";

/** Samples every connected runtime while Monitoring or the container list is open, or all the time when the user asks for it. */
export function useMonitoring(sources: Runtime[], visible: boolean, listing: boolean, raised: (alert: Alert) => void) {
  const [series, setSeries] = useState(() => new Map<string, Series>());
  const [settings, setSettings] = useState(() => readRules(window.localStorage?.getItem(key)));
  const [paused, pause] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [omitted, omit] = useState(0);
  const [updated, stamp] = useState(0);
  const [log, setLog] = useState<Alert[]>([]);
  const live = useRef({ series, settings, sources, raised, visible });
  live.current = { ...live.current, settings, sources, raised, visible };
  const connected = sources.length > 0;
  const firing = useRef(new Set<string>());
  // Pause freezes the Monitoring page only. The container list keeps its values current.
  const on = (desktop || demo) && (listing || !paused && (visible || settings.background));

  useEffect(() => {
    if (!on) return;
    let active = true, timer = 0;
    function add(passes: { source: Source; result: FleetUsage | null }[], time: number) {
      live.current.series = record(live.current.series, passes, time);
    }
    function publish(time: number) {
      const { series, settings, raised, visible } = live.current;
      setSeries(series);
      stamp(time);
      const current = alerts(series.values(), settings);
      for (const alert of current) if (!firing.current.has(alertKey(alert))) {
        setLog(old => [alert, ...old].slice(0, 50));
        // The container list reads usage too, but notices still need Monitoring or background monitoring.
        if (visible || settings.background) raised(alert);
      }
      firing.current = new Set(current.map(alertKey));
    }
    async function poll() {
      if (!document.hidden || live.current.settings.background) {
        const targets: Source[] = live.current.sources.map(({ engine, server, label }) => ({ engine, server, label }));
        if (!targets.length) {
          // Everything disconnected: mark the history as stopped instead of showing old values as current.
          if (live.current.series.size) { const time = Date.now(); add([], time); setFailed([]); omit(0); publish(time); }
        } else if (demo) {
          const { rows } = await inventory();
          if (!active) return;
          // Start the demo with an hour of history so every range has data.
          if (!live.current.series.size) for (let time = Date.now() - 3600000 + everyMs; time < Date.now() - everyMs; time += everyMs)
            add([{ source: targets[0], result: demoUsage(rows, time) }], time);
          const time = Date.now();
          add([{ source: targets[0], result: demoUsage(rows, time) }], time);
          publish(time);
        } else {
          const results = await Promise.allSettled(targets.map(async source => {
            const result = await runtimeClient(source.engine).containerUsage();
            if (result.server !== source.server) throw Error("Runtime changed");
            return result;
          }));
          if (!active) return;
          const passes = results.map((result, i) => ({ source: targets[i], result: result.status === "fulfilled" ? result.value : null }));
          const time = Date.now();
          add(passes, time);
          setFailed(passes.filter(pass => !pass.result).map(pass => pass.source.label));
          omit(passes.reduce((n, { result }) => n + (result ? result.running - result.readings.length : 0), 0));
          publish(time);
        }
      }
      if (active) timer = window.setTimeout(poll, everyMs);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [on, connected]);

  return {
    series, settings, paused, pause, failed, omitted, updated, log,
    active: alerts(series.values(), settings),
    save(next: typeof settings) {
      firing.current.clear();
      setSettings(next);
      try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the settings for this session. */ }
    },
  };
}
export type Monitoring = ReturnType<typeof useMonitoring>;
