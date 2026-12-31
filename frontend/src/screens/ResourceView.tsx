import { ContainerGlyph } from "../components/ContainerGlyph";
import { Popup } from "../components/Popup";
import { Select } from "../components/Select";
import { ImageReview } from "../components/ImageReview";
import { BuildImage, ImageFile, Registries } from "../components/ImageTools";
import { openBackup } from "../state/restore";
import {VolumeArchive} from "../components/VolumeArchive";
import { VolumeFiles } from "../components/VolumeFiles";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ResourceSnapshot } from "../state/useOverview";
import { useResourceActions } from "../components/ResourceActions";
import { Icon } from "../components/Icon";
import { demo, desktop, engine, label } from "../inventory";
import { mainRuntime } from "../domain/runtimes";
import { deletionBlock, volumeBackupBlock, compareResources, matchesResource, resourceRows, type Page, type ResourcePage,
  type ResourceRow, type ResourceSort } from "../domain/resources";
import type { Session } from "../state/session";
import { PageState, ProgressLine } from "../components/PageState";
import { useCompactRows } from "../state/preferences";
import { Status } from "../components/Status";
import "./ResourceView.css";

const pages = {
  Images: ["Repository", "Tag", "Size"],
  Networks: ["Network", "Driver", "Subnet"],
  Volumes: ["Volume or path", "Type", "Size"],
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

const standard = (row: ResourceRow) => row.details.some(([name, value]) => name === "Type" && value === "Built-in");
/** Names the type or driver in plain words. */
const kind = (row: ResourceRow) => row.cells[1] === "Volume / local" ? "Volume" : row.cells[1] === "null" ? "none" : row.cells[1].replace("Volume / ", "");

// Include the creation time so a replacement volume never inherits a check.
function selectionKey(row: ResourceRow) {
  return JSON.stringify([row.key, row.target]);
}

function Browser({ initialKey,page, inventory, header, inspectContainer }: Props) {
  const compact = useCompactRows();
  const [updated, announce] = useState("");
  const [tool, show] = useState<"build" | "registries" | "load">();
  const [query, search] = useState("");
  const backup = useRef<((row: ResourceRow) => void) | null>(null);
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
  const matching = rows.filter(row => matchesResource(row, query));
  const filters = { all: "All", linked: "In use", free: "Unused", unknown: "Unknown" };
  const applied = usage === "unknown" && !incomplete ? "all" : usage;
  const visible = applied === "all" ? matching : matching.filter(row => row.usage === applied);
  // Your own networks come before the ones Docker makes.
  if (network && !sort) visible.sort((a,b) => Number(standard(a)) - Number(standard(b)));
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
  const place = header.sources?.length === 1 ? header.sources[0].label : (header.sources?.length ?? 0) + " engines";
  const mounts = page === "Volumes" ? rows.filter(row => row.cells[1] === "Bind mount").length : 0;
  const shown = visible.length === rows.length ? "" : visible.length + " of ";
  const maxBytes = rows.reduce((max, r) => Math.max(max, r.bytes ?? 0), 0);
  const prompt = "Search " + page.toLowerCase();
  const emptyTitle = failed.length ? "Inventory unavailable" : !header.sources?.length ? "No connected engines" :
    network ? "No custom networks" : "No local " + page.toLowerCase();
  const builtin = network && !!rows.length && rows.every(row => standard(row) && !row.services.length);
  const about = image ? "An image is a packaged app. Containers are started from images." : network ? "A network lets containers talk to each other." :
    "A volume keeps a container's data safe, even after the container is deleted. Use Back up to save a copy.";
  const bare = !rows.length || builtin;
  function reset() {
    search("");
    filter("all");
  }
  return <main className="screen resources" data-page={page} aria-busy={busy}>
    <ProgressLine active={refreshing}/>
    {actions.feedback ?? (refreshing && <span className="sr-only" role="status">Refreshing {page.toLowerCase()}…</span>)}
    {actions.dialog}
    {desktop && image && <><Registries sources={header.sources ?? []} open={tool === "registries"} close={() => show(undefined)}/>
      <BuildImage sources={header.sources ?? []} open={tool === "build"} close={() => show(undefined)} built={header.onRefresh}/>
      <ImageFile source={mainRuntime(header.sources ?? [], engine)} open={tool === "load"} close={() => show(undefined)} loaded={header.onRefresh}/></>}
    <div className="resource-split" data-detail={!bare && !!active}>
      <section className="res-inventory" data-compact={compact} aria-label={page + " inventory"}>
        <div className="page-head">
          <h1>{page}</h1>
          {inventory && <small>{builtin ? "0 custom networks" : bare ? "0 on " + place : rows.length - mounts}</small>}
          <div className="spacer"/>
          <button className="icon-btn" aria-label="Refresh inventory" title="Refresh inventory" disabled={busy} onClick={header.onRefresh}><Icon name="refresh" size={18}/></button>
          {desktop && !network ? <Popup label="New" className="btn primary" disabled={busy || !header.sources?.length} trigger={<><Icon name="plus" size={16}/>New</>}>
            <button onClick={() => actions.create()}><Icon name={image ? "download" : "volume"} size={18}/><span><b>{actions.createLabel}</b><small>{image ? "Get an app from Docker Hub or a registry" : "Make an empty place for data"}</small></span></button>
            {image ? <><button onClick={() => show("build")}><Icon name="stacks" size={18}/><span><b>Build image</b><small>Make one from your project folder</small></span></button>
              <button onClick={() => show("load")}><Icon name="importFile" size={18}/><span><b>Load file</b><small>Open an image saved as a .tar file</small></span></button>
              <hr/><button onClick={() => show("registries")}><Icon name="lock" size={18}/><span><b>Registries</b><small>Sign in to use private images</small></span></button></> :
              <button onClick={() => void openBackup()}><Icon name="history" size={18}/><span><b>Restore a backup</b><small>Bring back a volume from a file</small></span></button>}
          </Popup> : (desktop || demo) && <button className="btn primary" disabled={busy || !header.sources?.length}
            onClick={() => actions.create()}><Icon name="plus" size={16}/>{actions.createLabel}</button>}
          {desktop && page === "Volumes" && <VolumeArchive header={header} busy={busy} opener={backup}/>}
        </div>
        <p className="page-about">{about}</p>
        {!!failed.length && <div className="banner banner-danger res-note" role="alert"><Icon name="info" size={16}/><div><strong>Could not load {failed.join(", ")}</strong>Refresh to retry.</div></div>}
        {incomplete && <div className="banner banner-amber res-note" role="alert"><Icon name="info" size={16}/><div><strong>Attachment scan incomplete</strong>Unknown usage does not mean unused.</div></div>}
        {updated && <div className="res-note banner" role="status">{updated}<button className="btn small" onClick={()=>announce("")}>Dismiss</button></div>}
        {bare ? <>
          {builtin && <div className="builtin"><h2>Built-in networks</h2><div>{rows.map(row => <div key={row.key}>
            <span className="glyph"><Icon name="network" size={18}/></span><div><strong>{row.title}</strong>
              <small>No containers</small></div></div>)}</div></div>}
          <PageState icon={icon} title={!inventory && busy ? "Loading inventory…" : emptyTitle} actions={!busy && !builtin && (header.sources?.length || desktop ?
            <button className="btn" onClick={header.sources?.length ? header.onRefresh : header.openCenter}>{header.sources?.length ? "Refresh" : "Open Engine Center"}</button> :
            <a className="btn primary" href="?demo=1">Open demo</a>)}>
            {failed.length || !header.sources?.length ? "Check the engine in Engine Center, then refresh this page." :
              image ? "Download an image, or build one from your project." :
              network ? "Create one so your containers can reach each other by name." :
              "Create one here, or start a container that uses a volume."}</PageState>
        </> : <>
          <div className="inventory-controls">
            <label className="search-field"><Icon name="search" size={16}/><input type="search" aria-label={prompt} placeholder={prompt} value={query}
              onChange={event => search(event.target.value)}/></label>
            <Select aria-label="Container usage" value={applied} onChange={event => filter(event.target.value as typeof usage)}>
              {(Object.keys(filters) as (keyof typeof filters)[]).map(key => (key !== "unknown" || incomplete) && <option key={key} value={key}>{filters[key]}</option>)}
            </Select>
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
                <span className="row-name">{image ? <ContainerGlyph image={row.title} icon="stacks"/> : <span className="glyph"><Icon name={icon} size={18}/></span>}
                  <span><b title={row.title}>{row.cells[0] === "<none>" ? row.title : row.cells[0]}</b><small title={row.runtime}>{row.runtime}{network && standard(row) && " · Built-in"}{row.internal && " · No internet"}</small></span></span>
                <code title={kind(row)}>{kind(row)}</code>
                {network ? <code className="res-subnet">{row.subnet ?? "–"}</code> : <span className="res-size">
                  <i><b style={{width: (maxBytes ? 100 * (row.bytes ?? 0) / maxBytes : 0) + "%"}}/></i>
                  <code>{row.bytes == null ? "–" : image ? row.cells[3] : row.cells[2]}</code></span>}
                <span className="res-links" data-usage={row.usage}>{row.usage === "unknown" ? "Unknown" :
                  row.services.length ? row.services.length + (row.services.length === 1 ? " container" : " containers") : "None"}</span>
              </button>
              <div className="row-actions">
                {image && <button data-action="run" className="icon-btn" title={"Run " + row.title} aria-label={"Run " + row.title}
                  disabled={!actions.ready(row) || row.target?.kind !== "delete_image"} onClick={() => actions.run(row)}><Icon name="start" size={16}/><span>Run</span></button>}
                {desktop && page === "Volumes" && <button data-action="backup" className="icon-btn" title={volumeBackupBlock(row, true) || "Back up " + row.title} aria-label={"Back up " + row.title}
                  disabled={!actions.ready(row) || !!volumeBackupBlock(row, true)} onClick={() => backup.current?.(row)}><Icon name="download" size={16}/><span>Back up</span></button>}
                <button data-action="remove" className="icon-btn" title={deletionBlock(row) || "Delete " + row.title} aria-label={"Delete " + row.title}
                  disabled={!actions.ready(row) || !!deletionBlock(row)} onClick={() => actions.remove(row)}><Icon name="trash" size={16}/><span>Delete</span></button>
                <button data-action="more" className="icon-btn" disabled={busy} title="More actions" aria-label={"Actions for " + row.title}
                  onClick={() => actions.menu(row)}><Icon name="more" size={16}/></button>
              </div>
            </div>)}
            {!visible.length && <PageState icon="search" title="No results for this filter" actions={<button className="btn" onClick={reset}>Clear filter</button>}>
              Clear the filter to see all {rows.length} {page.toLowerCase()}.</PageState>}
          </div>
        </>}
        <div className="terminal-bar" role="status"><small>{builtin ? rows.length + " built-in networks" : bare ? "0 " + page.toLowerCase() :
          mounts && !shown ? rows.length - mounts + " volumes and " + mounts + " bind mounts" : shown + rows.length + " " + (image ? "images" : network ? "networks" : mounts ? "volumes and bind mounts" : "volumes")}</small>
          {!!chosen.length && <button className="btn small danger" disabled={busy}
            onClick={() => actions.deleteSelected(chosen, () => check(new Set()))}>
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
    network ? [["Driver", kind(row)], ["Scope", row.cells[2]], ...row.details.filter(([name]) => !["Subnet", "Gateway"].includes(name))] :
    [[row.cells[1] === "Bind mount" ? "Type" : "Driver", row.cells[1].replace("Volume / ", "")], ...row.details];
  const [amount, unit = ""] = (image ? row.cells[3] : row.cells[2]).split(" ");
  const linked = row.usage === "unknown" ? "–" : row.services.length;
  return <aside className="container-inspector res-inspector" aria-label={page + " details"}>
    <div className="inspector-head"><h2>{label(page.toLowerCase().slice(0, -1))} details</h2>
      <button className="icon-btn" aria-label={"Close " + page.toLowerCase() + " details"} onClick={back}><Icon name="close" size={16}/></button></div>
    <div className="container-details inspector-scroll">
      <div className="res-identity">
        {image ? <ContainerGlyph image={row.title} icon="stacks"/> : <span className="glyph"><Icon name={network ? "network" : "volume"} size={22}/></span>}
        <div><h3>{row.title}{row.cells[0] !== "<none>" && <Copy value={row.title} name={image ? "image name" : "name"}/>}</h3>
          <span>{row.runtime}</span></div>
      </div>
      <div className="res-figures">{network ? <div className="res-figure"><div><small>Subnet</small><strong className="res-address">{row.subnet ?? "None"}</strong>
          {detail("Gateway") && <code>Gateway {detail("Gateway")}</code>}</div></div> :
        <div className="res-figure"><div><small>Size</small><span><strong>{unit ? amount : "–"}</strong>{unit}</span></div>
          <div><small>Used by</small><span><strong>{linked}</strong>{row.services.length === 1 ? "container" : "containers"}</span></div></div>}</div>
      {desktop && image && row.target?.kind==="delete_image" && <ImageReview header={header} updated={updated}
        source={header.sources?.find(s=>s.label===row.runtime && s.server===row.server)} id={row.target.id} tag={row.target.tag}/>}
      {desktop && page==="Volumes" && <VolumeFiles row={row} refresh={header.onRefresh}
        source={header.sources?.find(s=>s.label===row.runtime && s.server===row.server)}/>}
      <section><h3>Details</h3><dl>
        {fields.map(([name,value],i) => <div key={i} className="contents"><dt>{name}</dt>
          <dd title={value}>{name === "ID" ? <>{value.replace(/^sha256:/, "").slice(0,12)}<Copy name="full ID" value={value}/></> : value}</dd></div>)}
      </dl></section>
      {network && row.services.some(s => s.state === "running") && <section className="res-reach"><h3>Connect from another container</h3>
        {row.named ? <><p>Containers on this network find each other by these names. Add the port the app listens on, such as <code>{row.services.find(s => s.state === "running")?.name}:80</code>.</p>
          {row.services.filter(s => s.state === "running").flatMap(s => (s.names ?? []).map(name =>
            <div key={s.id + name}><code title={name === s.name ? name : name + " is another name for " + s.name}>{name}</code>
              {name !== s.name && <small>{s.name}</small>}<Copy value={name} name={"name " + name}/></div>))}</> :
          <p>Names do not work on this network. Create a network and attach the containers to it, then they can use each other’s names.</p>}
      </section>}
      <section className="res-services"><h3>Used by{network && row.usage !== "unknown" && <small>{row.services.length}</small>}</h3>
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
          "No containers use this " + page.toLowerCase().slice(0, -1) + "."}</p>}
      </section>
      <details open={row.usage === "free"}><summary>Manage<Icon name="chevron" size={14}/></summary>{actions.buttons(row)}</details>
    </div>
  </aside>;
}
