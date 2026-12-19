import { windowMs, type Point } from "../domain/history";

/** CPU line for the last five minutes. A missing sample leaves a gap instead of a guessed value. */
export function Chart({ points, values }: { points: Point[]; values: (number | null)[] }) {
  const peak = Math.max(0, ...values.map(v => v ?? 0));
  const max = [4, 8, 20, 40, 60, 80, 100, 200, 400, 800, 1600].find(n => n >= peak) ?? Math.ceil(peak / 400) * 400;
  const end = points.at(-1)?.time ?? 0;
  const runs: [number, number][][] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    const joined = i > 0 && values[i - 1] !== null && points[i].time - points[i - 1].time < 6000 &&
      points[i].sample?.started === points[i - 1].sample?.started;
    const at: [number, number] = [760 - (end - points[i].time) * 760 / windowMs, 240 - 240 * v / max];
    if (joined) runs[runs.length - 1].push(at); else runs.push([at]);
  });
  const path = (run: [number, number][]) => "M" + run.map(p => p.map(n => n.toFixed(1)).join(" ")).join("L");
  const last = values.at(-1) == null ? undefined : runs.at(-1)?.at(-1);
  return <div className="metrics-chart">
    <div>{[4, 3, 2, 1, 0].map(n => <span key={n}>{Number((max * n / 4).toFixed(1))}%</span>)}</div>
    <div>
      <div className="metrics-plot">
        <svg role="img" aria-label="CPU over five minutes" viewBox="0 0 760 240" preserveAspectRatio="none">
          {[0, 60, 120, 180, 240].map(y => <path key={y} d={"M0 " + y + "H760"} stroke="var(--color-line)" vectorEffect="non-scaling-stroke"/>)}
          {runs.map((run, i) => <g key={i}>
            <path d={path(run) + "L" + run[run.length - 1][0] + " 240L" + run[0][0] + " 240Z"} fill="var(--color-mint)" opacity=".1"/>
            <path d={path(run)} fill="none" stroke="var(--color-mint)" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/></g>)}
        </svg>
        {last && <i style={{ left: last[0] / 7.6 + "%", top: last[1] / 2.4 + "%" }}/>}
      </div>
      <div>{["5 min ago", "4 min", "3 min", "2 min", "1 min", "Now"].map(t => <span key={t}>{t}</span>)}</div>
    </div>
  </div>;
}
