import { useState, useEffect } from "react";
import {
  append,
  rate,
  simulate,
  windowMs,
  type Sample,
  type Point,
} from "./history";
import { demo, type Container } from "./inventory";
function chart(
  points: Point[],
  values: (number | null)[],
  name: string,
  unit: string,
  detail: string,
) {
  const max = Math.max(0.1, ...values.map((v) => v ?? 0));
  const end = points.at(-1)?.time ?? 0;
  const last = values.at(-1);
  const coords = values.map((v, i) =>
    v === null
      ? null
      : [300 - ((end - points[i].time) * 300) / windowMs, 78 - (73 * v) / max],
  );
  return (
    <section key={name}>
      <div className="bar">
        <h2>{name}</h2>
        <code className="push">
          {last == null ? "Unavailable" : last.toFixed(1) + " " + unit}
        </code>
      </div>
      <svg
        role="img"
        aria-label={name + " over five minutes"}
        viewBox="0 0 300 82"
        preserveAspectRatio="none"
      >
        {[5, 41, 78].map((y) => (
          <line key={y} x1="0" x2="300" y1={y} y2={y} stroke="#314150" />
        ))}
        {coords.map((p, i) => {
          if (!p) return null;
          const prev = coords[i - 1];
          return prev &&
            points[i].time - points[i - 1].time < 6000 &&
            points[i].sample?.started === points[i - 1].sample?.started ? (
            <line
              key={i}
              x1={prev[0]}
              y1={prev[1]}
              x2={p[0]}
              y2={p[1]}
              stroke="#79e0c3"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            <circle key={i} cx={p[0]} cy={p[1]} r="2" fill="#79e0c3" />
          );
        })}
      </svg>
      <footer>{detail}</footer>
    </section>
  );
}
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
          : await window.__TAURI__!.core.invoke<Sample>("container_stats", {
              id: row.id,
            });
        if (active && !document.hidden) {
          update((old) => append(old, sample));
          report("");
        }
      } catch (e) {
        if (active) {
          update((old) => append(old, null));
          report("Data gap · " + String(e));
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
    <section className="monitor">
      <div className="bar">
        <h2>Metrics · {row.name}</h2>
        <code>{demo ? "Simulated" : "Local Docker"} · 5 min · 2 s</code>
        <span role="status">
          {row.state !== "running"
            ? "Unavailable while stopped"
            : error ||
              (last
                ? new Date(last.read).toLocaleTimeString()
                : "Waiting for sample…")}
        </span>
        <button
          className="push"
          disabled={row.state !== "running"}
          onClick={() => pause(!paused)}
        >
          {paused ? "Resume" : "Pause"}
        </button>
        <button onClick={close}>Back to request</button>
      </div>
      <div className="charts">
        {chart(
          points,
          points.map((p) => p.sample?.cpu ?? null),
          "CPU",
          "%",
          "100% = one CPU core",
        )}
        {chart(
          points,
          points.map((p) =>
            p.sample?.memory == null ? null : p.sample.memory / 1048576,
          ),
          "Memory",
          "MiB",
          "Limit · " + mib(last?.limit),
        )}
        {(["rx", "tx", "disk_read", "disk_write"] as const).map((key, i) =>
          chart(
            points,
            points.map((p, j) => {
              const n = rate(points[j - 1], p, key);
              return n === null ? null : n / 1024;
            }),
            ["Network received", "Network sent", "Disk read", "Disk written"][
              i
            ],
            "KiB/s",
            "Cumulative · " + mib(last?.[key]),
          ),
        )}
      </div>
    </section>
  );
}
