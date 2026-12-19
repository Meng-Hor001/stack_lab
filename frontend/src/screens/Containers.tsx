import { ResourceLinks } from "../components/ResourceLinks";
import { Icon } from "../components/Icon";
import "./Containers.css";
import { Select } from "../components/Select";
import { EmptyInventory } from "../components/EmptyInventory";
import { rowKey } from "../domain/runtimes";
import type { Page } from "../domain/resources";
import type { useInventory } from "../state/useInventory";
import { commandError } from "../ipc/errors";
import { Monitor } from "../components/Monitor";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  type Edit, type Settings, type HistoryEntry, readExtras, readLimits, readPorts, configure, advancedOptions, batchTargets, type Container, demo, desktop, runtimeClient, confirmed, resetDemo,
  create,
  change,
  label,
  matches,
} from "../inventory";
import { Dock } from "../components/Dock";
import { ContainerDetails } from "../components/ContainerDetails";

import { Sidebar } from "../components/Sidebar";
import { Splitter } from "../components/Splitter";
import { ContainerTable } from "../components/ContainerTable";
import { ContainerDialog } from "../components/ContainerDialog";

type Props = {
  links?:Omit<React.ComponentProps<typeof ResourceLinks>,"row">;
  compose?: boolean;
  openPort?: (port:string) => void;
  page: Page;
  navigate: (page: Page) => void;
  state: ReturnType<typeof useInventory>;
};

export function Containers({ links,page, navigate, state, openPort, compose = false }: Props) {
  const {
    rows, sources, server, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
  } = state;
  const [settings,setSettings]=useState<Settings>();
  const [events,setEvents]=useState<HistoryEntry[]>([]);
  const [copyFrom,duplicate] = useState<Container>();
  const [generation, reset] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const [height, resize] = useState(410),
    [width, adjust] = useState(376);
  const row = rows.find(r => rowKey(r) === id);
  const [runtime,restrict] = useState("");
  const candidates = compose ? rows.filter(r => r.compose_project) : rows;
  const scope = runtime ? candidates.filter(r => r.runtime?.engine === runtime) : candidates;
  useEffect(() => { restrict(""); }, [page,compose]);
  const matching = q ? scope.filter(r => matches(r, q, "", server)) : scope;
  const visible = status ? matching.filter(r => matches(r, "", status, server)) : matching;
  const quickFilters: [string,string,number][] = [
    ["", "All", matching.length],
    ["running", "Running", matching.filter(r => r.state === "running").length],
    ["exited", "Stopped", matching.filter(r => r.state === "exited").length],
  ];
  if (matching.some(r=>r.state==="paused")) quickFilters.push(["paused","Paused",matching.filter(r=>r.state==="paused").length]);
  if (matching.some(r => r.health === "unhealthy") || status === "unhealthy")
    quickFilters.push(["unhealthy", "Unhealthy", matching.filter(r => r.health === "unhealthy").length]);
  if (!quickFilters.some(([value]) => value === status)) quickFilters.push([status, label(status), visible.length]);
  const [compact, setCompact] = useState(() => {
    try { return window.localStorage?.getItem("stacklab.compactRows") === "true"; }
    catch { return false; }
  });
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
  const actionTrigger = useRef<HTMLButtonElement>(null);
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
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menu, toggle]);
  const [open, setOpen] = useState(0);
  function focus() {
    setMonitor(false);
    setOpen(previous => previous + 1);
  }
  useEffect(() => {
    setMonitor(false);
    toggle(false);
    setOpen(0);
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
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || busy || !server) return;
    if (modal === "reset") {
      resetDemo();
      reset(v => v + 1);
      search("");
      filter("");
      setMonitor(false);
      setOpen(0);
      toggle(false);
      close();
      await refresh("");
      tell("Demo data restored.");
      return;
    }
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
      if (modal === "create") { search(""); filter(""); restrict(""); }
      tell(
        {
          create: "Container created. Start it when ready.",
          start: "Container started.",
          stop: "Container stopped.",
          restart: "Container restarted.",
          remove: "Container removed.",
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
        fail(message);
      } else if (code === "cancelled") close();
      else fail(message);
    } finally {
      lock(false);
    }
  }
  const removable = ["created", "exited", "dead"].includes(row?.state || "");
  return (
      <div className={page === "Containers" ? "contents" : "hidden"}>
      {page === "Containers" && <Sidebar page="Containers" navigate={navigate} />}
      <main className="container-screen grid min-w-0 min-h-0" style={{ gridTemplateRows: "min(" + height + "px, 62vh) 1fr" }}>
        <div
          className="grid min-w-0 min-h-0 relative"
          style={{
            gridTemplateColumns: row ? "minmax(0,1fr) min(" + width + "px, 48%)" : "minmax(0,1fr)",
          }}
        >
          <section data-compact={compact} className="inventory-pane flex min-w-0 min-h-0 flex-col">
            <div className="inventory-heading">
              <h1>{compose ? "Compose projects" : "All containers"}</h1>
              {time && <span className="total-count">{scope.length}</span>}
              <button className="plain refresh-list" aria-label="Refresh containers" title="Refresh containers" disabled={busy}
                onClick={() => { tell(""); void refresh(); }}>
                <Icon name="refresh" size={16} className={busy ? "animate-spin" : ""}/>
              </button>
              {demo && <button className="plain reset-demo" disabled={busy} title="Reset demo" aria-label="Reset demo" onClick={() => show("reset")}>
                <span>Reset demo</span><Icon name="refresh" size={15}/>
              </button>}
              {!compose && <button disabled={busy || !server} className="primary create-container" title="Create container" aria-label="Create container"
                onClick={() => show("create")}>
                <Icon name="plus" size={17}/><span>Create container</span>
              </button>}
            </div>
            <div className="inventory-controls">
              <label className="container-search">
                <Icon name="search" size={17}/>
                <input type="search" placeholder="Search containers, images or ports"
                  id="container-query" aria-label="Search containers" value={q}
                  onChange={e => search(e.target.value)}/>
              </label>
              {(sources.length > 1 || runtime) && <Select className="runtime-filter" aria-label="Filter by runtime"
                value={runtime} onChange={e => restrict(e.target.value)}>
                <option value="">All runtimes</option>
                {sources.map(source => <option key={source.engine} value={source.engine}>{source.label}</option>)}
                {runtime && !sources.some(s => s.engine === runtime) && <option value={runtime}>Disconnected</option>}
              </Select>}
              <Select aria-label="Status" value={status} onChange={e => filter(e.target.value)}>
                <option value="">All statuses</option>
                {[...new Set([...scope.map(r => r.state), "unhealthy", status])]
                  .filter(Boolean).map(s => <option key={s} value={s}>{label(s)}</option>)}
              </Select>
              <button className="density-toggle" aria-label="Compact rows" aria-pressed={compact}
                title={compact ? "Use comfortable rows" : "Use compact rows"}
                onClick={() => {
                  setCompact(!compact);
                  try { window.localStorage.setItem("stacklab.compactRows", String(!compact)); }
                  catch { /* The current view still works without local storage. */ }
                }}>
                <Icon name={compact ? "comfortable" : "compact"}/>
              </button>
            </div>
            <div className="container-filters" role="group" aria-label="Container status">
              {quickFilters.map(([value, name, total]) =>
                <button key={value} className="plain" aria-pressed={status === value} onClick={() => filter(value)}
                  title={value === "running" ? "Running only" : name}>
                  {name} <small>{total}</small>
                </button>)}
            </div>
            {marked.length > 0 && <div className="selection-bar">
              <button className="plain" aria-label="Clear selection" onClick={() => setChecked(new Set())}>
                <Icon name="close" size={15}/>{marked.length} selected
              </button>
              <button className="text-amber-200" disabled={!stopping.length || busy || stale || !server}
                onClick={() => review("stop",stopping)}>Stop selected ({stopping.length})</button>
              <button className="border-danger/30 bg-danger/10 text-danger"
                disabled={!deleting.length || busy || stale || !server}
                onClick={() => review("remove",deleting)}>Delete selected ({deleting.length})</button>
            </div>}
            {!visible.length ? <EmptyInventory busy={busy} connected={!!server} compose={compose}
              filtered={!!(q || status || runtime)} retry={() => void refresh()} clear={() => { search(""); filter(""); restrict(""); }}
              navigate={navigate} hasImages={sources.some(s => s.images?.length > 0)}
              create={() => show("create")} error={error} /> : <div className="flex-1 overflow-auto">
              <ContainerTable batch={stale || !server ? undefined : review} reload={() => {tell(""); void refresh();}} checked={checked} check={stale || !server ? undefined : check} visible={visible} row={row} busy={busy} select={select}
                action={stale || !server ? undefined : (key, verb) => {
                  select(key);
                  fail("");
                  show(verb);
                }} />
            </div>}
            {(!!visible.length || stale || notice || row) && <footer className="inventory-footer" role="status">
              {stale ? (
                <span role="alert" className="text-danger" title={error}>Stale snapshot · {time} · Container actions disabled
                  <button className="plain h-5" disabled={busy} onClick={() => void refresh()}>Reinspect</button>
                </span>
              ) : error && !modal ? (
                <span className="text-danger">{error}</span>
              ) : row && !visible.includes(row) ? (
                <span>Selection hidden by filters
                  <button className="plain h-5 text-mint" onClick={() => { search(""); filter(""); restrict(""); }}>Clear filters</button>
                </span>
              ) : (
                notice ||
                ((demo ? "Demo data · " : "") + visible.length + " of " + scope.length +
                  " containers · " + running + " running")
              )}
            </footer>}
          </section>
          {row && <aside className="container-inspector relative min-h-0 overflow-auto border-l border-line bg-panel [&_button[aria-pressed=true]]:text-mint">
            <Splitter side size={width} onResize={adjust} />
            <div className="panel-bar inspector-head sticky top-0 z-2 border-b border-line">
              <h2>Container details</h2>
              <button
                className="plain ml-auto"
                aria-pressed={monitor}
                disabled={row.state !== "running" || stale || busy}
                onClick={() => setMonitor(!monitor)}
              >
                <Icon name="metrics" size={16}/>Metrics
              </button>
              <button
                ref={actionTrigger} aria-label="More actions" aria-expanded={menu}
                className="plain"
                disabled={!row || stale || busy}
                onClick={() => toggle(!menu)}
              >
                <img alt="" src="/icons/more.svg" />
              </button>
              <button className="plain" aria-label="Close container details" disabled={busy} onClick={() => select("")}>
                <Icon name="close" size={18}/>
              </button>
            </div>
            {menu && (
              <div ref={actionPanel} className="absolute right-3.5 top-11 z-4 max-h-[45vh] overflow-auto w-64 rounded-xl border border-edge bg-raised p-1.5 shadow-xl [&_p]:mx-2 [&_p]:text-sm [&_p]:wrap-anywhere">

                {row && !busy && !stale && <>
                  <button className="plain w-full justify-start" onClick={()=>{toggle(false);show("rename")}}>Rename</button>
                  {["running","paused"].includes(row.state) && <button className="plain w-full justify-start" onClick={()=>{toggle(false);show(row.state==="running"?"pause":"resume")}}>{row.state==="running"?"Pause":"Resume"}</button>}
                  <button className="plain w-full justify-start" onClick={()=>reviewContainer(row,"settings")}>Edit and recreate</button>
                  <button className="plain w-full justify-start" onClick={()=>reviewContainer(row,"events")}>Event history</button>
                </>}
                <button className="plain w-full justify-start" disabled={busy || stale}
                  onClick={()=>{toggle(false);show("configure");}}>Resource limits and restart</button>
                <button className="plain w-full justify-start" disabled={busy || stale}
                  onClick={()=>{toggle(false);duplicate(row);show("create");}}>Duplicate container</button>
                <button
                  disabled={!removable || busy}
                  className="plain w-full justify-start text-danger enabled:hover:bg-danger/10"
                  onClick={() => {
                    toggle(false);
                    show("remove");
                  }}
                >
                  Remove
                </button>
                {!removable && <p>Stop before removing.</p>}
                <p>Created {row?.created}</p>
              </div>
            )}
            {row && (
              <ContainerDetails openPort={openPort}
                row={row}
                busy={busy || stale || !server}
                focus={focus}
                show={show}
                tell={tell}
                fail={fail}
              />
            )}
            {links && !stale && <ResourceLinks row={row} {...links}/>}
          </aside>}
          <Splitter side={false} size={height} onResize={resize} />
        </div>
        {page === "Containers" && monitor && row ? (
          <Monitor
            key={JSON.stringify([id, row.state, row.started, row.restarts])}
            row={row}
            close={() => setMonitor(false)}
          />
        ) : null}
        {!row && page === "Containers" && <div className="dock-frame grid min-h-0 min-w-0">
          <Dock row={null} offline={false} open={0} visible />
        </div>}
        {row && <div className="dock-frame min-h-0 min-w-0 [&:not([hidden])]:grid" hidden={!!(monitor && row)}>
          <Dock key={JSON.stringify([page, stale, id, generation, row.state, row.started, row.restarts])} row={row} offline={stale} open={open} visible={page === "Containers" && !monitor && !stale} />
        </div>}
      </main>
      <dialog ref={deletion} aria-label={verb + " selected containers"} className="m-auto w-[510px] rounded-2xl border border-edge bg-raised p-6 text-ink backdrop:bg-black/60">
        <h2>{verb} {selected.length} {selected.length === 1 ? "container" : "containers"}?</h2>
        <p className="mx-0">{batch.action === "remove" ? "Only the containers listed below will be deleted. Their writable layers will be lost. Volumes are retained." : "Only the running containers listed below will stop. Active connections may be interrupted."}</p>
        <ul className="max-h-[40vh] overflow-auto">
          {selected.map(item => <li key={rowKey(item)} className="border-t border-line py-2 wrap-anywhere">
            <strong>{item.name}</strong> · {item.runtime?.label ?? "Demo"} · <code>{item.id.slice(0,12)}</code>
          </li>)}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button autoFocus onClick={() => deletion.current?.close()}>Cancel</button>
          <button disabled={busy || stale || !server || !selected.length} className="bg-danger text-canvas" onClick={applyBatch}>{verb} selected</button>
        </div>
      </dialog>
      <ContainerDialog settings={settings} events={events} namedVolumes={copyFrom?.runtime && links?.groups?.find(g=>
        g.runtime===copyFrom.runtime?.label && g.data.server===copyFrom.runtime.server)?.data.references
        ?.find(r=>r.id===copyFrom.id)?.mounts.flatMap(m=>m.kind==="volume" && m.name &&
          !/[\r\n:]/.test(m.name+m.destination) ? [m.name+":"+m.destination+":ro"] : [])}
        copyFrom={copyFrom} dialog={dialog} modal={modal} busy={busy} close={close}
        submit={submit} rows={rows} sources={sources} row={row} server={server} error={error} />
      </div>
  );
}
