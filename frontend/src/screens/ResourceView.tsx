import { ImageReview } from "../components/ImageReview";
import { BuildImage, Registries } from "../components/ImageTools";
import {VolumeArchive} from "../components/VolumeArchive";
import { useEffect, useMemo, useState } from "react";
import type { ResourceSnapshot } from "../state/useOverview";
import { useResourceActions } from "../components/ResourceActions";
import { Icon } from "../components/Icon";
import { demo, desktop, label } from "../inventory";
import { deletionBlock, compareResources, matchesResource, resourceRows, type Page, type ResourcePage,
  type ResourceRow, type ResourceSort } from "../domain/resources";
import type { Session } from "../state/session";
import { PageState, ProgressLine } from "../components/PageState";
import { useCompactRows } from "../state/preferences";
import { Status } from "../components/Status";
import { Select } from "../components/Select";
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
  header: Session;
  inventory?: ResourceSnapshot;
  inspectContainer: (server: string, runtime: string, id: string) => void;
};

export function ResourceView(props: Props) {
  return <Browser key={props.page} {...props}/>;
}

// Include the creation time so a replacement volume never inherits a check.
function selectionKey(row: ResourceRow) {
  return JSON.stringify([row.key, row.target]);
}

function Browser({ initialKey,page, inventory, header, inspectContainer }: Props) {
  const compact = useCompactRows();
  const [updated, announce] = useState("");
  const [tool, show] = useState<"build" | "registries">();
  const [query, search] = useState("");
  const [runtime, choose] = useState("");
  const [usage, filter] = useState<ResourceRow["usage"] | "all">("all");
  const [selected, select] = useState(initialKey ?? "");
  const [sort, order] = useState<{ field: ResourceSort; direction: number }>();
  const groups = inventory?.groups;
  const rows = useMemo(() => resourceRows(groups ?? [], page), [groups,page]);
  const refreshing = header.busy || !!inventory?.refreshing || (!!header.sources?.length && !inventory);
  const actions = useResourceActions(page, header.sources ?? [], refreshing, header.onRefresh,
    row => select(row.key), () => show("registries"));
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
  const [checked, check] = useState(new Set<string>());
  const eligible = new Set(visible.filter(row => !deletionBlock(row) &&
    header.sources?.some(source => source.label === row.runtime && source.server === row.server))
    .map(selectionKey));
  const chosen = visible.filter(row => eligible.has(selectionKey(row)) && checked.has(selectionKey(row)));
  const all = eligible.size > 0 && chosen.length === eligible.size;
  useEffect(() => {
    if (chosen.length !== checked.size) check(new Set(chosen.map(selectionKey)));
  }, [checked, chosen]);
  const active = visible.find(r => r.key === selected);
  const icon = image ? "stacks" : network ? "network" : "volume";
  const place = header.sources?.length === 1 ? header.sources[0].label : (header.sources?.length ?? 0) + " runtimes";
  const maxBytes = rows.reduce((max, r) => Math.max(max, r.bytes ?? 0), 0);
  const prompt = "Search " + page.toLowerCase();
  const emptyTitle = failed.length ? "Inventory unavailable" : !header.sources?.length ? "No connected runtimes" :
    network ? "No custom networks" : "No local " + page.toLowerCase();
  const builtin = network && !!rows.length && rows.every(row => row.details.some(([, value]) => value === "Built-in") && !row.services.length);
  const about = image ? "An image is a packaged app. Containers are started from images." : network ? "A network lets containers talk to each other." :
    "A volume keeps a container's data safe, even after the container is deleted.";
  const bare = !rows.length || builtin;
  function reset() {
    search("");
    filter("all");
    choose("");
  }
  return <main className="screen resources" data-page={page} aria-busy={busy}>
    <ProgressLine active={refreshing}/>
    {actions.feedback ?? (refreshing && <span className="refresh-pill" role="status"><Icon name="refresh" size={14}/>Refreshing {page.toLowerCase()}…</span>)}
    {actions.dialog}
    {desktop && image && <><Registries sources={header.sources ?? []} open={tool === "registries"} close={() => show(undefined)}/>
      <BuildImage sources={header.sources ?? []} open={tool === "build"} close={() => show(undefined)} built={header.onRefresh}/></>}
    <div className="resource-split" data-detail={!bare && !!active}>
      <section className="res-inventory" data-compact={compact} aria-label={page + " inventory"}>
        <div className="page-head">
          <h1>{page}</h1>
          {inventory && <small>{builtin ? "0 custom networks" : bare ? "0 on " + place : rows.length}</small>}
          <div className="spacer"/>
          {desktop && page==="Volumes" && <VolumeArchive header={header} active={active} busy={busy}/>}
          {desktop && image && <button className="btn" onClick={() => show("registries")}>Registries</button>}
          {desktop && image && <button className="btn" disabled={busy || !header.sources?.length} onClick={() => show("build")}>Build image</button>}
          <button className="icon-btn" aria-label="Refresh inventory" title="Refresh inventory" disabled={busy} onClick={header.onRefresh}><Icon name="refresh" size={18}/></button>
          {(desktop || demo) && <button className="btn primary" disabled={busy || !header.sources?.length}
            onClick={() => actions.create(runtimeFilter)}>{actions.createLabel}</button>}
        </div>
        <p className="page-about">{about}</p>
        {!!failed.length && <div className="banner banner-danger res-note" role="alert"><Icon name="info" size={16}/><div><strong>Could not load {failed.join(", ")}</strong>Refresh to retry.</div></div>}
        {incomplete && <div className="banner banner-amber res-note" role="alert"><Icon name="info" size={16}/><div><strong>Attachment scan incomplete</strong>Unknown usage does not mean unused.</div></div>}
        {updated && <div className="res-note banner" role="status">{updated}<button className="btn small" onClick={()=>announce("")}>Dismiss</button></div>}
        {bare ? <>
          {builtin && <div className="builtin"><h2>Built-in networks</h2><div>{rows.map(row => <div key={row.key}>
            <span className="glyph"><Icon name="network" size={18}/></span><div><strong>{label(row.cells[1])}</strong>
              <small>0 attached containers</small></div></div>)}</div></div>}
          <PageState icon={icon} title={!inventory && busy ? "Loading inventory…" : emptyTitle} actions={!busy && !builtin && (header.sources?.length || desktop ?
            <button className="btn" onClick={header.sources?.length ? header.onRefresh : header.openCenter}>{header.sources?.length ? "Refresh" : "Open Engine Center"}</button> :
            <a className="btn primary" href="?demo=1">Open demo</a>)}>
            {failed.length || !header.sources?.length ? "Check the runtime in Engine Center, then refresh this inventory." :
              image ? "Download an image, or build one from your project." :
              network ? "Docker’s built-in networks are available. Container attachments appear when a container joins a network." :
              "Volumes appear when Docker creates one or a container uses a named volume."}</PageState>
        </> : <>
          <div className="inventory-controls">
            <label className="search-field"><Icon name="search" size={16}/><input type="search" aria-label={prompt} placeholder={prompt} value={query}
              onChange={event => search(event.target.value)}/></label>
            {groups && groups.length > 1 && <Select aria-label="Runtime" value={runtimeFilter}
              onChange={event => choose(event.target.value)}>
              <option value="">All runtimes</option>
              {groups.map(g => <option key={g.runtime}>{g.runtime}</option>)}
            </Select>}
          </div>
          <div className="text-tabs inventory-tabs" role="group" aria-label="Container usage">
            {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
              (key !== "unknown" || incomplete) && <button key={key} aria-pressed={applied === key} onClick={() => filter(key)}>
                {filters[key]} <small>{key === "all" ? matching.length : matching.filter(r => r.usage === key).length}</small>
              </button>)}
          </div>
          <div className="inventory-scroll">
            <div className="container-heading res-grid">
              <input type="checkbox" className="sl-check" checked={all}
                aria-label={"Select all deletable " + page.toLowerCase() + " matching filters"}
                ref={node => { if (node) node.indeterminate = !!chosen.length && !all; }}
                disabled={busy || !eligible.size} onChange={() => check(all ? new Set() : eligible)}/>
              {columns.map(([field, title]) => {
                const direction = sort?.field === field ? sort.direction : 0;
                return <button key={field} data-sorted={!!direction} aria-label={`Sort by ${title}${direction ? direction > 0 ? ", ascending" : ", descending" : ""}`}
                  onClick={() => order({field, direction: direction ? -direction : field === "bytes" || field === "links" ? -1 : 1})}>
                  {title}<Icon name={direction ? direction > 0 ? "asc" : "desc" : "sort"} size={12}/>
                </button>;
              })}<span/>
            </div>
            {visible.map(row => <div className="inventory-row res-grid" data-selected={active === row} key={row.key}>
              <input type="checkbox" className="sl-check" aria-label={"Select " + row.title + " on " + row.runtime}
                title={deletionBlock(row) || "Select for deletion"} disabled={busy || !eligible.has(selectionKey(row))}
                checked={eligible.has(selectionKey(row)) && checked.has(selectionKey(row))}
                onChange={event => {
                  const next = new Set(checked);
                  if (event.target.checked) next.add(selectionKey(row));
                  else next.delete(selectionKey(row));
                  check(next);
                }}/>
              <button className="row-open" aria-pressed={active === row} onClick={() => select(row.key)}>
                <span className="row-name"><span className="glyph"><Icon name={icon} size={18}/></span>
                  <span><b title={row.title}>{row.cells[0]}</b><small title={row.runtime}>{row.runtime}</small></span></span>
                <code title={row.cells[1]}>{row.cells[1].replace("Volume / ", "")}</code>
                {network ? <code className="res-subnet">{row.subnet ?? "–"}</code> : <span className="res-size">
                  <i><b style={{width: (maxBytes ? 100 * (row.bytes ?? 0) / maxBytes : 0) + "%"}}/></i>
                  <code>{row.bytes == null ? "–" : image ? row.cells[3] : row.cells[2]}</code></span>}
                <span className="res-links" data-usage={row.usage}>{row.usage === "unknown" ? "Unknown" :
                  row.services.length ? row.services.length + " linked" : "None"}</span>
              </button>
              <button className="icon-btn" disabled={busy} aria-label={"Actions for " + row.title}
                onClick={() => actions.menu(row)}><Icon name="more" size={16}/></button>
            </div>)}
            {!visible.length && <PageState icon="search" title="No results for this filter" actions={<button className="btn" onClick={reset}>Clear filter</button>}>
              Clear the filter to see all {rows.length} {page.toLowerCase()}.</PageState>}
          </div>
        </>}
        <div className="terminal-bar" role="status"><small>{builtin ? rows.length + " built-in networks" : bare ? "0 entries" :
          visible.length + " of " + rows.length + " " + (image ? "image entries" : network ? "networks" : "volumes and mounts")}</small>
          {!!chosen.length && <button className="btn small danger" disabled={busy}
            onClick={() => void actions.deleteSelected(chosen, () => check(new Set()))}>
            Delete selected ({chosen.length})
          </button>}
          {bare && <small>{place}</small>}</div>
      </section>
      {!bare && active && <Inspector header={header} updated={announce} inspectContainer={inspectContainer} actions={actions} page={page} row={active} key={active.key} back={() => select("")}/>}
    </div>
  </main>;
}

function Copy({ value, name }: { value: string; name: string }) {
  const [status, set] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => set(""), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  return <button className="icon-btn res-copy" aria-label={"Copy " + name} title={"Copy " + name} onClick={async () => {
    try { await navigator.clipboard.writeText(value); set("Copied"); }
    catch { set("Copy failed"); }
  }}>
    <Icon name={status === "Copied" ? "check" : "copy"} size={14}/>
    {status && <span className="sr-only" role="status">{status}</span>}
  </button>;
}

function Inspector({ header, updated, page, row, back, actions, inspectContainer }: { header:Session; updated:(message:string)=>void; inspectContainer: Props["inspectContainer"]; actions: ReturnType<typeof useResourceActions>; page: ResourcePage; row: ResourceRow; back: () => void }) {
  const network = page === "Networks";
  const image = page === "Images";
  const detail = (name: string) => row.details.find(([key]) => key === name)?.[1];
  const platform = (detail("Architecture") ?? "").split("/");
  const fields: [string, string][] = image ? [["ID", detail("ID") ?? ""], ["OS", platform[0] || "Unknown"], ["Architecture", platform.slice(1).join("/") || "Unknown"]] :
    network ? [["Driver", row.cells[1]], ["Scope", row.cells[2]], ...row.details.filter(([name]) => !["Subnet", "Gateway"].includes(name))] :
    [[row.cells[1] === "Bind mount" ? "Type" : "Driver", row.cells[1].replace("Volume / ", "")], ...row.details];
  const [amount, unit = ""] = (image ? row.cells[3] : row.cells[2]).split(" ");
  const linked = row.usage === "unknown" ? "–" : row.services.length;
  return <aside className="container-inspector res-inspector" aria-label={page + " details"}>
    <div className="inspector-head"><h2>{label(page.toLowerCase().slice(0, -1))} details</h2>
      <button className="icon-btn" aria-label={"Close " + page.toLowerCase() + " details"} onClick={back}><Icon name="close" size={16}/></button></div>
    <div className="container-details inspector-scroll">
      <div className="res-identity">
        <span className="glyph"><Icon name={image ? "stacks" : network ? "network" : "volume"} size={22}/></span>
        <div><h3>{row.title}{row.cells[0] !== "<none>" && <Copy value={row.title} name={image ? "image reference" : "name"}/>}</h3>
          <span>{row.runtime}</span></div>
      </div>
      <div className="res-figures">{network ? <div className="res-figure"><div><small>Subnet</small><strong className="res-address">{row.subnet ?? "None"}</strong>
          {detail("Gateway") && <code>Gateway {detail("Gateway")}</code>}</div></div> :
        <div className="res-figure"><div><small>{image ? "Size" : "Usage"}</small><span><strong>{unit ? amount : "–"}</strong>{unit}</span></div>
          <div><small>{image ? "Used by" : "Attached to"}</small><span><strong>{linked}</strong>{row.services.length === 1 ? "container" : "containers"}</span></div></div>}</div>
      {desktop && image && row.target?.kind==="delete_image" && <ImageReview header={header} updated={updated}
        source={header.sources?.find(s=>s.label===row.runtime && s.server===row.server)} id={row.target.id} tag={row.target.tag}/>}
      <section><h3>Details</h3><dl>
        {fields.map(([name,value],i) => <div key={i} className="contents"><dt>{name}</dt>
          <dd title={value}>{name === "ID" ? <>{value.replace(/^sha256:/, "").slice(0,12)}<Copy name="full ID" value={value}/></> : value}</dd></div>)}
      </dl></section>
      <section className="res-services"><h3>{image ? "Used by" : "Attached containers"}{network && row.usage !== "unknown" && <small>{row.services.length}</small>}</h3>
        {row.services.map(s => {
          const running = s.state === "running";
          const [path, access] = (s.info ?? "").split(" · ");
          const open = <button className="service-link" aria-label={"Open container " + s.name}
            title={"View " + s.name + " in Containers"} onClick={() => inspectContainer(row.server, row.runtime, s.id)}>
            <Icon name="cube" size={16} className={running ? "text-mint" : ""}/><strong>{s.name}</strong></button>;
          return network ? <div className="res-member" key={s.id} data-running={running} title={s.info}>{open}
              {row.candidates && running && actions.detach(row, s)}<code>{running ? path || "No address" : label(s.state)}</code></div> :
            <div className="res-service" key={s.id}><div>{open}<Status state={s.state}/></div>
              {s.info && <code>{path}{access && ", " + (access.startsWith("Read /") ? "read and write" : access.toLowerCase())}</code>}
              {actions.controls(row, s)}</div>;
        })}
        {!row.services.length && <p>{row.usage === "unknown" ? "Container references unavailable." :
          image ? "No containers use this image." : "No containers attached."}</p>}
      </section>
      <details open={row.usage === "free"}><summary>Manage<Icon name="chevron" size={14}/></summary>{actions.buttons(row)}</details>
    </div>
  </aside>;
}
