import { commandError } from "../ipc/errors";
import { simulate } from "../demo/metrics";
import { useState, useEffect } from "react";
import {
  append,
  rate,
  type Point,
} from "../domain/history";
import { demo, runtimeClient, engine, type Container } from "../inventory";
import { Icon } from "./Icon";
import { Chart } from "./Chart";

const mib = (v: number | null | undefined) =>
  v == null ? "Unavailable" : (v / 1048576).toFixed(1) + " MiB";
export function Monitor({ row, back, close }: { row: Container; back: () => void; close: () => void }) {
  const [points, update] = useState<Point[]>(() =>
    demo && row.state === "running"
      ? Array.from({ length: 149 }, (_, i) => {
          const time = Date.now() - (149 - i) * 2000;
          return { time, sample: simulate(time) };
        })
      : [],
  );
  const [paused, pause] = useState(false),
    [error, report] = useState("");
  useEffect(() => {
    if (paused || row.state !== "running") return;
    let active = true,
      busy = false;
    async function tick() {
      if (!active || busy || document.hidden) return;
      busy = true;
      try {
        const sample = demo
          ? simulate(Date.now())
          : await runtimeClient(row.runtime?.engine ?? engine).containerStats(row.id);
        if (active && !document.hidden) {
          update((old) => append(old, sample));
          report("");
        }
      } catch (e) {
        if (active) {
          update((old) => append(old, null));
          report("Data gap: " + commandError(e).message);
        }
      } finally {
        busy = false;
      }
    }
    void tick();
    const timer = setInterval(tick, 2000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [paused, row.id, row.state]);
  const last = points.at(-1)?.sample;
  const running = row.state === "running";
  const cards = [
    { name: "Memory", value: last?.memory == null ? null : last.memory / 1048576, unit: "MiB", detail: last?.limit ? "Limit " + mib(last.limit) : "No limit set" },
    ...(["rx", "tx", "disk_read", "disk_write"] as const).map((key, i) => {
      const n = points.length > 1 ? rate(points[points.length - 2], points[points.length - 1], key) : null;
      return { name: ["Network received", "Network sent", "Disk read", "Disk written"][i], unit: "KiB/s",
        value: n === null ? null : n / 1024, detail: last?.[key] == null ? "No reading returned" : mib(last[key]) + " total" };
    }),
  ];
  return <section className="dock" aria-label={"Metrics for " + row.name}>
    <div className="dock-head">
      <h2>Metrics</h2><code>{row.name}</code><small>Last 5 min, every 2 s{demo && ", simulated"}</small>
      <small role="status" className={error ? "text-amber" : ""}>{!running ? "Unavailable while stopped" : error || (paused ? "Paused" : last ? "" : "Waiting for sample…")}</small>
      <div className="spacer"/>
      <button className="btn ghost" disabled={!running} data-resume={paused} onClick={() => pause(!paused)}>{paused ? "Resume" : "Pause"}</button>
      <button className="btn ghost" onClick={back}>Back to logs</button>
      <button className="icon-btn" aria-label="Close metrics" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <div className="metrics-body">
      <div><div className="metrics-figure"><strong>{last?.cpu == null ? <em>Unavailable</em> : last.cpu.toFixed(1) + "%"}</strong>CPU, where 100% is one core</div>
        <Chart points={points} values={points.map(p => p.sample?.cpu ?? null)}/></div>
      <div>{cards.map(card => <div key={card.name}><div><b>{card.name}</b><small>{card.detail}</small></div>
        {card.value === null ? <em>Unavailable</em> : <span><strong>{card.value.toFixed(1)}</strong>{card.unit}</span>}</div>)}</div>
    </div>
  </section>;
}
