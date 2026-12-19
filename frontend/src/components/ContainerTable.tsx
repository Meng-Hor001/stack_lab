import { useEffect, useRef, useState } from "react";
import { rowKey } from "../domain/runtimes";
import { label, type Action, type Container } from "../inventory";
import { batchTargets, removable } from "../domain/containers";
import { Icon } from "./Icon";
import { Status } from "./Status";

type RowAction = Action | "resume";

type Props = {
  visible: Container[];
  row: Container | undefined;
  busy: boolean;
  batch?: (action: "stop" | "remove", targets: Container[]) => void;
  reload?: () => void;
  checked?: Set<string>;
  check?: (keys: string[], enabled: boolean) => void;
  workspace?: { pins: Set<string>; pending: boolean; toggle: (id: string) => void };
  select: (id: string) => void;
  action?: (id: string, verb: RowAction) => void;
};

const icons: Record<RowAction, string> = {
  resume: "M5 3L16 10L5 17Z",
  start: "M5 3L16 10L5 17Z",
  stop: "M4 4H16V16H4Z",
  restart: "M3 9a7 7 0 1 1 2 6M3 3v6h6",
  remove: "M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12M9 8v6m2-6v6",
};

function groupRows(rows: Container[]) {
  const groups = new Map<string, Container[]>();
  for (const row of rows) {
    const key = row.compose_project
      ? JSON.stringify(["project", row.runtime?.engine, row.runtime?.server, row.compose_project])
      : JSON.stringify(["container", rowKey(row)]);
    const members = groups.get(key);
    if (members) members.push(row);
    else groups.set(key, [row]);
  }
  return Array.from(groups);
}

const grid = "container-columns grid grid-cols-[minmax(0,1.5fr)_112px_minmax(0,1.1fr)_minmax(0,1fr)_108px] items-center text-left px-4 gap-3";
export function ContainerTable({ visible, row, busy, select, workspace, action, checked, check, batch, reload }: Props) {
  const selectedRow = useRef<HTMLDivElement>(null);
  const selectedKey = row && rowKey(row);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({block:"nearest"});
  }, [selectedKey]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  type SortField = "name" | "state" | "image";
  const [sort, setSort] = useState<{field: SortField; direction: "asc" | "desc"}>();
  const value = (item: Container) => sort?.field === "state" ? label(item.state) :
    sort?.field === "image" ? item.image : item.compose_project || item.name;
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
      {name}<Icon name={direction ?? "sort"} size={13}/>
    </button>;
  }
  const eligible = visible.map(rowKey);
  const count = eligible.filter(id => checked?.has(id)).length;
  return <div className="container-list text-sm">
    <div className="container-heading sticky top-0 z-1 flex items-center border-y border-line bg-panel text-soft">
      {check && <label className="row-check"><input className="sl-check" type="checkbox"
        aria-label="Select all containers matching filters" disabled={busy || !eligible.length}
        checked={!!count && count === eligible.length}
        ref={node => { if (node) node.indeterminate = count > 0 && count < eligible.length; }}
        onChange={e => check(eligible, e.target.checked)}/></label>}
      <div className={grid + " flex-1 h-10"}>
        {column("name","Name")}{column("state","Status")}{column("image","Image")}
        <b>Ports</b><b>Container ID</b>
      </div>
      <b className="w-32 text-center">{workspace ? "Workspace" : "Actions"}</b>
    </div>
    {groupRows(sorted).map(([key, members]) => {
      const first = members[0];
      const project = first.compose_project;
      const open = !collapsed.has(key);
      const marked = members.filter(item => checked?.has(rowKey(item)));
      const scope = marked.length ? marked : members;
      const stop = batchTargets(scope, "stop");
      const remove = batchTargets(scope, "remove");
      return <div key={key}>
        {project && <div className="compose-row flex flex-wrap items-center gap-2 border-b border-line bg-raised py-1.5 pr-3">
          {check && <label className="row-check"><input type="checkbox" className="sl-check"
            aria-label={"Select project " + project} disabled={busy}
            checked={marked.length === members.length}
            ref={node => { if (node) node.indeterminate = marked.length > 0 && marked.length < members.length; }}
            onChange={e => check(members.map(rowKey), e.target.checked)}/></label>}
          <button className="plain flex h-10 min-w-0 flex-1 justify-start!"
          aria-expanded={open} onClick={() => setCollapsed(old => {
            const next = new Set(old);
            if (open) next.add(key); else next.delete(key);
            return next;
          })}>
          <img alt="" className={open ? "" : "-rotate-90"} src="/icons/chevron.svg" />
          <img alt="" src="/icons/containers.svg" />
          <strong className="truncate text-lg font-semibold" title={project}>{project}</strong>
          <small className="rounded-md border border-edge px-2 py-0.5 text-[15px] text-soft">Compose</small>
          <small className="truncate text-[15px] text-soft">{first.runtime?.label ?? "Demo"}</small>
          <span className="ml-auto shrink-0 text-[15px] text-soft">{members.filter(r => r.state === "running").length} of {members.length} running</span>
          </button>
          {batch && <div className="compose-actions ml-auto flex gap-2 text-[15px]">
            <button className="bg-panel text-amber-200" disabled={busy || !stop.length}
              aria-label={"Stop running containers in " + project} onClick={() => batch("stop",stop)}>Stop ({stop.length})</button>
            <button className="border-danger/25 bg-danger/10 text-danger" disabled={busy || !remove.length}
              aria-label={"Delete stopped containers in " + project} onClick={() => batch("remove",remove)}>Delete ({remove.length})</button>
            <button className="bg-panel" disabled={busy} aria-label={"Refresh " + project} onClick={reload}>
              <img src="/icons/refresh.svg" alt=""/>Refresh
            </button>
          </div>}
        </div>}
        {open && members.map(r => {
          const id = rowKey(r);
          const ports = r.ports.map(p => p.host + ":" + p.target.split("/")[0]).join(", ");
          const active = r.state === "running";
          const actions: RowAction[] = [r.state === "paused" ? "resume" : active ? "stop" : "start", "restart", "remove"];
          return <div key={id} ref={r === row ? selectedRow : undefined} data-selected={r === row} className="inventory-row flex items-center border-b border-line">
            {check && <label className="row-check"><input type="checkbox" className="sl-check"
              aria-label={"Select " + r.name}
              disabled={busy} checked={!!checked?.has(id)}
              onChange={e => check([id], e.target.checked)}/></label>}
            <button className={grid + " flex-1 rounded-none border-0 bg-transparent"}
              aria-pressed={r === row} disabled={busy} onClick={() => select(id)}>
              <span className={project ? "min-w-0 pl-5" : "min-w-0"}>
                <span className="container-glyph" data-running={active}><Icon name="cube" size={18}/></span>
                <span className="container-name block! min-w-0">
                  <b className="block truncate" title={r.name}>{r.name}</b>
                  <small className="block truncate text-muted">{r.compose_service || r.runtime?.label || "Demo"}</small>
                </span>
              </span>
              <span className="block!"><Status state={r.state} />
                {r.startup_issue ? <small className="text-danger">Port conflict</small> :
                  r.health === "unhealthy" && <small className="text-danger">Unhealthy</small>}
              </span>
              <code className="truncate" title={r.image}>{r.image}</code>
              <code className="truncate" data-port={!!ports} title={ports}>{ports || "—"}</code>
              <code title={r.id}>{r.id.slice(0,12)}</code>
            </button>
            <div className="row-actions flex w-32 justify-center gap-1">
              {workspace ? <button disabled={busy || workspace.pending}
                aria-pressed={workspace.pins.has(r.id)} onClick={() => workspace.toggle(r.id)}>
                {workspace.pins.has(r.id) ? "Remove" : "+ Add"}
              </button> : actions.map(verb => {
                const enabled = verb === "remove" ? removable(r)
                  : verb === "resume" ? r.state === "paused"
                  : verb === "start" ? ["created","exited"].includes(r.state) : active;
                const title = label(verb) + " " + r.name;
                return <button key={verb} data-action={verb} className="plain w-8 px-0!"
                  title={title} aria-label={title} disabled={!enabled || busy || !action} onClick={() => action?.(id,verb)}>
                  <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                    <path d={icons[verb]} />
                  </svg>
                </button>;
              })}
            </div>
          </div>;
        })}
      </div>;
    })}
  </div>;
}
