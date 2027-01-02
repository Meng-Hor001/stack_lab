import { useEffect, useRef, useState } from "react";
import { removable } from "../domain/containers";
import { rowKey } from "../domain/runtimes";
import { label, type Container } from "../inventory";
import { bytes, memoryPercent, percent, type Usage } from "../domain/monitoring";
import { ContainerGlyph } from "./ContainerGlyph";
import { Icon } from "./Icon";
import { Status } from "./Status";

type RowAction = "start" | "stop" | "resume" | "restart" | "remove";

type Props = {
  visible: Container[];
  row: Container | undefined;
  busy: boolean;
  /** The containers that are starting, stopping or being deleted, with the word for it. */
  changing?: { keys: string[]; word: string };
  checked?: Set<string>;
  check?: (keys: string[], enabled: boolean) => void;
  select: (id: string) => void;
  /** Latest CPU and memory of a running container, when it could be read. */
  usage?: (row: Container) => Usage | undefined;
  action?: (id: string, verb: RowAction) => void;
  /** Opens the menu with every other action, anchored to the button. */
  more?: (id: string, button: HTMLButtonElement) => void;
  menu?: string;
  /** Names the engine on each row, for when several are connected. */
  engines?: boolean;
  /** Its containers need no label. */
  main?: string;
};

const size = (memory: number | null | undefined) => bytes(memory).join(" ").trim();

export function ContainerTable({ visible, row, busy, changing, select, action, checked, check, usage, more, menu, engines, main }: Props) {
  const selectedRow = useRef<HTMLDivElement>(null);
  const selectedKey = row && rowKey(row);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({block:"nearest"});
  }, [selectedKey]);
  type SortField = "name" | "state";
  const [sort, setSort] = useState<{field: SortField; direction: "asc" | "desc"}>();
  const value = (item: Container) => sort?.field === "state" ? label(item.state) : item.name;
  const sorted = sort ? [...visible].sort((a,b) => {
    const order = value(a).localeCompare(value(b), undefined, {numeric:true}) || a.name.localeCompare(b.name);
    return sort.direction === "asc" ? order : -order;
  }) : visible;
  function column(field: SortField, name: string) {
    const direction = sort?.field === field ? sort.direction : undefined;
    return <button className="plain column-sort" aria-label={"Sort by " + name}
      title={direction ? "Sorted " + (direction === "asc" ? "ascending" : "descending") : "Sort by " + name}
      data-sorted={!!direction}
      onClick={() => setSort(direction === "desc" ? undefined : {field, direction: direction ? "desc" : "asc"})}>
      {name}<Icon name={direction ?? "sort"} size={12}/>
    </button>;
  }
  const eligible = visible.map(rowKey);
  const count = eligible.filter(id => checked?.has(id)).length;
  const locked = busy || !check;
  return <div className="container-list" data-offline={!action}>
    <div className="container-heading container-grid">
      <label className="row-check"><input className="sl-check" type="checkbox"
        aria-label="Select all containers matching filters" disabled={locked || !eligible.length}
        checked={!!count && count === eligible.length}
        ref={node => { if (node) node.indeterminate = count > 0 && count < eligible.length; }}
        onChange={e => check?.(eligible, e.target.checked)}/></label>
      {column("name","Name")}{column("state","Status")}
      <span className="col-cpu" title="100% is one full CPU core">CPU</span><span className="col-memory">Memory</span>
      <span className="col-port">Port</span><span/>
    </div>
    {sorted.map(r => {
      const id = rowKey(r);
      const ports = r.state === "running" || r.state === "created" || r.state === "paused" ? r.ports : [];
      const active = r.state === "running";
      const used = usage?.(r);
      const full = memoryPercent(used);
      const nearLimit = full !== null && full >= 90;
      const verb: RowAction = r.state === "paused" ? "resume" : active ? "stop" : "start";
      const enabled = verb !== "start" || ["created","exited"].includes(r.state);
      const issue = r.startup_issue ? "Port conflict" : r.diagnosis?.short;
      const source = engines && r.runtime && r.runtime.engine !== main ? r.runtime.label + " · " : "";
      return <div key={id} ref={r === row ? selectedRow : undefined} data-selected={r === row} className="inventory-row container-grid">
        <label className="row-check"><input type="checkbox" className="sl-check"
          aria-label={"Select " + r.name} disabled={locked} checked={!!checked?.has(id)}
          onChange={e => check?.([id], e.target.checked)}/></label>
        <button className="row-open" aria-pressed={r === row} disabled={busy} onClick={() => select(id)}>
          <span className="row-name">
            <ContainerGlyph image={r.image} running={active}/>
            <span><b title={r.name}>{r.name}</b>
              {issue ? <small className="text-danger" title={r.startup_issue ?? r.diagnosis?.title}>{source}{issue}</small> : <small title={source + r.image}>{source}{r.image}</small>}</span>
          </span>
          <span className="row-state"><Status state={r.state} failed={!!issue && !active} doing={changing?.keys.includes(id) ? changing.word : undefined}/>
            {r.health === "unhealthy" && <small>Unhealthy</small>}</span>
          <span className="col-cpu">{percent(used?.cpu)}</span>
          <span className="col-memory" data-tone={nearLimit ? "amber" : undefined}
            title={used?.limit ? size(used.memory) + " of " + size(used.limit) + (nearLimit ? ". Almost at its memory limit" : "") : undefined}>
            {size(used?.memory)}{nearLimit && <small>Almost full</small>}</span>
          <span className="col-port" title={ports.map(p => p.host + " to " + p.target).join(", ")}>
            {ports[0] ? ":" + ports[0].host : "–"}{ports.length > 1 && <small> +{ports.length - 1}</small>}
          </span>
        </button>
        <div className="row-actions">
          <button data-action="restart" className="icon-btn" title={"Restart " + r.name} aria-label={"Restart " + r.name}
            disabled={!active || busy || !action} onClick={() => action?.(id,"restart")}><Icon name="refresh" size={16}/><span>Restart</span></button>
          <button data-action={verb} className="icon-btn" title={label(verb) + " " + r.name} aria-label={label(verb) + " " + r.name}
            disabled={!enabled || busy || !action} onClick={() => action?.(id,verb)}><Icon name={verb === "stop" ? "square" : "start"} size={16}/><span>{label(verb)}</span></button>
          <button data-action="remove" className="icon-btn" title={removable(r) ? "Delete " + r.name : "Stop " + r.name + " to delete it"} aria-label={"Delete " + r.name}
            disabled={!removable(r) || busy || !action} onClick={() => action?.(id,"remove")}><Icon name="trash" size={16}/><span>Delete</span></button>
          <button data-action="more" className="icon-btn" title="More actions" aria-label={"More actions for " + r.name} aria-haspopup="menu" aria-expanded={menu === id}
            disabled={busy || !more} onClick={e => more?.(id, e.currentTarget)}><Icon name="more" size={16}/></button>
        </div>
      </div>;
    })}
  </div>;
}
