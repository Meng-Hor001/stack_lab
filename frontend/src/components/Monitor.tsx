import { commandError } from "../ipc/errors";
import { simulate } from "../demo/metrics";
import { useState, useEffect } from "react";
import {
  append,
  rate,
  type Point,
} from "../domain/history";
import { demo, runtimeClient, engine, engineLabel, type Container } from "../inventory";
import { Chart } from "./Chart";

const mib = (v: number | null | undefined) =>
  v == null ? "Unavailable" : (v / 1048576).toFixed(1) + " MiB";
export function Monitor({ row, close }: { row: Container; close: () => void }) {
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
          report("Data gap · " + commandError(e).message);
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
  return (
    <section className="overflow-auto border-t border-edge bg-field">
      <div className="panel-bar overflow-auto whitespace-nowrap">
        <h2>Metrics · {row.name}</h2>
        <code>{demo ? "Simulated" : row.runtime?.label ?? engineLabel} · 5 min · 2 s</code>
        <span role="status">
          {row.state !== "running"
            ? "Unavailable while stopped"
            : paused ? "Paused" : error ||
              (last
                ? new Date(last.read).toLocaleTimeString()
                : "Waiting for sample…")}
        </span>
        <button
          className="ml-auto"
          disabled={row.state !== "running"}
          onClick={() => pause(!paused)}
        >
          {paused ? "Resume" : "Pause"}
        </button>
        <button onClick={close}>Back to logs</button>
      </div>
      <div className="grid h-[calc(100%-48px)] auto-rows-[minmax(180px,1fr)] grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-px bg-line max-[1051px]:h-auto max-[1051px]:grid-cols-[repeat(2,minmax(240px,1fr))]">
        <Chart points={points} values={points.map((p) => p.sample?.cpu ?? null)}
          name="CPU" unit="%" detail="100% = one CPU core" />
        <Chart points={points}
          values={points.map((p) => p.sample?.memory == null ? null : p.sample.memory / 1048576)}
          name="Memory" unit="MiB" detail={"Limit · " + mib(last?.limit)} />
        {(["rx", "tx", "disk_read", "disk_write"] as const).map((key, i) => (
          <Chart key={key} points={points}
            values={points.map((p, j) => {
              const n = rate(points[j - 1], p, key);
              return n === null ? null : n / 1024;
            })}
            name={["Network received", "Network sent", "Disk read", "Disk written"][i]}
            unit="KiB/s" detail={"Cumulative · " + mib(last?.[key])}
          />
        ))}
      </div>
    </section>
  );
}
