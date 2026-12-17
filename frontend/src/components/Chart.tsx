import { windowMs, type Point } from "../domain/history";

export function Chart({ points, values, name, unit, detail }: {
  points: Point[];
  values: (number | null)[];
  name: string;
  unit: string;
  detail: string;
}) {
  const max = Math.max(0.1, ...values.map((v) => v ?? 0));
  const end = points.at(-1)?.time ?? 0;
  const last = values.at(-1);
  const coords = values.map((v, i) =>
    v === null
      ? null
      : [300 - ((end - points[i].time) * 300) / windowMs, 78 - (73 * v) / max],
  );
  return (
    <section className="grid grid-rows-[44px_1fr_36px] bg-canvas">
      <div className="panel-bar h-11! bg-transparent!">
        <h2>{name}</h2>
        <code className="ml-auto text-mint">
          {last == null ? "Unavailable" : last.toFixed(1) + " " + unit}
        </code>
      </div>
      <svg className="mx-5 h-full min-h-0 w-[calc(100%-40px)]"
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
