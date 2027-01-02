import { openBackup } from "../state/restore";
import {ContainerArchive} from "../components/ContainerArchive";
import { CopyContainer } from "../components/CopyContainer";
import { WorkflowDialog } from "../components/WorkflowDialog";
import { ComposeProject } from "../components/ComposeProject";
import { ResourceLinks } from "../components/ResourceLinks";
import { Icon } from "../components/Icon";
import "./Containers.css";
import { EmptyInventory } from "../components/EmptyInventory";
import { isRemote, rowKey } from "../domain/runtimes";
import { copyable } from "../domain/copyProgress";
import type { Page } from "../domain/resources";
import type { useInventory } from "../state/useInventory";
import { commandError } from "../ipc/errors";
import { Monitor } from "../components/Monitor";
import { batchTargets, engineBatches, plural, type BatchAction } from "../domain/containers";
import { useState, useEffect, useRef, type FormEvent } from "react";
import { homeRuntime,
  type Action, type Edit, type Settings, type HistoryEntry, readEdit, readExtras, readLimits, readPorts, configure, edit, advancedOptions, healthPort, type Container, desktop, runtimeClient, confirmed,
  create,
  change,
  label,
  matches,
} from "../inventory";
import { Dock } from "../components/Dock";
import { ContainerDetails } from "../components/ContainerDetails";

import { Facts } from "../components/ConfirmDialog";
import { Popup } from "../components/Popup";
import { Select } from "../components/Select";
import { PasteRun } from "../components/PasteRun";
import { downloadName, localImage, type RunPlan } from "../domain/dockerRun";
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
  /** Opens TestLab on one published port. */
  openPort?: (row: Container, port: string) => void;
  page: Page;
  navigate: (page: Page) => void;
  state: ReturnType<typeof useInventory>;
};

/** Opens the row menu on the side with more room, and never past the edge of the window. */
function menuPlace(top: number, height: number) {
  const above = top - 40, below = height - top;
  return below >= Math.min(430, above) ? { top, maxHeight: below - 12 } : { bottom: height - above, maxHeight: above - 12 };
}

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
  const [moving,copyOver]=useState<Container[]>();
  const [copyFrom,duplicate] = useState<Container>();
  const dialog = useRef<HTMLDialogElement>(null);
  const openCompose = useRef<(() => void) | null>(null);
  const [height, resize] = useState(412),
    [width, adjust] = useState(400);
  const row = rows.find(r => rowKey(r) === id);
  const compose = status === "compose";
  const [vacated, vacate] = useState(false);
  const scope = rows;
  const matching = q ? scope.filter(r => matches(r, q, "", server)) : scope;
  const projects = matching.filter(r => r.compose_project);
  const visible = compose ? projects : status ? matching.filter(r => matches(r, "", status, server)) : matching;
  const quickFilters = [["", "All"], ["running", "Running"], ["exited", "Stopped"]];
  if (matching.some(r => r.state === "paused")) quickFilters.push(["paused", "Paused"]);
  if (matching.some(r => r.health === "unhealthy") || status === "unhealthy") quickFilters.push(["unhealthy", "Unhealthy"]);
  if (!quickFilters.some(([value]) => value === status)) quickFilters.push([status, compose ? "Compose projects" : label(status)]);
  const compact = useCompactRows();
  const [pasting, paste] = useState(false);
  const [step, progress] = useState("");
  const [working, work] = useState("");
  const [changing, mark] = useState<{ keys: string[]; word: string }>();
  const words = { start: "Starting…", stop: "Stopping…", restart: "Restarting…", remove: "Deleting…" };
  // The menu can belong to a row that is not selected yet.
  const [anchor, place] = useState<{ key: string; top: number; right: number }>();
  const target = rows.find(r => rowKey(r) === anchor?.key) ?? row;
  const [checked, setChecked] = useState(new Set<string>());
  const deletion = useRef<HTMLDialogElement>(null);
  const marked = visible.filter(r => checked.has(rowKey(r)));
  const stopping = batchTargets(marked, "stop");
  const starting = batchTargets(marked, "start");
  const deleting = batchTargets(marked, "remove");
  const [selected, choosing] = useState<Container[]>([]);
  const quick = modal === "start" || modal === "stop" || modal === "restart" ? modal : undefined;
  /** Only deleting asks first. The desktop app does that in its own window, the demo here. */
  function review(action:BatchAction, targets:Container[]) {
    if (!targets.length || busy || !server || stale) return;
    if (desktop || action !== "remove") { void changeAll(action, targets); return; }
    choosing(targets);
    deletion.current?.showModal();
  }
  useEffect(() => {
    setChecked(new Set());
    deletion.current?.close();
  }, [q, status, time, page, server, compose]);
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
  /** Changes several containers, then checks each one. The desktop app asks once for each engine. */
  async function changeAll(action: BatchAction, targets: Container[]) {
    if (busy || !server || stale || !targets.length) return;
    deletion.current?.close();
    lock(true);
    fail("");
    tell("");
    work({ start: "Starting ", stop: "Stopping ", remove: "Deleting " }[action] + plural(targets.length) + "…");
    mark({ keys: targets.map(rowKey), word: words[action] });
    const problems: string[] = [];
    const completed: Container[] = [];
    let cancelled = false;
    try {
      for (const group of engineBatches(targets)) {
        try {
          if (desktop && !group[0].runtime) throw Error("Engine unavailable");
          const results = desktop ? await runtimeClient(group[0].runtime!.engine).changeMany(group, action) :
            await Promise.all(group.map(item => change(item, action).then(() => null, reason => commandError(reason).message)));
          results.forEach((reason, i) => reason === null ? completed.push(group[i]) : problems.push(group[i].name + ": " + reason));
        } catch (reason) {
          const failure = commandError(reason);
          if (failure.code === "cancelled") { cancelled = true; break; }
          problems.push(failure.message);
        }
      }
      if (cancelled && !completed.length && !problems.length) return;
      const latest = await refresh();
      if (!latest) {
        fail("Could not check the result. Refresh before retrying.");
        return;
      }
      const done = completed.filter(item => confirmed(latest.rows.filter(r => rowKey(r) === rowKey(item)), item.id, action));
      for (const item of completed) if (!done.includes(item) && action === "start") problems.push(item.name + " stopped again. Open its logs to see why");
      const summary = done.length + " of " + plural(targets.length) + " " + { start: "started", stop: "stopped", remove: "deleted" }[action] + ".";
      if (problems.length || done.length !== completed.length) fail(summary + " " + (problems.slice(0, 3).join(". ") || "Check the others before retrying."));
      else tell(summary);
    } finally {
      setChecked(new Set());
      work("");
      mark(undefined);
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
  function choose(action: (row: Container) => void, details = true) {
    if (!target) return;
    toggle(false);
    if (details) select(rowKey(target));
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
    if (modal && !quick) {
      panel.showModal();
      panel.scrollTop = 0;
      if (modal === "rename") panel.querySelector<HTMLInputElement>('[name="newName"]')?.select();
    } else if (panel.open) {
      panel.close();
      if (document.activeElement === document.body) actionTrigger.current?.focus();
    }
  }, [modal]);
  // The search window asks for an action before this list is ready, so it waits for the refresh.
  useEffect(() => {
    if (!quick || busy) return;
    show(null);
    if (row) void execute(row, quick);
  }, [quick, busy]);
  useEffect(() => {
    if (modal && error) dialog.current?.querySelector('[role="alert"]')?.scrollIntoView({block:"center"});
  }, [modal,error]);
  async function control(target:Container,operation:Edit["operation"],changes:Edit["changes"]={},new_name?:string){
    const source=target.runtime;
    if (desktop && !source?.connection?.generation) throw Error("Refresh the engine before editing.");
    return (desktop ? runtimeClient(source!.engine).configure : configure)({ ...identify(target),changes,operation,new_name });
  }
  /** What the engine compares, so an edit never lands on a container that changed meanwhile. */
  function identify(target:Container):Edit{
    const source=target.runtime;
    return {source:{id:target.id,server:source?.server??"",generation:source?.connection?.generation??""},
      name:target.name,started:target.started??"",state:target.state,previous:target.limits??{},changes:{}};
  }
  /** Saves the edit form. The new container takes the place of the old one. */
  async function saveEdit(target:Container,before:Settings,fields:FormData,name:string){
    const source=target.runtime;
    progress("Saving…");
    mark({ keys: [rowKey(target)], word: "Saving…" });
    const { id: next, kept } = await (desktop ? runtimeClient(source!.engine).edit : edit)(identify(target),
      { ...readEdit(fields,before),name,image:target.image,copy_from:identify(target).source,host:null,target:null });
    close();
    if (!await refresh(rowKey({ id: next, runtime: source }))) return;
    tell("Changes saved. " + (kept ? name + " uses the new settings. The old container is kept as " + kept + ", because files were saved inside it"
      : name + " uses the new settings"));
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
  /** Shows why an action failed. An ordinary failure keeps its dialog open. */
  async function problem(reason: unknown, verb: string) {
    const { message, code } = commandError(reason);
    if (code === "container_gone") {
      close();
      select("");
      if (await refresh("")) tell(message);
    } else if (code === "outcome_unknown") {
      close();
      await refresh();
      fail(label(verb) + " outcome unknown. " + message);
    } else if (code === "cancelled") close();
    else fail(message);
  }
  /** Starts, stops, restarts or removes one container, then checks that it happened. */
  async function execute(item: Container, action: Action) {
    if (busy || !server || stale) return;
    lock(true);
    fail("");
    tell("");
    work({ start: "Starting ", stop: "Stopping ", restart: "Restarting ", remove: "Deleting " }[action] + item.name + "…");
    mark({ keys: [rowKey(item)], word: words[action] });
    try {
      const source = item.runtime;
      if (desktop && !source) throw Error("Select an available engine first.");
      await (desktop ? runtimeClient(source!.engine).change : change)(item, action);
      close();
      const latest = await refresh();
      if (!latest) return;
      const owner = (r: typeof source) => r?.engine === source?.engine && r?.server === source?.server;
      if (desktop && !latest.sources.some(owner)) {
        fail("Could not verify the action on the original engine. Check Engine Center before retrying.");
        return;
      }
      const updated = desktop ? latest.rows.filter(r => owner(r.runtime)) : latest.rows;
      if (!confirmed(updated, item.id, action, item.started)) {
        const found = updated.find(r => r.id === item.id);
        fail(action === "restart" ? "Restart could not be verified. Check the container before retrying."
          : action === "start" && found?.state === "exited" && found.started !== item.started
            ? item.name + " started, then stopped again. " + (found.startup_issue ?? found.diagnosis?.title ?? "Its command may have finished. Open its logs to see what happened")
            : "Docker returned, but the expected state was not observed. Check the inventory before retrying.");
        return;
      }
      if (action === "remove" && rowKey(item) === id) vacate(true);
      const place = item.name + " on " + (source?.label ?? "Local Docker");
      tell({ start: "Container started. " + place, stop: "Container stopped. " + place, restart: "Container restarted. " + place,
        remove: "Container deleted. " + item.name + ", " + item.id.slice(0, 12) }[action]);
    } catch (reason) {
      await problem(reason, action);
    } finally {
      work("");
      mark(undefined);
      lock(false);
    }
  }
  /** Start, stop and restart happen at once. Only deleting asks first, and the desktop app does that in its own window.
   *  The details stay as they are: only a click on a container opens them. */
  function ask(item: Container, action: Action) {
    if (desktop || action !== "remove") void execute(item, action);
    else { select(rowKey(item)); show(action); }
  }
  /** Checks a new container and starts it when that was asked for. */
  async function created(next: string, source: typeof sources[number] | undefined, name: string, start: boolean) {
    const key = rowKey({ id: next, runtime: source });
    const made = (await refresh(key))?.rows.find(r => rowKey(r) === key);
    if (!made || !confirmed([made], next, "create")) {
      fail("The container was created, but its state could not be verified. Refresh before retrying.");
      return;
    }
    if (!start) { tell("Container created. " + name + " is ready to start"); return; }
    lock(true);
    work("Starting " + name + "…");
    try { await (desktop ? runtimeClient(source!.engine).change : change)(made, "start"); }
    catch (reason) {
      await refresh(key);
      fail("Container created, but it did not start. " + commandError(reason).message);
      return;
    }
    const now = (await refresh(key))?.rows.find(r => rowKey(r) === key);
    if (now?.state === "running") tell("Container started. " + name + " on " + (source?.label ?? "Local Docker"));
    else if (now) fail("Container started, then stopped again. " + (now.startup_issue ?? now.diagnosis?.title ?? "Its command may have finished. Open its logs to see what happened"));
    else fail("The container was started, but its state could not be verified. Refresh before retrying.");
  }
  /** The local tag of an image. Downloads it first when this runtime does not have it. */
  async function obtain(reference: string, source: typeof sources[number]) {
    const present = localImage(source.images, reference);
    if (present) return present;
    progress("Downloading…");
    work("Downloading " + reference + "…");
    const full = downloadName(reference);
    await runtimeClient(source.engine).resourceAction(source.server, { kind: "pull_image", reference: full });
    const images = (await refresh())?.sources.find(s => s.engine === source.engine && s.server === source.server)?.images ?? [];
    lock(true);
    const image = localImage(images, full);
    if (!image) throw Error("The image was downloaded, but it is not in the local list yet. Refresh, then try again.");
    return image;
  }
  /** Creates the reviewed container. Downloads its image first when this runtime does not have it. */
  async function createPasted({ draft }: RunPlan, chosen: typeof sources[number], start: boolean) {
    if (busy || !server) return "Wait for the current action to finish.";
    lock(true);
    fail("");
    tell("");
    try {
      const client = runtimeClient(chosen.engine);
      const image = await obtain(draft.image, chosen);
      progress("Creating…");
      const next = await client.create({ ...draft, image });
      paste(false);
      search(""); filter("");
      await created(next, desktop ? chosen : undefined, draft.name, start);
      return "";
    } catch (reason) {
      const { code, message } = commandError(reason);
      if (code === "outcome_unknown") { paste(false); await refresh(); fail("Create outcome unknown. " + message); return ""; }
      return code === "cancelled" ? "" : message;
    } finally {
      progress("");
      work("");
      mark(undefined);
      lock(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const modal = state.modal;
    if (!modal || busy || !server) return;
    if (modal === "start" || modal === "stop" || modal === "restart" || modal === "remove") {
      if (row) await execute(row, modal);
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
      if (desktop && !source) throw Error("Select an available engine first.");
      const client = source ? runtimeClient(source.engine) : undefined;
      let next = "";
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
          throw Error("Engine changed. Close this window and open it again from the container.");
        if (settings && copyFrom) { await saveEdit(copyFrom,settings,fields,get("name")); return; }
        const image = copyFrom || !source ? get("image") : await obtain(get("image"), source);
        progress("Creating…");
        next = await (desktop ? client!.create : create)({
          name: get("name"),
          image,
          copy_from:copyFrom && desktop ? {id:copyFrom.id,server:source?.server??"",generation:source?.connection?.generation??""} : undefined,
          ...readExtras(fields),
          host:null, target:null, ports:readPorts(fields), limits:readLimits(fields),
          command:String(fields.get("command")||"").replace(/\r?\n+$/,"").split(/\r?\n/).filter((s,_i,a)=>s || a.length>1),
          entrypoint:get("entrypoint")||undefined,workdir:get("workdir")||undefined,
          ...advancedOptions(String(fields.get("environment") ?? ""), get("volumes")),
        });
      }
      close();
      search(""); filter("");
      await created(next, desktop ? source : undefined, get("name"), fields.has("start"));
    } catch (e) {
      await problem(e, modal);
    } finally {
      progress("");
      work("");
      mark(undefined);
      lock(false);
    }
  }
  const still = ["created", "exited"].includes(target?.state || "");
  const removable = ["created", "exited", "dead"].includes(target?.state || "");
  // Containers of one Compose project can share volumes, so they can be copied together.
  const family = desktop && target?.compose_project && target.runtime && target.runtime.engine !== "native" && !isRemote(target.runtime) ?
    rows.filter(r => r.compose_project === target.compose_project && r.runtime?.engine === target.runtime?.engine && r.runtime?.server === target.runtime?.server) : [];
  const reload = () => { tell(""); void refresh(); };
  const none = !rows.length;
  const actionable = !stale && !!server;
  function message(text: string, tone: Notice["tone"]): Notice {
    const [title, ...rest] = text.split(". ");
    return { title: title.replace(/\.$/, ""), detail: rest.join(". "), tone };
  }
  const toast = modal || stale || page !== "Containers" ? null : error ? message(error, /outcome unknown|then stopped again/.test(error) ? "amber" : "danger") :
    notice ? message(notice, "mint") : null;
  const summary = series && server && !stale && running ? "Usage updates every " + everyMs / 1000 + " seconds" : none ? "0 containers" : visible.length === scope.length
    ? visible.length + " of " + scope.length + " containers, " + running + " running" : visible.length + " of " + scope.length + " containers shown";
  const clear = () => { search(""); filter(""); };
  return (
      <div className={page === "Containers" ? "contents" : "hidden"}>
      <main className="screen container-screen" aria-busy={busy}>
        <ProgressLine active={!!busy}/>
        {/* The row shows what happens to its container. Only a download, which has no row yet, needs a notice. */}
        {busy && !modal && <span className={working.startsWith("Downloading") ? "refresh-pill" : "sr-only"} role="status">{working.startsWith("Downloading") && <Icon name="refresh" size={14}/>}{working || "Refreshing containers…"}</span>}
        <div className="page-head inventory-heading">
          <h1>Containers</h1>
          {time && <small>{scope.length}</small>}
          <div className="spacer"/>
          <button className="icon-btn" aria-label="Refresh containers" title="Refresh containers" disabled={busy}
            onClick={reload}><Icon name="refresh" size={18}/></button>
          <Popup label="New" className="btn primary" disabled={busy} trigger={<><Icon name="plus" size={16}/>New</>}>
            <button disabled={!server} onClick={() => show("create")}><Icon name="cube" size={18}/><span><b>Create container</b><small>Choose an image, ports and volumes</small></span></button>
            <button disabled={!server} onClick={() => paste(true)}><Icon name="copy" size={18}/><span><b>Paste docker run</b><small>Turn a command into a container</small></span></button>
            {desktop && <><button aria-label="Compose project" disabled={!sources.some(s => s.connection?.generation && !isRemote(s))} onClick={() => openCompose.current?.()}><Icon name="stacks" size={18}/><span><b>Compose project</b><small>Open a YAML file and start its services</small></span></button>
              <hr/>
              <button disabled={!sources.length} onClick={() => void openBackup()}><Icon name="history" size={18}/><span><b>Restore a backup</b><small>Bring back a container or a volume from a file</small></span></button></>}
          </Popup>
          {desktop && <><ContainerArchive volumes={()=>navigate("Volumes")} state={state} backup={archive} close={()=>backup(undefined)}/><ComposeProject state={state} opener={openCompose}/></>}
        </div>
        <div className="container-split" style={{ "--inspector": width + "px", flexBasis: "min(" + height + "px, 62vh)",
          gridTemplateColumns: row || vacated && !none ? "minmax(0,1fr) min(" + width + "px, 48%)" : "minmax(0,1fr)" } as React.CSSProperties}>
          <section data-compact={compact} className="inventory-pane">
            {!none && <>
            <div className="inventory-controls">
              <label className="search-field">
                <Icon name="search" size={16}/>
                <input type="search" placeholder="Search name, image or port"
                  id="container-query" aria-label="Search containers" value={q} onChange={e => search(e.target.value)}/>
              </label>
              <Select aria-label="Container status" value={status} onChange={e => filter(e.target.value)}>
                {quickFilters.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </Select>
              {!!marked.length && <div className="list-actions" role="group" aria-label="Actions for selected containers">
                {([["start", "Start", starting], ["stop", "Stop", stopping], ["remove", "Delete", deleting]] as const).map(([action, name, targets]) => !!targets.length &&
                  <button key={action} className="btn small" aria-label={name + " selected (" + targets.length + ")"} disabled={busy || !actionable}
                    onClick={() => review(action, targets)}>{name} ({targets.length})</button>)}
              </div>}
            </div>
            </>}
            {!visible.length ? <EmptyInventory busy={busy} connected={!!server} compose={compose} total={scope.length}
              filtered={!!(q || status) && !none} retry={() => void refresh()} clear={clear}
              navigate={navigate} working={working} error={error}/> :
              <div className="inventory-scroll">
              <ContainerTable changing={busy ? changing : undefined} checked={checked} check={actionable ? check : undefined}
                visible={visible} row={row} busy={busy} select={select} engines={sources.length > 1} main={homeRuntime(sources)?.engine} usage={series && (r => currentUsage(series, r, Date.now()))}
                more={stale ? undefined : showMenu} menu={menu ? anchor?.key : undefined}
                action={actionable ? (key, verb) => {
                  const item = rows.find(r => rowKey(r) === key);
                  fail("");
                  if (verb === "resume") { select(key); show(verb); }
                  else if (item) ask(item, verb);
                } : undefined} />
            </div>}
            {row && !visible.includes(row) && visible.length > 0 && <div className="banner banner-amber hidden-selection" role="status"><Icon name="info" size={18}/>
              <div><strong>Selected container is hidden by the filter</strong>{visible.length} of {scope.length} containers match. {row.name} stays selected</div>
              <button className="btn" onClick={clear}>Clear filter</button></div>}
          </section>
          {row ? <aside className="container-inspector">
            <Splitter side size={width} onResize={adjust} />
            <ContainerDetails key={id} row={row} busy={busy || !actionable} series={series} logs={focus} terminal={() => openShell(n => n + 1)} tell={tell} fail={fail}
              metrics={() => setMonitor(true)} test={port => openPort?.(row, port)} close={() => select("")} start={() => ask(row, "start")} starting={working === "Starting " + row.name + "…"}>
              {links && !stale && <ResourceLinks row={row} {...links}/>}
            </ContainerDetails>
          </aside> : vacated && !none && <aside className="container-inspector">
            <div className="inspector-head"><h2>Container details</h2>
              <button className="icon-btn" aria-label="Close container details" onClick={() => vacate(false)}><Icon name="close" size={16}/></button></div>
            <div className="inspector-blank"><Icon name="cube" size={32}/>Select a container to inspect ports and actions</div>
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
            visible={page === "Containers" && !monitor && !stale} metrics={() => setMonitor(true)} start={() => ask(row, "start")}/>
        </div>}
      </main>
      {menu && target && page === "Containers" && <div ref={actionPanel} className="action-menu" role="menu" aria-label={"Actions for " + target.name}
        style={anchor && { right: anchor.right, ...menuPlace(anchor.top, window.innerHeight) }}>
        {!busy && !stale && <>
          <div role="group">
            {target.state === "running" && <button role="menuitem" onClick={()=>choose(r=>ask(r,"restart"),false)}>Restart</button>}
            {["running","paused"].includes(target.state) && <button role="menuitem" onClick={()=>choose(r=>show(r.state==="running"?"pause":"resume"))}>{target.state==="running"?"Pause":"Resume"}</button>}
            {desktop && !isRemote(target.runtime) && target.ports.some(healthPort) && <button role="menuitem" onClick={()=>choose(openWorkflow)}>Run workflow</button>}
            <button role="menuitem" onClick={()=>choose(r=>void reviewContainer(r,"events"))}>Event history</button>
          </div>
          <div role="group">
            <button role="menuitem" onClick={()=>choose(r=>void reviewContainer(r,"settings"))}>Edit</button>
            <button role="menuitem" onClick={()=>choose(()=>show("rename"))}>Rename</button>
            <button role="menuitem" onClick={()=>choose(()=>show("configure"))}>Resource limits and restart</button>
            <button role="menuitem" onClick={()=>choose(r=>{duplicate(r);show("create");})}>Duplicate container</button>
          </div>
          {still && desktop && !isRemote(target.runtime) && <div role="group">
            <button role="menuitem" onClick={()=>choose(backup)}>Back up container</button>
            {target.runtime && target.runtime.engine !== "native" && <button role="menuitem" disabled={!sources.some(s => s.engine === "native")}
              title={sources.some(s => s.engine === "native") ? undefined : "Start StackLab Engine first"}
              onClick={()=>choose(r=>copyOver([r]))}>Copy to StackLab Engine</button>}
            {family.length > 1 && <button role="menuitem" disabled={!copyable(family) || !sources.some(s => s.engine === "native")}
              title={!sources.some(s => s.engine === "native") ? "Start StackLab Engine first" : copyable(family) ? target.compose_project + ", " + family.length + " containers" : "Stop every container of this project first"}
              onClick={()=>choose(()=>copyOver(family))}>Copy whole project ({family.length})</button>}
          </div>}
        </>}
        <div role="group">
          <button role="menuitem" aria-label={"Delete " + target.name} disabled={!removable || busy || stale} className="text-danger" onClick={()=>choose(r=>ask(r,"remove"),false)}>Delete</button>
          {!removable && <p>{desktop && !isRemote(target.runtime) ? "Stop the container to back up or delete it" : "Stop the container to delete it"}</p>}
        </div>
      </div>}
      {pasting && <PasteRun sources={sources} rows={rows} busy={step} close={() => paste(false)} create={createPasted}
        volumes={source => links?.groups?.find(g => (!desktop || g.runtime === source.label) && g.data.server === source.server)?.data.volumes.map(v => v.name)}/>}
      <Toast notice={toast} dismiss={() => { tell(""); fail(""); }}/>
      <dialog ref={deletion} aria-label="Delete selected containers" className="sheet">
        <div className="sheet-body">
          <h2>Delete {selected.length} {selected.length === 1 ? "container" : "containers"}</h2>
          <p>Files saved inside them are deleted. Volumes are kept.</p>
          <Facts items={selected.map(item => [item.name, (item.runtime?.label ?? "Local Docker") + ", " + item.id.slice(0,12)])}/>
        </div>
        <div className="sheet-actions">
          <button className="btn" autoFocus onClick={() => deletion.current?.close()}>Cancel</button>
          <button disabled={busy || !actionable || !selected.length} className="btn danger" onClick={() => void changeAll("remove", selected)}>Delete selected</button>
        </div>
      </dialog>
      {moving && <CopyContainer key={moving.map(rowKey).join()} rows={moving} state={state} close={()=>copyOver(undefined)}/>}
      {workflow && <WorkflowDialog row={workflow} close={()=>openWorkflow(undefined)} refresh={refresh}/>}
      <ContainerDialog settings={settings} events={events} namedVolumes={copyFrom?.runtime && links?.groups?.find(g=>
        g.runtime===copyFrom.runtime?.label && g.data.server===copyFrom.runtime.server)?.data.references
        ?.find(r=>r.id===copyFrom.id)?.mounts.flatMap(m=>m.kind==="volume" && m.name &&
          !/[\r\n:]/.test(m.name+m.destination) ? [m.name+":"+m.destination+":ro"] : [])}
        copyFrom={copyFrom} dialog={dialog} modal={modal} step={step} busy={busy} close={close}
        submit={submit} rows={rows} sources={sources} row={row} server={server} error={error} />
      </div>
  );
}
