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
  select: (id: string) => void;
  action?: (id: string, verb: RowAction) => void;
  workspace?: { pins: Set<string>; pending: boolean; toggle: (id: string) => void } | null;
};

const icons = { resume: "start", start: "start", stop: "stop", restart: "refresh", remove: "trash" } as const;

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

export function ContainerTable({ visible, row, busy, select, action, checked, check, batch, reload, workspace }: Props) {
  const [blocked, explain] = useState("");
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
      {column("name","Name")}{column("state","Status")}{column("image","Image")}
      <span className="col-ports">Ports</span><span className="col-actions">Actions</span>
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
      return <div key={key}>
        {project && <div className="compose-row">
          <label className="row-check"><input type="checkbox" className="sl-check"
            aria-label={"Select project " + project} disabled={locked}
            checked={marked.length === members.length}
            ref={node => { if (node) node.indeterminate = marked.length > 0 && marked.length < members.length; }}
            onChange={e => check?.(members.map(rowKey), e.target.checked)}/></label>
          <button className="compose-toggle" aria-expanded={open} onClick={() => setCollapsed(old => {
            const next = new Set(old);
            if (open) next.add(key); else next.delete(key);
            return next;
          })}>
            <Icon name="chevron" size={16} className={open ? "rotate-90" : ""}/>
            <span className="glyph" data-running={running > 0}><Icon name="cube" size={18}/></span>
            <strong title={project}>{project}</strong>
            <em>Compose</em>
            <small>{first.runtime?.label ?? "Local Docker"}</small>
            <small className="compose-count">{running} of {members.length} running</small>
          </button>
          <div className="compose-actions">
            <button className="btn small amber" disabled={busy || !batch || !stop.length}
              aria-label={"Stop running containers in " + project} onClick={() => batch?.("stop",stop)}>Stop ({stop.length})</button>
            <button className="btn small outline-danger" disabled={busy || !batch || !remove.length}
              aria-label={"Delete stopped containers in " + project} onClick={() => batch?.("remove",remove)}>Delete ({remove.length})</button>
            <button className="btn small" disabled={busy} aria-label={"Refresh " + project} onClick={reload}>
              <Icon name="refresh" size={14}/>Refresh</button>
          </div>
        </div>}
        {open && members.map(r => {
          const id = rowKey(r);
          const ports = r.state === "running" || r.state === "created" || r.state === "paused" ? r.ports : [];
          const active = r.state === "running";
          const actions: RowAction[] = [r.state === "paused" ? "resume" : active ? "stop" : "start", "restart", "remove"];
          return <div key={id} ref={r === row ? selectedRow : undefined} data-selected={r === row} className="inventory-row container-grid"
            onKeyDown={e => { if (e.key === "Escape") explain(""); }}>
            <label className="row-check"><input type="checkbox" className="sl-check"
              aria-label={"Select " + r.name} disabled={locked} checked={!!checked?.has(id)}
              onChange={e => check?.([id], e.target.checked)}/></label>
            <button className="row-open" aria-pressed={r === row} disabled={busy} onClick={() => select(id)}>
              <span className="row-name">
                <span className="glyph" data-running={active}><Icon name="cube" size={18}/></span>
                <span><b title={r.name}>{r.name}</b>
                  <small>{r.compose_service ? "Service " + r.compose_service : r.runtime?.label || "Local Docker"}</small></span>
              </span>
              <span className="row-state"><Status state={r.state}/>
                {r.startup_issue ? <small>Port conflict</small> : r.diagnosis ? <small className="text-danger" title={r.diagnosis.title}>{r.diagnosis.short}</small> : r.health === "unhealthy" && <small>Unhealthy</small>}</span>
              <code className="col-image" title={r.image}>{r.image}</code>
              <span className="col-ports row-ports" title={ports.map(p => p.host + " to " + p.target).join(", ")}>
                {ports[0] && <>{ports[0].host}<Icon name="arrow" size={14}/><i>{ports[0].target.split("/")[0]}</i></>}
                {ports.length > 1 && <small>+{ports.length - 1}</small>}
              </span>
            </button>
            {workspace ? <div className="row-actions"><button className="btn small" disabled={workspace.pending || busy}
              aria-label={(workspace.pins.has(r.id) ? "Remove " : "Add ") + r.name} onClick={() => workspace.toggle(r.id)}>{workspace.pins.has(r.id) ? "Remove" : "Add"}</button></div> :
            <div className="row-actions">
              {actions.map(verb => {
                const enabled = verb === "remove" ? removable(r)
                  : verb === "resume" ? r.state === "paused"
                  : verb === "start" ? ["created","exited"].includes(r.state) : active;
                const title = label(verb) + " " + r.name;
                // A running container explains why Remove is unavailable instead of ignoring the click.
                const explained = verb === "remove" && !enabled;
                return <button key={verb} data-action={verb} className="icon-btn"
                  title={explained ? "Stop the container before removing it" : title} aria-label={title}
                  aria-disabled={explained || undefined} disabled={(!enabled && !explained) || busy || !action}
                  onClick={() => explained ? explain(blocked === id ? "" : id) : action?.(id,verb)}><Icon name={icons[verb]} size={16}/></button>;
              })}
            </div>}
            {blocked === id && <div className="remove-blocked" role="status">
              <span><Icon name="trash" size={16}/>Remove</span><p>Stop the container before removing it</p>
              <button className="link" onClick={() => explain("")}>Close</button></div>}
          </div>;
        })}
      </div>;
    })}
  </div>;
}
