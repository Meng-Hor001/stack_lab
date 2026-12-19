import { useEffect, useMemo, useState } from "react";
import type { ResourceSnapshot } from "../state/useOverview";
import { useResourceActions } from "../components/ResourceActions";
import { Icon } from "../components/Icon";
import { desktop, label } from "../inventory";
import { compareResources, matchesResource, resourceRows, type Page, type ResourcePage,
  type ResourceRow, type ResourceSort } from "../domain/resources";
import type { Header } from "../components/Header";
import { ResourceGraphic } from "../components/ResourceGraphic";
import { Select } from "../components/Select";
import { Sidebar } from "../components/Sidebar";
import "./ResourceView.css";

const pages = {
  Images: ["Repository", "Tag", "Size"],
  Networks: ["Network", "Driver", "Subnet"],
  Volumes: ["Volume or path", "Type", "Usage"],
};
type Props = {
  initialKey?:string;
  page: ResourcePage;
  navigate: (next: Page) => void;
  header: React.ComponentProps<typeof Header>;
  inventory?: ResourceSnapshot;
  inspectContainer: (server: string, runtime: string, id: string) => void;
};

export function ResourceView(props: Props) {
  return <>
    <Sidebar page={props.page} navigate={props.navigate} />
    <Browser key={props.page} {...props}/>
  </>;
}

function Browser({ initialKey,page, inventory, header, inspectContainer }: Props) {
  const [query, search] = useState("");
  const [runtime, choose] = useState("");
  const [usage, filter] = useState<ResourceRow["usage"] | "all">("all");
  const [selected, select] = useState(initialKey ?? "");
  const [sort, order] = useState<{ field: ResourceSort; direction: number }>();
  const [detail, expand] = useState(!!initialKey);
  const groups = inventory?.groups;
  const rows = useMemo(() => resourceRows(groups ?? [], page), [groups,page]);
  const refreshing = header.busy || !!inventory?.refreshing || (!!header.sources?.length && !inventory);
  const actions = useResourceActions(page, header.sources ?? [], refreshing, header.onRefresh,
    row => { select(row.key); expand(true); });
  const busy = refreshing || !!actions.pending;
  const failed = inventory?.failed ?? [];
  const incomplete = groups?.some(g => g.data.references === null);
  const image = page === "Images";
  const network = page === "Networks";
  const [name, type, metric] = pages[page];
  const columns: [ResourceSort, string][] = [
    ["name", name], ["type", type], [network ? "subnet" : "bytes", metric], ["links", "Containers"],
  ];
  const runtimeFilter = groups?.some(g => g.runtime === runtime) ? runtime : "";
  const matching = rows.filter(row => (!runtimeFilter || row.runtime === runtimeFilter) && matchesResource(row, query));
  const filters = { all: "All", linked: image ? "In use" : "Attached",
    free: image ? "Unused" : "Detached", unknown: "Unknown" };
  const applied = usage === "unknown" && !incomplete ? "all" : usage;
  const visible = applied === "all" ? matching : matching.filter(row => row.usage === applied);
  if (sort) visible.sort((a,b) => compareResources(a,b,sort.field,sort.direction));
  const active = visible.find(r => r.key === selected) ?? visible[0];
  const maxBytes = rows.reduce((max, r) => Math.max(max, r.bytes ?? 0), 0);
  const prompt = "Search " + page.toLowerCase();
  const empty = failed.length ? "Inventory unavailable" : !header.sources?.length
    ? "No connected runtimes" : "No " + page.toLowerCase() + " found";
  function reset() {
    search("");
    filter("all");
    choose("");
  }
  return <main className="resources" data-page={page} aria-busy={busy}>
    <div className="res-heading">
      <h1>{page}</h1>
      {inventory && <span className="total-count">{rows.length}</span>}
      {!desktop && <span className="res-readonly">Read-only demo</span>}
      <button aria-label="Refresh inventory" disabled={busy} onClick={header.onRefresh}>
        <Icon name="refresh" size={16} className={refreshing ? "animate-spin" : ""}/>{refreshing ? "Refreshing…" : "Refresh"}
      </button>
      {desktop && <button className="primary" disabled={busy || !header.sources?.length}
        onClick={() => actions.create(runtimeFilter)}><Icon name="plus" size={17}/>{actions.createLabel}</button>}
    </div>
    {actions.feedback}
    {actions.dialog}
    {!!failed.length && <p role="alert">Could not load {failed.join(", ")}. Refresh to retry.</p>}
    {incomplete && <p role="alert">Attachment scan incomplete. Unknown usage does not mean unused.</p>}
    {!rows.length ? <div className="res-empty" role="status">
      <div className="res-illustration"><ResourceGraphic page={page}/></div>
      <h2>{busy ? "Loading inventory…" : empty}</h2>
      {!busy && (header.sources?.length || desktop ?
        <button onClick={header.sources?.length ? header.onRefresh : header.openCenter}>
          {header.sources?.length ? "Refresh inventory" : "Open Engine Center"}
        </button> : <a className="text-mint underline" href="?demo=1">Open demo</a>)}
    </div> : <div className="res-workspace" data-detail={detail && !!active}>
      <section className="res-inventory" aria-label={page + " inventory"}>
        <div className="res-toolbar">
          <input type="search" aria-label={prompt} placeholder={prompt} value={query}
            onChange={event => search(event.target.value)}/>
          {groups && groups.length > 1 && <Select aria-label="Runtime" value={runtimeFilter}
            onChange={event => choose(event.target.value)}>
            <option value="">All runtimes</option>
            {groups.map(g => <option key={g.runtime}>{g.runtime}</option>)}
          </Select>}
        </div>
        <div className="res-filters" role="group" aria-label="Container usage">
          {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
            (key !== "unknown" || incomplete) && <button key={key} aria-pressed={applied === key} onClick={() => filter(key)}>
              {filters[key]} <small>{key === "all" ? matching.length : matching.filter(r => r.usage === key).length}</small>
            </button>)}
        </div>
        <div className="res-scroll">
          <div className="res-grid res-columns">
            {columns.map(([field, title]) => {
              const direction = sort?.field === field ? sort.direction : 0;
              return <button key={field} aria-label={`Sort by ${title}${direction ? direction > 0 ? ", ascending" : ", descending" : ""}`}
                onClick={() => order({field, direction: direction ? -direction : field === "bytes" || field === "links" ? -1 : 1})}>
                {title}<Icon name={direction ? direction > 0 ? "asc" : "desc" : "sort"} size={13}/>
              </button>;
            })}
          </div>
          {visible.map(row => <div className="res-item" key={row.key}>
            <button className="res-grid res-row" aria-pressed={active === row}
            onClick={() => { select(row.key); expand(true); }}>
            <span>
              <Icon className="res-icon" name={image ? "stacks" : network ? "network" : "volume"}/>
              <span className="res-name">
                <strong title={row.title}>{row.cells[0]}</strong>
                <small title={row.runtime}><em>{row.cells[1]} · </em>{row.runtime}</small>
              </span>
            </span>
            <span><code title={row.cells[1]}>{row.cells[1].replace("Volume / ", "")}</code></span>
            <span className="res-value">
              {network ? row.subnet ?? "—" : row.bytes == null ? "—" : <>
                {image ? row.cells[3] : row.cells[2]}
                {maxBytes > 0 && <i title="Relative to the largest reported size">
                  <b style={{width: (100 * row.bytes / maxBytes) + "%"}}/>
                </i>}
              </>}
            </span>
            <span className="res-links" data-usage={row.usage}>
              {row.usage === "unknown" ? "Unknown" :
                row.services.length ? row.services.length + " linked" : "None"}
            </span>
            </button>
            <button className="plain res-more" disabled={busy} aria-label={"Actions for " + row.title}
              onClick={() => actions.menu(row)}><img src="/icons/more.svg" alt=""/></button>
          </div>)}
          {!visible.length && <div className="res-empty">
            <h2>No matching {page.toLowerCase()}</h2>
            <button onClick={reset}>Clear filters</button>
          </div>}
        </div>
        <footer role="status">{visible.length} of {rows.length} {image ? "image entries" : network ? "networks" : "volumes and mounts"}</footer>
      </section>
      {active && <Inspector inspectContainer={inspectContainer} actions={actions} page={page} row={active} key={active.key} back={() => expand(false)}/>}
    </div>}
  </main>;
}

function Copy({ value, name }: { value: string; name: string }) {
  const [status, set] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => set(""), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  return <button className="res-copy" aria-label={"Copy " + name} title={"Copy " + name} onClick={async () => {
    try { await navigator.clipboard.writeText(value); set("Copied"); }
    catch { set("Copy failed"); }
  }}>
    <img src="/icons/copy.svg" alt=""/>
    {status && <span role="status">{status}</span>}
  </button>;
}

function Inspector({ page, row, back, actions, inspectContainer }: { inspectContainer: Props["inspectContainer"]; actions: ReturnType<typeof useResourceActions>; page: ResourcePage; row: ResourceRow; back: () => void }) {
  const network = page === "Networks";
  const image = page === "Images";
  const fields = image ? row.details : [
    [network ? "Driver" : "Type", row.cells[1]], [network ? "Scope" : "Usage", row.cells[2]], ...row.details,
  ];
  return <aside className="res-inspector" aria-label={page + " details"}>
    <button className="res-back" onClick={back}>← Back to {page.toLowerCase()}</button>
    <div className="res-illustration"><ResourceGraphic page={page}/></div>
    <div className="res-identity">
      <div>
        <h2>{row.title}</h2>
        {row.cells[0] !== "<none>" && <Copy value={row.title} name={image ? "image reference" : "name"}/>}
      </div>
      <small><img src="/icons/server.svg" alt=""/>{row.runtime}</small>
    </div>
    {desktop && actions.buttons(row)}
    <dl>
      {fields.map(([name,value],i) => <div key={i}>
        <dt>{name}</dt>
        <dd title={value}>{name === "ID" ?
          <><details><summary>{value.replace(/^sha256:/, "").slice(0,12)}</summary>{value}</details>
          <Copy name="full ID" value={value}/></> : value}</dd>
      </div>)}
    </dl>
    <section>
      <h3>{image ? "Used by" : "Attached containers"}
        {row.usage !== "unknown" && <small>{row.services.length}</small>}
      </h3>
      {row.services.map(s => <div className="res-service" key={s.id}>
        <div>
          <button className="plain service-link" aria-label={"Open container " + s.name}
            title={"View " + s.name + " in Containers"} onClick={() => inspectContainer(row.server, row.runtime, s.id)}>
            <Icon name="cube" size={16}/><strong className="truncate">{s.name}</strong>
          </button>
          <span data-running={s.state === "running"}>{label(s.state)}</span>
        </div>
        {s.info && <code>{s.info}</code>}
        {desktop && actions.controls(row, s)}
      </div>)}
      {!row.services.length && <p>{row.usage === "unknown" ? "Container references unavailable." :
        image ? "No containers use this image." : "No containers attached."}</p>}
    </section>
  </aside>;
}
