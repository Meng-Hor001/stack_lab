import { demo, type Container } from "../inventory";
import { Status } from "./Status";

type Props = {
  visible: Container[];
  row: Container | undefined;
  busy: boolean;
  select: (id: string) => void;
};

export function ContainerTable({ visible, row, busy, select }: Props) {
  return (
    <div className="min-w-[820px]">
      <div className="grid w-full grid-cols-[minmax(0,211fr)_minmax(0,226fr)_minmax(0,126fr)_minmax(0,151fr)_minmax(120px,120fr)] items-center border-b border-line px-5 *:truncate *:pr-1.5 sticky top-0 z-1 h-8 bg-panel text-soft text-base">
        {["Name", "Image", "State", "Published port", "ID"].map(
          (s) => (
            <b key={s}>{s}</b>
          ),
        )}
      </div>
      {visible.map((r) => (
        <button
          key={r.id}
          className="grid w-full grid-cols-[minmax(0,211fr)_minmax(0,226fr)_minmax(0,126fr)_minmax(0,151fr)_minmax(120px,120fr)] items-center border-b border-line px-5 *:truncate *:pr-1.5 h-10 gap-0 rounded-none border-x-0 border-t-0 bg-transparent text-left odd:bg-panel aria-pressed:bg-[#183b3c]! aria-pressed:shadow-[inset_2px_0_var(--color-mint)] [&_code:not(:last-child)]:text-soft [&_code:last-child]:pr-0 aria-pressed:[&>code:nth-child(4)]:text-mint!"
          aria-pressed={r === row}
          disabled={busy}
          onClick={() => select(r.id)}
        >
          <span title={r.name}>
            <img
              alt=""
              src={
                r === row ? "/icons/selected.svg" : "/icons/cube.svg"
              }
            />
            <b className="truncate">{r.name}</b>
          </span>
          <code title={r.image}>{r.image}</code>
          <Status state={r.state} />
          <code>
            {r.ports
              .map((p) => p.host + " → " + p.target.split("/")[0])
              .join(", ") ||
              (demo && ["orders-db", "redis-cache"].includes(r.name)
                ? "Internal only"
                : "None")}
          </code>
          <code>{r.id.slice(0, 12)}</code>
        </button>
      ))}
    </div>
  );
}
