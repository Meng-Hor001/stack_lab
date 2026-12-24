import {ContainerArchive} from "../components/ContainerArchive";
import { WorkflowDialog } from "../components/WorkflowDialog";
import { ComposeProject } from "../components/ComposeProject";
import { ResourceLinks } from "../components/ResourceLinks";
import { Icon } from "../components/Icon";
import "./Containers.css";
import { Select } from "../components/Select";
import { EmptyInventory } from "../components/EmptyInventory";
import { isRemote, rowKey } from "../domain/runtimes";
import type { Page } from "../domain/resources";
import type { useInventory } from "../state/useInventory";
import { commandError } from "../ipc/errors";
import { Monitor } from "../components/Monitor";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  type Edit, type Settings, type HistoryEntry, readExtras, readLimits, readPorts, configure, advancedOptions, batchTargets, healthPort, type Container, desktop, runtimeClient, confirmed,
  create,
  change,
  label,
  matches,
} from "../inventory";
import { Dock } from "../components/Dock";
import { ContainerDetails } from "../components/ContainerDetails";

import { Facts } from "../components/ConfirmDialog";
import { HeadTools } from "../components/HeadTools";
import { PasteRun, localImage } from "../components/PasteRun";
import type { RunPlan } from "../domain/dockerRun";
import { currentUsage, everyMs, type Series } from "../domain/monitoring";
import { useCompactRows } from "../state/preferences";
import { Toast, type Notice } from "../components/Toast";
import { ProgressLine } from "../components/PageState";
import { Splitter } from "../components/Splitter";
import { ContainerTable } from "../components/ContainerTable";
import { ContainerDialog } from "../components/ContainerDialog";

type Props = {
  links?:Omit<React.ComponentProps<typeof ResourceLinks>,"row">;
  notify?: (notice: Notice) => void;
  /** Usage history by container, for the list and the inspector. */
  series?: Map<string, Series>;
  /** Opens the API client on one published port. */
  openPort?: (row: Container, port: string) => void;
  page: Page;
  navigate: (page: Page) => void;
  state: ReturnType<typeof useInventory>;
};

const connectedSources = (sources: { images: string[] }[]) => sources.length === 1;

export function Containers({ links,page, navigate, state, series, openPort }: Props) {
  const {
    rows, sources, server, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
  } = state;
  const [workflow,openWorkflow] = useState<Container>();
  const [settings,setSettings]=useState<Settings>();
  const [events,setEvents]=useState<HistoryEntry[]>([]);
  const [archive,backup]=useState<Container>();
  const [copyFrom,duplicate] = useState<Container>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [height, resize] = useState(412),
    [width, adjust] = useState(400);
  const row = rows.find(r => rowKey(r) === id);
  const [runtime,restrict] = useState("");
  const compose = status === "compose";
  const [vacated, vacate] = useState(false);
  const candidates = rows;
  const scope = runtime ? candidates.filter(r => r.runtime?.engine === runtime) : candidates;
  useEffect(() => { restrict(""); }, [page]);
  const matching = q ? scope.filter(r => matches(r, q, "", server)) : scope;
  const projects = matching.filter(r => r.compose_project);
  const visible = compose ? projects : status ? matching.filter(r => matches(r, "", status, server)) : matching;
  const quickFilters: [string,string,number][] = [
    ["", "All", matching.length],
    ["running", "Running", matching.filter(r => r.state === "running").length],
    ["exited", "Stopped", matching.filter(r => r.state === "exited").length],
  ];
  if (matching.some(r=>r.state==="paused")) quickFilters.push(["paused","Paused",matching.filter(r=>r.state==="paused").length]);
  if (matching.some(r => r.health === "unhealthy") || status === "unhealthy")
    quickFilters.push(["unhealthy", "Unhealthy", matching.filter(r => r.health === "unhealthy").length]);
  if (!quickFilters.some(([value]) => value === status)) quickFilters.push([status, compose ? "Compose projects" : label(status), visible.length]);
  const compact = useCompactRows();
  const [pasting, paste] = useState(false);
  const [step, progress] = useState("");
  // The menu can belong to a row that is not selected yet.
  const [anchor, place] = useState<{ key: string; top: number; right: number }>();
  const target = rows.find(r => rowKey(r) === anchor?.key) ?? row;
  const [checked, setChecked] = useState(new Set<string>());
  const deletion = useRef<HTMLDialogElement>(null);
  const marked = visible.filter(r => checked.has(rowKey(r)));
  const stopping = batchTargets(marked, "stop");
  const deleting = batchTargets(marked, "remove");
  const [batch, setBatch] = useState<{action:"remove"|"stop"; targets:Container[]}>({action:"remove",targets:[]});
  const selected = batch.targets;
  const verb = batch.action === "remove" ? "Delete" : "Stop";
  function review(action:"remove"|"stop", targets:Container[]) {
    if (!targets.length || busy || !server || stale) return;
    setBatch({action,targets});
    deletion.current?.showModal();
  }
  useEffect(() => {
    setChecked(new Set());
    deletion.current?.close();
  }, [q, status, time, page, server, compose, runtime]);
  function check(keys: string[], enabled: boolean) {
    setChecked(old => {
      const next = new Set(old);
      for (const key of keys) {
        if (enabled) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }
  async function applyBatch() {
    if (busy || !server || stale || !selected.length) return;
    deletion.current?.close();
    lock(true);
    fail("");
    tell("");
    const completed: Container[] = [];
    let problem = "";
    try {
      for (const item of selected) {
        try {
          if (desktop && !item.runtime) throw Error("Runtime unavailable");
          const execute = item.runtime ? runtimeClient(item.runtime.engine).change : change;
          await execute(item, batch.action);
          completed.push(item);
        } catch (err) {
          const skipped = selected.length - completed.length - 1;
          problem = [item.runtime?.label, item.name, commandError(err).message,
            skipped ? "Skipped " + skipped + "." : ""].filter(Boolean).join(" · ");
          break;
        }
      }
      const latest = await refresh();
      if (!latest) {
        fail([problem, "Could not verify the batch. Refresh before retrying."].filter(Boolean).join(" "));
        return;
      }
      const verified = completed.filter(item =>
        (!item.runtime || latest.sources.some(s => s.engine === item.runtime?.engine && s.server === item.runtime.server)) &&
        confirmed(latest.rows.filter(r => rowKey(r) === rowKey(item)), item.id, batch.action)).length;
      const summary = "Verified " + verified + " of " + selected.length + (batch.action === "remove" ? " deletions." : " stops.");
      if (problem || verified !== selected.length) fail(summary + " " + (problem || "Check the original runtime."));
      else tell(summary);
    } finally {
      setChecked(new Set());
      lock(false);
    }
  }
  const running = visible.filter((r) => r.state === "running").length;
  const actionTrigger = useRef<HTMLButtonElement | null>(null);
  const actionPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      const node = event.target as Node;
      if (!actionPanel.current?.contains(node) && !actionTrigger.current?.contains(node)) toggle(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      toggle(false);
      actionTrigger.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    // The menu is fixed to its row, so close it when the list moves.
    const moved = () => toggle(false);
    window.addEventListener("resize", moved);
    document.addEventListener("scroll", moved, true);
    actionPanel.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    return () => {
      window.removeEventListener("resize", moved);
      document.removeEventListener("scroll", moved, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menu, toggle]);
  function showMenu(key: string, button: HTMLButtonElement) {
    if (menu && anchor?.key === key) { toggle(false); return; }
    actionTrigger.current = button;
    const box = button.getBoundingClientRect();
    place({ key, top: box.bottom + 4, right: window.innerWidth - box.right });
    toggle(true);
  }
  function choose(action: (row: Container) => void) {
    if (!target) return;
    toggle(false);
    select(rowKey(target));
    fail("");
    action(target);
  }
  const [open, setOpen] = useState(0);
  const [shell, openShell] = useState(0);
  function focus() {
    setMonitor(false);
    setOpen(previous => previous + 1);
  }
  useEffect(() => {
    setMonitor(false);
    toggle(false);
    setOpen(0);
    openShell(0);
    if (id) vacate(false);
  }, [id]);
  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (modal) {
      panel.showModal();
      panel.scrollTop = 0;
      if (modal === "rename") panel.querySelector<HTMLInputElement>('[name="newName"]')?.select();
    } else if (panel.open) {
      panel.close();
      if (document.activeElement === document.body) actionTrigger.current?.focus();
    }
  }, [modal]);
  useEffect(() => {
    if (modal && error) dialog.current?.querySelector('[role="alert"]')?.scrollIntoView({block:"center"});
  }, [modal,error]);
  async function control(target:Container,operation:Edit["operation"],changes:Edit["changes"]={},new_name?:string){
    const source=target.runtime;
    if (desktop && !source?.connection?.generation) throw Error("Refresh the runtime before editing.");
    return (desktop ? runtimeClient(source!.engine).configure : configure)({
      source:{id:target.id,server:source?.server??"",generation:source?.connection?.generation??""},
      name:target.name,started:target.started??"",state:target.state,previous:target.limits??{},changes,operation,new_name,
    });
  }
  async function reviewContainer(target:Container,operation:"settings"|"events"){
    toggle(false);
    lock(true);
    fail("");
    try{
      const result=await control(target,operation);
      if(Array.isArray(result)){setEvents(result);show("events");}
      else if(result){setSettings(result);duplicate(target);show("create");}
    }catch(error){
      const {code,message}=commandError(error);
      if(code!=="cancelled") fail(message);
    }finally{lock(false)}
  }
  function close() {
    setSettings(undefined);
    setEvents([]);
    duplicate(undefined);
    show(null);
    fail("");
  }
  /** Creates the reviewed container. Downloads its image first when this runtime does not have it. */
  async function createPasted({ draft }: RunPlan, chosen: typeof sources[number]) {
    if (busy || !server) return "Wait for the current action to finish.";
    lock(true);
    fail("");
    tell("");
    try {
      const client = runtimeClient(chosen.engine);
      let images = chosen.images;
      if (!localImage(images, draft.image)) {
        progress("Downloading image…");
        await client.resourceAction(chosen.server, { kind: "pull_image", reference: draft.image });
        images = (await refresh())?.sources.find(source => source.engine === chosen.engine && source.server === chosen.server)?.images ?? [];
        lock(true);
      }
      const image = localImage(images, draft.image);
      if (!image) return "The image was downloaded, but it is not in the local list yet. Refresh, then try again.";
      progress("Creating…");
      const next = await client.create({ ...draft, image });
      paste(false);
      search(""); filter(""); restrict("");
      const latest = await refresh(rowKey({ id: next, runtime: desktop ? chosen : undefined }));
      if (latest && confirmed(latest.rows, next, "create")) tell("Container created. " + draft.name + " is ready to start");
      else fail("The container was created, but its state could not be verified. Refresh before retrying.");
      return "";
    } catch (reason) {
      const { code, message } = commandError(reason);
      if (code === "outcome_unknown") { paste(false); await refresh(); fail("Create outcome unknown. " + message); return ""; }
      return code === "cancelled" ? "" : message;
    } finally {
      progress("");
      lock(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>, first = false) {
    event.preventDefault();
    const modal = first ? "create" : state.modal;
    if (!modal || busy || !server) return;
    const fields = new FormData(event.currentTarget);
    const get = (k: string) => String(fields.get(k) || "").trim();
    lock(true);
    fail("");
    tell("");
    try {
      const source = modal === "create"
        ? sources.find(source => source.engine === get("runtime"))
        : row?.runtime;
      if (desktop && !source) throw Error("Select an available runtime first.");
      const client = source ? runtimeClient(source.engine) : undefined;
      let next = row?.id ?? "";
      if(modal==="events"){close();return;}
      if (modal==="configure"||modal==="rename"||modal==="pause"||modal==="resume"){
        if(!row) throw Error("Select the current container.");
        if(modal==="configure") await control(row,undefined,readLimits(fields,row.limits??{restart:"no"}));
        else await control(row,modal,{},modal==="rename"?get("newName"):undefined);
        close();
        if(modal==="rename") search("");
        if(modal==="pause"||modal==="resume") filter("");
        if(await refresh(id)) tell({rename:"Container renamed.",pause:"Container paused.",resume:"Container resumed.",configure:"Container settings updated."}[modal]);
        return;
      }
      if (modal === "create") {
        if (copyFrom && desktop && (!source?.connection?.generation || source.server!==copyFrom.runtime?.server ||
            source.engine!==copyFrom.runtime?.engine || source.connection.generation!==copyFrom.runtime.connection?.generation))
          throw Error("Runtime changed. Reopen Duplicate from the original container.");
        next = await (desktop ? client!.create : create)({
          name: get("name"),
          image: get("image"),
          copy_from:copyFrom && (desktop||settings) ? {id:copyFrom.id,server:source?.server??"",generation:source?.connection?.generation??""} : undefined,
          ...readExtras(fields),recreate:!!settings,
          host:null, target:null, ports:readPorts(fields), limits:readLimits(fields),
          command:String(fields.get("command")||"").replace(/\r?\n+$/,"").split(/\r?\n/).filter((s,_i,a)=>s || a.length>1),
          entrypoint:get("entrypoint")||undefined,workdir:get("workdir")||undefined,
          ...advancedOptions(String(fields.get("environment") ?? ""), get("volumes")),
        });
      } else if (row) await (desktop ? client!.change : change)(row, modal);
      close();
      const latest = await refresh(rowKey({ id: next, runtime: desktop ? source : undefined }));
      if (!latest) return;
      const owner = (r: typeof source) => r?.engine === source?.engine && r?.server === source?.server;
      if (desktop && !latest.sources.some(owner)) {
        fail("Could not verify the action on the original runtime. Check Engine Center before retrying.");
        return;
      }
      const updated = desktop ? latest.rows.filter(r => owner(r.runtime)) : latest.rows;
      if (!confirmed(updated, next, modal, row?.started)) {
        fail(
          modal === "restart"
            ? "Restart could not be verified. Check the container before retrying."
            : "Docker returned, but the expected state was not observed. Check the inventory before retrying.",
        );
        return;
      }
      const name = modal === "create" ? get("name") : row?.name;
      const place = name + " on " + (source?.label ?? "Local Docker");
      if (modal === "create") { search(""); filter(""); restrict(""); setFirst(false); }
      if (modal === "remove") vacate(true);
      tell(
        {
          create: "Container created. " + (first ? "Start it when you are ready" : name + " is ready to start"),
          start: "Container started. " + place,
          stop: "Container stopped. " + place,
          restart: "Container restarted. " + place,
          remove: "Container removed. " + name + ", " + row?.id.slice(0, 12),
        }[modal],
      );
    } catch (e) {
      const { message, code } = commandError(e);
      if (code === "container_gone") {
        close();
        select("");
        if (await refresh("")) tell(message);
        return;
      }
      if (code === "outcome_unknown") {
        close();
        await refresh();
        fail(label(modal) + " outcome unknown. " + message);
      } else if (code === "cancelled") close();
      else fail(message);
    } finally {
      lock(false);
    }
  }
  const removable = ["created", "exited", "dead"].includes(target?.state || "");
  const [first, setFirst] = useState(false);
  const none = !rows.length;
  const actionable = !stale && !!server;
  function message(text: string, tone: Notice["tone"]): Notice {
    const [title, ...rest] = text.split(". ");
    return { title: title.replace(/\.$/, ""), detail: rest.join(". "), tone };
  }
  const toast = modal || stale || page !== "Containers" ? null : error ? message(error, error.includes("outcome unknown") ? "amber" : "danger") :
    notice ? message(notice, "mint") : null;
  const summary = series && server && !stale && running ? "Usage updates every " + everyMs / 1000 + " seconds" : none ? "0 containers" : visible.length === scope.length
    ? visible.length + " of " + scope.length + " containers, " + running + " running" : visible.length + " of " + scope.length + " containers shown";
  const clear = () => { search(""); filter(""); restrict(""); };
  return (
      <div className={page === "Containers" ? "contents" : "hidden"}>
      <main className="screen container-screen" aria-busy={busy}>
        <ProgressLine active={!!busy}/>
        {busy && !modal && <span className="refresh-pill" role="status"><Icon name="refresh" size={14}/>Refreshing containers…</span>}
        <div className="page-head inventory-heading">
          <h1>Containers</h1>
          {time && <small>{none ? "0 containers" : scope.length}</small>}
          <div className="spacer"/>
          <button className="icon-btn" aria-label="Refresh containers" title="Refresh containers" disabled={busy}
            onClick={() => { tell(""); void refresh(); }}><Icon name="refresh" size={18}/></button>
          {desktop && <HeadTools label="Compose and restore" trigger={<Icon name="more" size={18}/>}>
              <ContainerArchive volumes={()=>navigate("Volumes")} state={state} backup={archive} close={()=>backup(undefined)}/>
              <ComposeProject state={state}/>
            </HeadTools>}
          <button disabled={busy || !server} className="btn" onClick={() => paste(true)}>Paste docker run</button>
          <button disabled={busy || !server} className="btn primary" onClick={() => none && connectedSources(sources) ? setFirst(true) : show("create")}>Create container</button>
        </div>
        <div className="container-split" style={{ "--inspector": width + "px", flexBasis: "min(" + height + "px, 62vh)",
          gridTemplateColumns: row || (none && server) || vacated ? "minmax(0,1fr) min(" + width + "px, 48%)" : "minmax(0,1fr)" } as React.CSSProperties}>
          <section data-compact={compact} className="inventory-pane">
            {!none && <>
            <div className="inventory-controls">
              <label className="search-field">
                <Icon name="search" size={16}/>
                <input type="search" placeholder="Search name, image or port"
                  id="container-query" aria-label="Search containers" value={q} onChange={e => search(e.target.value)}/>
              </label>
              {(sources.length > 1 || runtime) && <Select className="runtime-filter" aria-label="Filter by runtime"
                value={runtime} onChange={e => restrict(e.target.value)}>
                <option value="">All runtimes</option>
                {sources.map(source => <option key={source.engine} value={source.engine}>{source.label}</option>)}
                {runtime && !sources.some(s => s.engine === runtime) && <option value={runtime}>Disconnected</option>}
              </Select>}
              <div className="segmented" role="group" aria-label="Container status">
                {quickFilters.map(([value, name, total]) =>
                  <button key={value} aria-pressed={status === value} onClick={() => filter(value)}
                    title={value === "running" ? "Running only" : name}>{name} {total}</button>)}
              </div>
            </div>
            {marked.length > 0 && <div className="selection-bar">
              <button className="link" aria-label="Clear selection" onClick={() => setChecked(new Set())}>
                <Icon name="close" size={14}/>{marked.length} selected
              </button>
              <button className="btn small amber" disabled={!stopping.length || busy || !actionable}
                onClick={() => review("stop",stopping)}>Stop selected ({stopping.length})</button>
              <button className="btn small outline-danger" disabled={!deleting.length || busy || !actionable}
                onClick={() => review("remove",deleting)}>Delete selected ({deleting.length})</button>
            </div>}
            </>}
            {!visible.length ? <EmptyInventory busy={busy} connected={!!server} compose={compose} total={scope.length}
              filtered={!!(q || status || runtime) && !none} retry={() => void refresh()} clear={clear}
              navigate={navigate} sources={sources} first={first} setFirst={setFirst} submit={event => void submit(event, true)} error={error}/> :
              <div className="inventory-scroll">
              <ContainerTable batch={actionable ? review : undefined} reload={() => {tell(""); void refresh();}} checked={checked} check={actionable ? check : undefined}
                visible={visible} row={row} busy={busy} select={select} usage={series && (r => currentUsage(series, r, Date.now()))}
                more={stale ? undefined : showMenu} menu={menu ? anchor?.key : undefined}
                action={actionable ? (key, verb) => {
                  select(key);
                  fail("");
                  show(verb);
                } : undefined} />
            </div>}
            {row && !visible.includes(row) && visible.length > 0 && <div className="banner banner-amber hidden-selection" role="status"><Icon name="info" size={18}/>
              <div><strong>Selected container is hidden by the filter</strong>{visible.length} of {scope.length} containers match. {row.name} stays selected</div>
              <button className="btn" onClick={clear}>Clear filter</button></div>}
          </section>
          {row ? <aside className="container-inspector">
            <Splitter side size={width} onResize={adjust} />
            <ContainerDetails key={id} row={row} busy={busy || !actionable} series={series} logs={focus} terminal={() => openShell(n => n + 1)} tell={tell} fail={fail}
              metrics={() => setMonitor(true)} test={port => openPort?.(row, port)} close={() => select("")}>
              {links && !stale && <ResourceLinks row={row} {...links}/>}
            </ContainerDetails>
          </aside> : ((none && server) || vacated) && <aside className="container-inspector" data-empty={none}>
            <div className="inspector-head"><h2>Container details</h2>
              {!none && <button className="icon-btn" aria-label="Close container details" onClick={() => vacate(false)}><Icon name="close" size={16}/></button>}</div>
            {none ? <p>Details appear after you select a container.</p> : <div className="inspector-blank"><Icon name="cube" size={32}/>Select a container to inspect ports and actions</div>}
          </aside>}
          <Splitter side={false} size={height} onResize={resize} />
        </div>
        {page === "Containers" && monitor && row ? <div className="dock-frame"><Monitor
            key={JSON.stringify([id, row.state, row.started, row.restarts])}
            row={row} back={() => { setMonitor(false); focus(); }} close={() => setMonitor(false)}/></div> : null}
        {!row && page === "Containers" && <div className="dock-frame">
          <Dock row={null} offline={false} open={0} visible summary={summary} place={none ? sources.map(s => s.label).join(", ") : undefined}/>
        </div>}
        {row && <div className="dock-frame" hidden={monitor}>
          <Dock key={JSON.stringify([page, stale, id, row.state, row.started, row.restarts])} row={row} offline={stale} open={open} shell={shell} summary={summary}
            visible={page === "Containers" && !monitor && !stale} metrics={() => setMonitor(true)} start={() => show("start")}/>
        </div>}
      </main>
      {menu && target && page === "Containers" && <div ref={actionPanel} className="action-menu" role="menu" aria-label={"Actions for " + target.name}
        style={anchor && { right: anchor.right, ...(anchor.top > window.innerHeight - 360 ? { bottom: window.innerHeight - anchor.top + 40 } : { top: anchor.top }) }}>
        {!busy && !stale && <>
          {target.state === "running" && <button role="menuitem" onClick={()=>choose(()=>show("restart"))}>Restart</button>}
          <button role="menuitem" onClick={()=>choose(()=>show("rename"))}>Rename</button>
          {["running","paused"].includes(target.state) && <button role="menuitem" onClick={()=>choose(r=>show(r.state==="running"?"pause":"resume"))}>{target.state==="running"?"Pause":"Resume"}</button>}
          <button role="menuitem" onClick={()=>choose(r=>void reviewContainer(r,"settings"))}>Edit and recreate</button>
          {desktop && !isRemote(target.runtime) && target.ports.some(healthPort) && <button role="menuitem" onClick={()=>choose(openWorkflow)}>Run workflow</button>}
          {desktop && !isRemote(target.runtime) && <button role="menuitem" disabled={!["created","exited"].includes(target.state)}
            title="Stop the container before backing it up" onClick={()=>choose(backup)}>Back up container</button>}
          <button role="menuitem" onClick={()=>choose(r=>void reviewContainer(r,"events"))}>Event history</button>
        </>}
        <button role="menuitem" disabled={busy || stale} onClick={()=>choose(()=>show("configure"))}>Resource limits and restart</button>
        <button role="menuitem" disabled={busy || stale} onClick={()=>choose(r=>{duplicate(r);show("create");})}>Duplicate container</button>
        <button role="menuitem" aria-label={"Remove " + target.name} disabled={!removable || busy || stale} className="text-danger" onClick={()=>choose(()=>show("remove"))}>Remove</button>
        {!removable && <p>Stop the container before removing it</p>}
      </div>}
      {pasting && <PasteRun sources={sources} rows={rows} busy={step} close={() => paste(false)} create={createPasted}
        volumes={source => links?.groups?.find(g => (!desktop || g.runtime === source.label) && g.data.server === source.server)?.data.volumes.map(v => v.name)}/>}
      <Toast notice={toast} dismiss={() => { tell(""); fail(""); }}/>
      <dialog ref={deletion} aria-label={verb + " selected containers"} className="sheet">
        <div className="sheet-body">
          <h2>{verb} {selected.length} {selected.length === 1 ? "container" : "containers"}</h2>
          <p>{batch.action === "remove" ? "Their writable layers will be lost. Volumes are retained." : "Requests to their published ports may fail until they start again."}</p>
          <Facts items={selected.map(item => [item.name, (item.runtime?.label ?? "Local Docker") + ", " + item.id.slice(0,12)])}/>
        </div>
        <div className="sheet-actions">
          <button className="btn" autoFocus onClick={() => deletion.current?.close()}>Cancel</button>
          <button disabled={busy || !actionable || !selected.length} className="btn danger" onClick={applyBatch}>{verb} selected</button>
        </div>
      </dialog>
      {workflow && <WorkflowDialog row={workflow} close={()=>openWorkflow(undefined)} refresh={refresh}/>}
      <ContainerDialog settings={settings} events={events} namedVolumes={copyFrom?.runtime && links?.groups?.find(g=>
        g.runtime===copyFrom.runtime?.label && g.data.server===copyFrom.runtime.server)?.data.references
        ?.find(r=>r.id===copyFrom.id)?.mounts.flatMap(m=>m.kind==="volume" && m.name &&
          !/[\r\n:]/.test(m.name+m.destination) ? [m.name+":"+m.destination+":ro"] : [])}
        copyFrom={copyFrom} dialog={dialog} modal={modal} busy={busy} close={close}
        submit={submit} rows={rows} sources={sources} row={row} server={server} error={error} />
      </div>
  );
}
