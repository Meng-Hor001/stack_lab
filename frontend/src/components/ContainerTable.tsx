import { useEffect, useRef, useState } from "react";
import { rowKey } from "../domain/runtimes";
import { label, type Container } from "../inventory";
import { batchTargets } from "../domain/containers";
import { copyable } from "../domain/copyProgress";
import { bytes, memoryPercent, percent, sumUsage, type Usage } from "../domain/monitoring";
import { closeProject, useClosedProjects } from "../state/preferences";
import { Icon } from "./Icon";
import { Status } from "./Status";

type RowAction = "start" | "stop" | "resume";

type Props = {
  visible: Container[];
  row: Container | undefined;
  busy: boolean;
  batch?: (action: "stop" | "remove", targets: Container[]) => void;
  reload?: () => void;
  /** Every container of a project that can move to StackLab Engine, or undefined when it cannot. */
  project?: (row: Container) => Container[] | undefined;
  copy?: (rows: Container[]) => void;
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
};

const size = (memory: number | null | undefined) => bytes(memory).join(" ").trim();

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

export function ContainerTable({ visible, row, busy, select, action, checked, check, batch, reload, project: whole, copy, usage, more, menu, engines }: Props) {
  const selectedRow = useRef<HTMLDivElement>(null);
  const selectedKey = row && rowKey(row);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({block:"nearest"});
  }, [selectedKey]);
  const collapsed = useClosedProjects();
  type SortField = "name" | "state";
  const [sort, setSort] = useState<{field: SortField; direction: "asc" | "desc"}>();
  const value = (item: Container) => sort?.field === "state" ? label(item.state) : item.compose_project || item.name;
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
    {groupRows(sorted).map(([key, members]) => {
      const first = members[0];
      const project = first.compose_project;
      const open = !collapsed.has(key);
      const marked = members.filter(item => checked?.has(rowKey(item)));
      const scope = marked.length ? marked : members;
      const stop = batchTargets(scope, "stop");
      const remove = batchTargets(scope, "remove");
      const running = members.filter(r => r.state === "running").length;
      const movable = project && copy ? whole?.(first) : undefined;
      const total = project ? sumUsage(members.map(item => usage?.(item))) : undefined;
      return <div key={key}>
        {project && <div className="compose-row">
          <label className="row-check"><input type="checkbox" className="sl-check"
            aria-label={"Select project " + project} disabled={locked}
            checked={marked.length === members.length}
            ref={node => { if (node) node.indeterminate = marked.length > 0 && marked.length < members.length; }}
            onChange={e => check?.(members.map(rowKey), e.target.checked)}/></label>
          <button className="compose-toggle" aria-expanded={open} onClick={() => closeProject(key, open)}>
            <Icon name="chevron" size={16} className={open ? "rotate-90" : ""}/>
            <span><strong title={project}>{project}</strong><small>Compose</small></span>
            {total?.memory != null && <small className="compose-usage" title="Total for this project. 100% CPU is one full core">
              CPU {percent(total.cpu)}, memory {size(total.memory)}</small>}
            <small className="compose-count">{running} of {members.length} running</small>
          </button>
          <div className="compose-actions">
            <button className="btn small" disabled={busy || !batch || !stop.length}
              aria-label={"Stop running containers in " + project} onClick={() => batch?.("stop",stop)}>Stop ({stop.length})</button>
            <button className="btn small" disabled={busy || !batch || !remove.length}
              aria-label={"Delete stopped containers in " + project} onClick={() => batch?.("remove",remove)}>Delete ({remove.length})</button>
            {movable && <button className="btn small" disabled={busy || !copyable(movable)} aria-label={"Copy " + project + " to StackLab Engine"}
              title={copyable(movable) ? "Copy every container of this project to StackLab Engine" : "Stop every container of this project first"} onClick={() => copy?.(movable)}>Copy to StackLab</button>}
            <button className="btn small" disabled={busy} aria-label={"Refresh " + project} onClick={reload}>Refresh</button>
          </div>
        </div>}
        {open && members.map(r => {
          const id = rowKey(r);
          const ports = r.state === "running" || r.state === "created" || r.state === "paused" ? r.ports : [];
          const active = r.state === "running";
          const used = usage?.(r);
          const full = memoryPercent(used);
          const nearLimit = full !== null && full >= 90;
          const verb: RowAction = r.state === "paused" ? "resume" : active ? "stop" : "start";
          const enabled = verb !== "start" || ["created","exited"].includes(r.state);
          const issue = r.startup_issue ? "Port conflict" : r.diagnosis?.short;
          const source = engines && r.runtime ? r.runtime.label + " · " : "";
          return <div key={id} ref={r === row ? selectedRow : undefined} data-selected={r === row} data-child={!!project} className="inventory-row container-grid">
            <label className="row-check"><input type="checkbox" className="sl-check"
              aria-label={"Select " + r.name} disabled={locked} checked={!!checked?.has(id)}
              onChange={e => check?.([id], e.target.checked)}/></label>
            <button className="row-open" aria-pressed={r === row} disabled={busy} onClick={() => select(id)}>
              <span className="row-name">
                <span className="glyph" data-running={active}><Icon name="cube" size={16}/></span>
                <span><b title={r.name}>{r.name}</b>
                  {issue ? <small className="text-danger" title={r.startup_issue ?? r.diagnosis?.title}>{source}{issue}</small> : <small title={source + r.image}>{source}{r.image}</small>}</span>
              </span>
              <span className="row-state"><Status state={r.state} failed={!!issue && !active}/>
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
              <button data-action={verb} className="icon-btn" title={label(verb) + " " + r.name} aria-label={label(verb) + " " + r.name}
                disabled={!enabled || busy || !action} onClick={() => action?.(id,verb)}><Icon name={verb === "stop" ? "stop" : "start"} size={16}/></button>
              <button data-action="more" className="icon-btn" title="More actions" aria-label={"More actions for " + r.name} aria-haspopup="menu" aria-expanded={menu === id}
                disabled={busy || !more} onClick={e => more?.(id, e.currentTarget)}><Icon name="more" size={16}/></button>
            </div>
          </div>;
        })}
      </div>;
    })}
  </div>;
}
