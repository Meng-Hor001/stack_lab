import { useId, useState } from "react";
import { axisMax, gapMs, runs, type Measure, type Usage } from "../domain/monitoring";
import "./UsageChart.css";

type Line = { measure: Measure; name: string; tone: "mint" | "blue" };
const width = 600, height = 120;

/** One measure over time, or two that share a unit. Missing samples leave a gap. */
export function UsageChart({ title, points, lines, range, now, format, binary = false }: {
  title: string; points: Usage[]; lines: Line[]; range: number; now: number; format: (value: number | null) => string; binary?: boolean;
}) {
  const label = useId();
  const [picked, pick] = useState<number | null>(null);
  const shown = points.filter(point => now - point.time <= range);
  const max = axisMax(Math.max(0, ...shown.flatMap(point => lines.map(line => point[line.measure] ?? 0))), binary);
  const x = (time: number) => width * (1 - (now - time) / range);
  const y = (value: number) => height - height * value / max;
  const near = picked === null ? undefined : shown.reduce<Usage | undefined>((best, point) =>
    !best || Math.abs(point.time - picked) < Math.abs(best.time - picked) ? point : best, undefined);
  const point = near && Math.abs(near.time - picked!) <= Math.max(gapMs, range / 40) ? near : undefined;
  const last = shown.at(-1);
  function step(event: React.KeyboardEvent) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "Escape") pick(null);
    if (!move || !shown.length) return;
    event.preventDefault();
    const at = point ? shown.indexOf(point) + move : shown.length - 1;
    pick(shown[Math.max(0, Math.min(shown.length - 1, at))].time);
  }
  const minutes = range / 60000;
  return <section className="usage-chart">
    <header><h3 id={label}>{title}</h3>
      {lines.map(line => <span key={line.measure} data-tone={line.tone}>{lines.length > 1 && <><i/>{line.name}</>}
        <b>{format((point ?? last)?.[line.measure] ?? null)}</b></span>)}</header>
    <div className="usage-plot" tabIndex={0} role="group" aria-labelledby={label} aria-description="Use the left and right arrow keys to read values"
      onKeyDown={step} onBlur={() => pick(null)} onPointerLeave={() => pick(null)}
      onPointerMove={event => {
        const box = event.currentTarget.getBoundingClientRect();
        pick(now - range * (1 - (event.clientX - box.left) / box.width));
      }}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {[0, .5, 1].map(part => <path key={part} d={`M0 ${height * part}H${width}`} stroke="var(--color-line)" vectorEffect="non-scaling-stroke"/>)}
        {lines.flatMap(line => runs(shown, line.measure).map((run, i) =>
          <path key={line.measure + i} fill="none" stroke={`var(--color-${line.tone})`} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
            strokeDasharray={line.tone === "blue" ? "5 4" : undefined}
            d={"M" + run.map(({ time, value }) => x(time).toFixed(1) + " " + y(value).toFixed(1)).join("L") + (run.length === 1 ? "h.1" : "")}/>))}
      </svg>
      <small>{format(max)}</small><small>{format(max / 2)}</small>
      {!shown.some(entry => lines.some(line => entry[line.measure] !== null)) && <p>{shown.length > 2 ? "The engine does not report this value" : "Waiting for two readings…"}</p>}
      {point && <>
        <i className="usage-cursor" style={{ left: x(point.time) / width * 100 + "%" }}/>
        {lines.map(line => point[line.measure] !== null && <i key={line.measure} className="usage-dot" data-tone={line.tone}
          style={{ left: x(point.time) / width * 100 + "%", top: y(point[line.measure]!) / height * 100 + "%" }}/>)}
        <div className="usage-tip" role="status" data-side={x(point.time) > width / 2 ? "left" : "right"} style={{ left: x(point.time) / width * 100 + "%" }}>
          <small>{new Date(point.time).toLocaleTimeString()}</small>
          {lines.map(line => <span key={line.measure} data-tone={line.tone}><i/><b>{format(point[line.measure])}</b>{line.name}</span>)}
        </div>
      </>}
    </div>
    <footer><span>{minutes} min ago</span><span>Now</span></footer>
  </section>;
}

/** Recent shape only. The exact value is always printed next to it. */
export function Sparkline({ points, measure, now }: { points: Usage[]; measure: Measure; now: number }) {
  const range = 300000;
  const shown = points.filter(point => now - point.time <= range);
  const max = Math.max(1, ...shown.map(point => point[measure] ?? 0));
  return <svg className="sparkline" viewBox="0 0 72 20" preserveAspectRatio="none" aria-hidden="true">
    {runs(shown, measure).map((run, i) => <path key={i} fill="none" stroke="var(--color-mint)" strokeWidth="1.5" vectorEffect="non-scaling-stroke"
      d={"M" + run.map(({ time, value }) => (72 * (1 - (now - time) / range)).toFixed(1) + " " + (19 - 18 * value / max).toFixed(1)).join("L")}/>)}
  </svg>;
}
