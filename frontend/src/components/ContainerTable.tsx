import { rowKey } from "../domain/runtimes";
import { demo, type Container } from "../inventory";
import { Status } from "./Status";

type Props = {
  visible: Container[];
  row: Container | undefined;
  busy: boolean;
  workspace?: { pins: Set<string>; pending: boolean; toggle: (id: string) => void };
  select: (id: string) => void;
};

export function ContainerTable({ visible, row, busy, select, workspace }: Props) {
  return (
    <div className={workspace ? "min-w-[944px]" : "min-w-[820px]"}>
      <div className="sticky top-0 z-1 flex bg-panel">
      <div className="grid w-full grid-cols-[minmax(0,211fr)_minmax(0,226fr)_minmax(0,126fr)_minmax(0,151fr)_minmax(120px,120fr)] items-center border-b border-line px-5 *:truncate *:pr-1.5 h-8 bg-panel text-soft text-base">
        {["Name", "Image", "State", "Published port", "ID"].map(
          (s) => (
            <b key={s}>{s}</b>
          ),
        )}
      </div>
      {workspace && <b className="w-32 shrink-0 border-b border-line text-center text-soft leading-8">Workspace</b>}
      </div>
      {visible.map((r) => (
        <div key={rowKey(r)} className="flex even:bg-panel">
        <button
          className="grid w-full grid-cols-[minmax(0,211fr)_minmax(0,226fr)_minmax(0,126fr)_minmax(0,151fr)_minmax(120px,120fr)] items-center border-b border-line px-5 *:truncate *:pr-1.5 h-14 gap-0 rounded-none border-x-0 border-t-0 bg-transparent text-left aria-pressed:bg-[#183b3c]! aria-pressed:shadow-[inset_2px_0_var(--color-mint)] [&_code:not(:last-child)]:text-soft [&_code:last-child]:pr-0 aria-pressed:[&>code:nth-child(4)]:text-mint!"
          aria-pressed={r === row}
          disabled={busy}
          onClick={() => select(rowKey(r))}
        >
          <span title={r.name}>
            <img
              alt=""
              src={
                r === row ? "/icons/selected.svg" : "/icons/cube.svg"
              }
            />
            <span className="min-w-0 block!">
              <b className="block truncate">{r.name}</b>
              {r.runtime && <small className="block text-mint">{r.runtime.label}{r.compose_project && " · " + r.compose_project}</small>}
            </span>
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
        {workspace && <div className="flex w-32 shrink-0 items-center justify-center border-b border-line">
          <button className="h-7 w-24 text-sm aria-pressed:text-mint"
            disabled={busy || workspace.pending}
            aria-label={(workspace.pins.has(r.id) ? "Remove " : "Add ") + r.name + " workspace reference"}
            aria-pressed={workspace.pins.has(r.id)} onClick={() => workspace.toggle(r.id)}>
            {workspace.pins.has(r.id) ? "Remove" : "+ Add"}
          </button>
        </div>}
        </div>
      ))}
    </div>
  );
}
