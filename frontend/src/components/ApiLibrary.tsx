import { CollectionRunner } from "./CollectionRunner";
import { Popup } from "./Popup";
import { WorkspacePicker } from "./WorkspacePicker";
import { countRequests } from "../state/useApiLibrary";
import { useWorkspaces } from "../state/Workspaces";
import type { publishedServices } from "../domain/serviceLink";
import type { Container } from "../inventory";
import { readBruno, writeBruno } from "../domain/bruno";
import { useMemo, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Select } from "./Select";
import { readPostman, writePostman, readEnvironment, writeEnvironment } from "../domain/postman";
import { desktop, exportCollection } from "../inventory";
import { commandError } from "../ipc/errors";
import { duplicateGroup, duplicateRequest, moveRequest, copyVariables, flaggedTemplates, repairTemplates, newCollectionRequest, exportData, importData, limit, type Group, type Library, type Saved, type Template, type Variable } from "../domain/apiLibrary";
import { statusText, statusTone, type HistoryEntry } from "../domain/requests";
import type { Notice } from "./Toast";
import type { ApiStore, LibraryAction } from "../state/useApiLibrary";

type Service = ReturnType<typeof publishedServices>[number];
type Props = {services?:Service[]; found?:Map<string,number|null>; explore?:(service:Service)=>void; rows:Container[]; store:ApiStore; open:(request?:Saved)=>void; selected?:string; methods:Map<string,Template["method"]>;
  history:HistoryEntry[]; showHistory:()=>void; repeat?:(entry:HistoryEntry)=>void; added?:string};
export function ApiLibrary({rows,store,open,selected,methods,history,showHistory,repeat,added,services=[],found,explore}:Props) {
  const {lib,edit,ready} = store;
  const [run,setRun] = useState("");
  const [filter,search] = useState("");
  const storageKey = "stacklab.api.collapsed." + store.workspace;
  const [collapsed,collapse] = useState<string[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(ids)) return ids.filter(id => typeof id === "string");
    } catch { /* Preferences are optional. */ }
    return [];
  });
  useEffect(() => {
    if (!ready) return;
    try {
      const ids = new Set(lib.groups.map(g => g.id));
      localStorage.setItem(storageKey,JSON.stringify(collapsed.filter(id => ids.has(id))));
    } catch { /* Keep the session usable without storage. */ }
  },[collapsed,lib.groups,ready,storageKey]);
  const menu = useRef<HTMLDialogElement>(null);
  const [context,showMenu] = useState<{g:Group;r?:Saved;x:number;y:number}>();
  function actions(event:React.MouseEvent,g:Group,r?:Saved) {
    event.preventDefault();
    if (store.busy) return;
    showMenu({g,r,x:event.clientX,y:event.clientY});
  }
  useEffect(() => { if (context) menu.current?.showModal(); },[context]);
  async function copyGroup(g:Group) {
    const {copy,library} = duplicateGroup(lib,g);
    if (await store.save(library)) {
      reveal(copy);
      requestAnimationFrame(() => document.getElementById("group-"+copy.id)?.focus());
    }
  }
  const [renaming,rename] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) {
      input.current?.scrollIntoView({block:"nearest"});
      input.current?.select();
    }
  },[renaming]);
  const [dragging,drag] = useState<Saved>();
  const [destination,highlight] = useState("");
  function resetDrag() {
    drag(undefined);
    highlight("");
  }
  function reveal(g:Group) {
    search("");
    collapse(old => old.filter(id => id !== g.id && id !== g.parent));
  }
  async function drop(g:Group) {
    resetDrag();
    if (!dragging || store.busy) return;
    const next = moveRequest(lib,dragging.id,g.id);
    if (next !== lib && await store.save(next)) reveal(g);
  }
  async function createRequest(g:Group, source?:Saved) {
    const request = source ? duplicateRequest(lib,source) : newCollectionRequest(lib,g.id);
    if (!await store.save({...lib,requests:[...lib.requests,request]})) return;
    reveal(g);
    open(request);
    rename(request.id);
  }
  async function finishRename(request:Saved, value:string) {
    rename("");
    const name = value.trim();
    if (!name || name === request.name) return;
    await store.save({...lib,requests:lib.requests.map(r => r.id === request.id ? {...r,name} : r)});
  }
  const query = filter.trim().toLowerCase();
  const matches = (s:string) => s.toLowerCase().includes(query);
  function group(g:Group, all = false) {
    const show = all || matches(g.name);
    const requests = lib.requests.filter(r => r.group === g.id && (show || matches(r.name)));
    const folders = g.parent ? [] : lib.groups.filter(f => f.parent === g.id &&
      (show || matches(f.name) || lib.requests.some(r => r.group === f.id && matches(r.name))));
    if (!show && !requests.length && !folders.length) return null;
    const expanded = !!query || !collapsed.includes(g.id);
    return <div className="library-group" key={g.id}>
      <div className="library-row" onContextMenu={e => actions(e,g)} data-added={added === g.id} data-drop={destination === g.id}
        onDragOver={event => {
          if (!dragging || dragging.group === g.id || store.busy) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          highlight(g.id);
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) highlight("");
        }}
        onDrop={event => {
          if (!dragging) return;
          event.preventDefault();
          void drop(g);
        }}>
        <button className="plain" id={"group-"+g.id} aria-expanded={expanded} title={g.description || g.name}
          onClick={() => collapse(expanded ? [...collapsed,g.id] : collapsed.filter(id => id !== g.id))}>
          <Icon name="chevron" size={12} className={expanded ? "rotate-90" : ""}/>
          {g.parent && <Icon name="folder" size={14} className="library-folder"/>}
          <span>{g.name}</span>
        </button>
        {!g.parent && <button className="plain" title="New folder" aria-label={"New folder in "+g.name}
          onClick={() => edit({kind:"folder",parent:g.id})}><Icon name="folderPlus" size={14}/></button>}
        <button className="plain" title="New request" aria-label={"New request in "+g.name} disabled={store.busy} onClick={() => void createRequest(g)}><Icon name="plus" size={14}/></button>
        <button className="plain" title={g.parent ? "Edit folder" : "Edit or export collection"} aria-label={"Manage "+g.name}
          onClick={() => edit({kind:g.parent ? "folder" : "collection",item:g,parent:g.parent})}><Icon name="more" size={14}/></button>
        {!g.parent && <button className="plain run-collection" title="Run collection" aria-label={"Run "+g.name} disabled={store.busy}
          onClick={()=>setRun(g.id)}>Run</button>}
      </div>
      {expanded && <div className="library-children">
        {folders.map(f => group(f,show))}
        {requests.map(r => {
          const method = methods.get(r.id) ?? r.method;
          const verb = <b data-method={method}>{({DELETE:"DEL",OPTIONS:"OPT"} as Record<string,string>)[method] ?? method}</b>;
          return <div key={r.id} className="library-row library-request" onContextMenu={e => { if (renaming !== r.id) actions(e,g,r); }} data-selected={selected === r.id}>
            {renaming === r.id ? <div className="library-rename">
              {verb}
              <input ref={input} aria-label="Request name" defaultValue={r.name} maxLength={80} autoComplete="off"
                onBlur={e => void finishRename(r,e.currentTarget.value)}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") e.currentTarget.value = r.name;
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}/>
            </div> : <>
              <button className="plain" title={r.name + " · Drag to a collection or folder"} draggable={!store.busy}
                onDragStart={event => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("application/x-stacklab-request",r.id);
                  drag(r);
                }}
                onDragEnd={resetDrag}
                aria-current={selected === r.id ? "true" : undefined}
                onClick={() => open(r)} onDoubleClick={() => rename(r.id)}
                onKeyDown={e => { if (e.key === "F2") { e.preventDefault(); rename(r.id); } }}>
                {verb}<span>{r.name}</span>
              </button>
              <button className="plain" aria-label={"Duplicate "+r.name} title="Duplicate saved request"
                disabled={store.busy} onClick={() => void createRequest(g,r)}><Icon name="copy" size={14}/></button>
              <button className="plain" aria-label={"Manage "+r.name} title="Rename, move or delete"
                onClick={() => edit({kind:"request",item:r,template:r,group:r.group})}><Icon name="more" size={14}/></button>
            </>}
          </div>;
        })}
        {!folders.length && !requests.length && <button className="link library-add" disabled={store.busy} onClick={() => void createRequest(g)}><Icon name="plus" size={14}/>Add request</button>}
      </div>}
    </div>;
  }
  const roots = lib.groups.filter(g => !g.parent).map(g => group(g));
  return <aside className="api-library" aria-label="API library">
    <dialog className="library-popup library-actions" ref={menu} aria-label="Library actions"
      style={context && {left:Math.max(4,Math.min(context.x,window.innerWidth-236)),top:Math.max(4,Math.min(context.y,window.innerHeight-208))}}
      onClose={() => showMenu(undefined)}
      onClick={e => { if (e.target === menu.current) menu.current.close(); }}
      onKeyDown={e => {
        if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
        e.preventDefault();
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const i = buttons.indexOf(e.target as HTMLButtonElement);
        buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }}>
      {context && (() => {
        const {g,r} = context;
        const action = (label:string,run:()=>void) => <button type="button" onClick={() => {
          menu.current?.close();
          run();
        }}>{label}</button>;
        return r ? <>
          {action("Open request",() => open(r))}
          {action("Rename",() => rename(r.id))}
          {action("Duplicate request",() => void createRequest(g,r))}
          {action("Move or delete…",() => edit({kind:"request",item:r,template:r,group:g.id}))}
        </> : <>
          {action("New request",() => void createRequest(g))}
          {!g.parent && action("New folder",() => edit({kind:"folder",parent:g.id}))}
          {!g.parent && action("Run collection",() => setRun(g.id))}
          {action(g.parent ? "Duplicate folder" : "Duplicate collection",() => void copyGroup(g))}
          {action(g.parent ? "Manage folder…" : "Manage collection…",() =>
            edit({kind:g.parent ? "folder" : "collection",item:g,parent:g.parent}))}
        </>;
      })()}
    </dialog>
    <WorkspacePicker trigger={show => <>
    <Projects count={lib.requests.length} manage={show}/>
    <div className="library-heading"><h2>Collections</h2>
      <Popup label="Add to collections" className="icon-btn" disabled={!ready} trigger={<Icon name="plus" size={16}/>}>
        <button onClick={() => open()}><Icon name="api" size={16}/><span><b>New request</b></span></button>
        <button onClick={() => edit({kind:"collection"})}><Icon name="stacks" size={16}/><span><b>New collection</b><small>A folder for related requests</small></span></button>
        <hr/>
        <button onClick={() => show("create")}><Icon name="folder" size={16}/><span><b>New API project</b><small>Keeps another project's requests, environments and history separate</small></span></button>
      </Popup>
    </div></>}/>
    {run && <CollectionRunner store={store} rows={rows} root={run} close={()=>setRun("")}/>}
    <div className="library-tree">
      <TemplateReview store={store}/>
      {lib.requests.length > 8 && <label className="search-field"><Icon name="search" size={16}/>
        <input type="search" aria-label="Filter requests" placeholder="Filter requests" value={filter} onChange={e => search(e.target.value)}/></label>}
      {roots}
      {!roots.length && <button className="link library-create" disabled={!ready} onClick={() => edit({kind:"collection"})}><Icon name="plus" size={14}/>Create collection</button>}
      {roots.length > 0 && !roots.some(Boolean) && <small className="library-none">No matches</small>}
    </div>
    {services.length > 0 && <><div className="library-heading"><h2>Found in containers</h2></div>
      <div className="library-found">{services.map(service => {
        const routes = found?.get(service.key);
        const note = routes == null ? routes === null ? "No schema" : service.origin.replace(/^https?:\/\//,"") : routes + (routes === 1 ? " route" : " routes");
        return <div key={service.key}><Icon name="cube" size={16}/><span><b title={service.name}>{service.name}</b><small>{note}</small></span>
          <button className="icon-btn" aria-label={"Add requests from " + service.name} title={routes === null ? "New request to this container" : "Look for API routes"} disabled={!ready} onClick={() => explore?.(service)}><Icon name="plus" size={16}/></button></div>;
      })}</div></>}
    <section className="library-past" aria-label="History">
    <div className="library-heading"><h2>History</h2>
      <button className="icon-btn quiet" aria-label="Open request history" title="Request history" onClick={showHistory}><Icon name="history" size={16}/></button></div>
    <div className="library-history">
      {history.slice(0,20).map((entry,i) => <button type="button" key={entry.start + "-" + i} title={"Open as a new request to " + entry.origin} onClick={() => repeat?.(entry)}>
        <b>{entry.method}</b><code>{entry.path ?? entry.origin.replace(/^https?:\/\//,"")}</code>
        <strong data-tone={statusTone(entry.status)} title={statusText(entry.status) + ", " + new Date(entry.start).toLocaleString()}>{entry.status}</strong></button>)}
      {!history.length && <small className="library-none">No requests yet</small>}
    </div>
    </section>
  </aside>;
}

/** Switches between API projects. Hidden until there is more than one. */
function Projects({count,manage}:{count:number;manage:(mode:"manage"|"create")=>void}) {
  const {data,current,run,pending} = useWorkspaces();
  const [counts,tally] = useState(new Map<string,number|undefined>());
  if (!data || data.items.length < 2) return null;
  const amount = (n?:number) => n === undefined ? "" : n + (n === 1 ? " request" : " requests");
  return <Popup label="API projects" className="library-project" disabled={pending} trigger={<><Icon name="folder" size={16}/><span>{current?.name}</span><Icon name="chevronDown" size={14}/></>}
    opened={() => { for (const {id} of data.items) if (id !== current?.id) void countRequests(id).then(n => tally(old => new Map(old).set(id,n))); }}>
    <h3>API projects</h3>
    {data.items.map(({id,name}) => <button key={id} aria-current={id === current?.id} onClick={() => { if (id !== current?.id) void run({kind:"select",id}); }}>
      <Icon name="folder" size={16}/><span><b>{name}</b><small>{amount(id === current?.id ? count : counts.get(id))}</small></span>{id === current?.id && <Icon name="check" size={16}/>}</button>)}
    <hr/>
    <button onClick={() => manage("create")}><Icon name="plus" size={16}/><span><b>New API project</b></span></button>
    <button onClick={() => manage("manage")}><Icon name="settings" size={16}/><span><b>Rename or delete</b></span></button>
    <p>Your containers stay the same when you switch.</p>
  </Popup>;
}

export function EnvironmentPicker({store}:{store:ApiStore}) {
  const {lib,save,edit,ready,busy,env} = store;
  return <Select aria-label="Active environment" className="api-env-picker" disabled={!ready || busy}
    value={lib.active} onChange={e => {
      const id = e.target.value;
      if (id === "+") edit({kind:"environment"});
      else if (id === "edit") edit({kind:"environment",item:env});
      else void save({...lib,active:id});
    }}>
    <option value="">No environment</option>
    {lib.environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
    {env && <option value="edit">Edit {env.name}</option>}
    <option value="+">New environment</option>
  </Select>;
}

const variable = ():Variable => ({key:"",value:"",secret:false});
export function LibraryDialog({store,action:a,notify}:{store:ApiStore;action:LibraryAction;notify?:(notice:Notice,group?:string)=>void}) {
  const {lib,save,edit,busy,error,fail} = store;
  const ref = useRef<HTMLDialogElement>(null);
  const item = a.kind === "import" ? undefined : a.item;
  const [name,rename] = useState(item?.name ?? "");
  const [description,describe] = useState(a.kind === "collection" ? lib.groups.find(g => g.id === item?.id)?.description ?? "" : "");
  const [group,move] = useState(a.kind === "request" ? a.group || lib.groups[0]?.id || "" : "");
  const [collection,create] = useState("");
  const env = lib.environments.find(e => e.id === item?.id);
  const [variables,setVars] = useState(env?.variables.length ? env.variables : [variable()]);
  const [deleting,remove] = useState(false);
  const importEnv = a.kind === "environment" && a.importFile;
  const [loaded,setLoaded] = useState(false);
  const [file,pick] = useState<File>();
  const [working,wait] = useState(false);
  const disabled = busy || working;
  useEffect(() => { ref.current?.showModal(); }, []);
  function change(i:number,patch:Partial<Variable>) {
    setVars(variables.map((v,j) => i === j ? {...v,...patch} : v));
  }
  async function loadEnvironment(file?:File) {
    if (!file) return;
    wait(true);
    setLoaded(false);
    fail("");
    try {
      if (file.size > limit) throw Error("Choose a JSON file up to 4 MiB.");
      const next = readEnvironment(await file.text());
      rename(next.name);
      setVars(next.variables.length ? next.variables : [variable()]);
      setLoaded(true);
    } catch(e) {
      fail(e instanceof SyntaxError ? "Invalid JSON file." : commandError(e).message);
    } finally { wait(false); }
  }
  async function submit() {
    if (disabled) return;
    wait(true);
    fail("");
    try {
      let report = "";
      const next:Library = {...lib};
      const id = item?.id ?? crypto.randomUUID();
      const named = {id,name:name.trim()};
      if (a.kind === "import") {
        if (!file || file.size > limit) throw Error("Choose a JSON file up to 4 MiB.");
        const raw = await file.text();
        const parsed = JSON.parse(raw);
        const bruno = parsed?.version==="1" && Array.isArray(parsed.items) ? readBruno(raw) : undefined;
        const incoming = bruno ?? (parsed?.info?.schema ? readPostman(raw) : importData(raw));
        if (bruno?.skipped.length) report = ". Skipped " + bruno.skipped.join(", ");
        const root = incoming.groups.find(g => !g.parent)!;
        const original = root.name;
        let n = 2;
        while (lib.groups.some(g => !g.parent && g.name.toLowerCase() === root.name.toLowerCase()))
          root.name = original.slice(0,72) + " (" + n++ + ")";
        next.groups = [...lib.groups,...incoming.groups];
        next.requests = [...lib.requests,...incoming.requests];
      } else if (a.kind === "environment") {
        next.environments = lib.environments.filter(e => e.id !== id);
        if (!deleting) next.environments.push({...named,variables:variables.filter(v => v.key || v.value)});
        if (deleting && lib.active === id) next.active = "";
        if (!deleting && !item) next.active = id;
      } else if (a.kind === "request") {
        next.requests = lib.requests.filter(r => r.id !== id);
        if (!deleting) {
          const target = group || crypto.randomUUID();
          if (!group) next.groups = [...lib.groups,{id:target,name:collection.trim(),parent:""}];
          const request = {...a.template,...named,group:target};
          if (item) next.requests = lib.requests.map(r => r.id === id ? request : r);
          else next.requests.push(request);
        }
      } else if (deleting) {
        next.groups = lib.groups.filter(g => g.id !== id && g.parent !== id);
        next.requests = lib.requests.filter(r => next.groups.some(g => g.id === r.group));
      } else {
        const about = a.kind === "collection" ? description.trim() : "";
        const entry = {...named,parent:a.parent ?? "",...(about ? {description:about} : {})};
        next.groups = item ? lib.groups.map(g => g.id === id ? entry : g) : [...lib.groups,entry];
      }
      if (await save(next)) {
        if (!deleting && a.kind === "request") a.saved?.(id);
        const label = name.trim();
        if (deleting) notify?.({title:title.replace(/^Delete (.)(.*)\?$/,(_,first:string,rest:string) => first.toUpperCase() + rest) + " deleted",detail:item?.name});
        else if (a.kind === "request") notify?.({title:item ? "Template updated" : "Template saved",detail:label + ", sign-in values are not stored"});
        else if (a.kind === "collection") notify?.(item ? {title:"Collection updated",detail:label} : {title:"Collection created",detail:"Add a request to " + label},item ? undefined : id);
        else if (a.kind === "environment") notify?.(item ? {title:"Environment updated",detail:label} : {title:"Environment created",detail:label + " is now active"});
        else if (a.kind === "folder") notify?.({title:item ? "Folder updated" : "Folder created",detail:label});
        else notify?.({title:"Collection imported",detail:next.groups.at(-1) ? next.requests.length - lib.requests.length + " requests added" + report : undefined});
        edit();
      }
    } catch (e) { fail(e instanceof SyntaxError ? "Invalid JSON file." : commandError(e).message); }
    finally { wait(false); }
  }
  async function download(postman = false, bruno = false) {
    if (!item) return;
    wait(true);
    try {
      const data = env ? writeEnvironment({...env,name:name.trim(),variables:variables.filter(v => v.key || v.value)}) :
        bruno ? writeBruno(lib,item.id) : postman ? writePostman(lib,item.id) : exportData(lib,item.id);
      if (new TextEncoder().encode(data).length > limit) throw Error("Export exceeds 4 MiB. Split the collection first.");
      if (desktop) await exportCollection(data);
      else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([data],{type:"application/json"}));
        link.download = env ? "environment.postman_environment.json" : bruno ? "collection.bruno.json" : postman ? "collection.postman_collection.json" : "collection.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),1000);
      }
      edit();
    } catch(e) { if (commandError(e).code !== "cancelled") fail(commandError(e).message); }
    finally { wait(false); }
  }
  const title = importEnv ? "Import Postman environment" : a.kind === "import" ? "Import collection" : deleting ? "Delete " + a.kind + "?" :
    a.kind === "request" ? "Save request" : (item ? "Edit " : "New ") + a.kind;
  const creating = !item && !importEnv && !deleting;
  const hint = a.kind === "collection" && creating ? "Group related requests so you can find and run them together." :
    a.kind === "environment" && creating ? "Store values once and reuse them in any request." : "";
  const action = deleting ? "Delete" : a.kind === "import" ? "Import" : creating && a.kind !== "request" ? "Create " + a.kind : "Save";
  return <dialog ref={ref} aria-label={title} className="sheet" data-wide="true" onCancel={e => {
    e.preventDefault(); if (!disabled) edit();
  }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset disabled={disabled} className="sheet-body">
        <h2>{title}</h2>
        {hint && <p>{hint}</p>}
        {deleting ? <p>Remove “{item?.name}”{a.kind === "collection" || a.kind === "folder" ? " and all its contents" : ""} from this workspace?</p> :
          <div className="library-form">{a.kind === "import" ? <>
            <label className="field">JSON file<input type="file" required aria-label="Collection JSON" accept=".json,application/json" onChange={e => pick(e.target.files?.[0])}/></label>
            <small>Choose StackLab, Bruno v1 or Postman Collection v2.1 JSON. Imported scripts, authentication, examples and collection variables are skipped. Nested folders become paths.</small>
            <small>Requests are stored as plain text. Review URLs and headers for sensitive data before importing.</small>
          </> : <>
            {importEnv && <>
              <label className="field">JSON file<input type="file" required aria-label="Environment JSON" accept=".json,application/json"
                onChange={e => void loadEnvironment(e.target.files?.[0])}/></label>
              <small>Review enabled variables before saving. Secret and token values start blank. Saving selects this environment.</small>
            </>}
            <label className="field">Name<input autoFocus required maxLength={80} value={name} onChange={e => rename(e.target.value)} placeholder={a.kind === "environment" ? "Staging" : a.kind === "request" ? "Get order" : "Payments"}/></label>
            {a.kind === "collection" && <label className="field">Description, optional<input maxLength={400} value={description} onChange={e => describe(e.target.value)}/></label>}
            {a.kind === "request" && <>
              <div className="field">Save to<Select aria-label="Save to" value={group} onChange={e => move(e.target.value)}>
                {lib.groups.map(g => <option key={g.id} value={g.id}>{g.parent ? lib.groups.find(c => c.id === g.parent)?.name + " / " + g.name : g.name}</option>)}
                <option value="">+ New collection</option>
              </Select></div>
              {!group && <label className="field">Collection name<input required value={collection} maxLength={80} onChange={e => create(e.target.value)}/></label>}
              <details className="fold">
                <summary>Review saved fields, {a.template.method}, {a.template.params.length} parameters, {a.template.headers.length} headers<Icon name="chevron" size={14}/></summary>
                <pre className="api-previous" tabIndex={0}>{JSON.stringify(a.template,null,2)}</pre>
              </details>
              <small>URLs, parameters, headers and bodies, including response checks, are saved as plain text. Keep credentials in Auth. Saved requests exclude Auth values.</small>
            </>}
            {a.kind === "environment" && <>
              {creating && lib.environments.some(e => e.variables.length) &&
                !variables.some(v => v.key || v.value || v.secret) &&
                <div className="field">Copy variables from
                  <Select aria-label="Copy variables from" value="" onChange={event => {
                    const source = lib.environments.find(e => e.id === event.target.value);
                    if (source) {
                      setVars(copyVariables(source));
                      ref.current?.querySelector<HTMLInputElement>('[aria-label="Value 1"]')?.focus();
                    }
                  }}>
                    <option value="">Start empty</option>
                    {lib.environments.filter(e => e.variables.length).map(e =>
                      <option key={e.id} value={e.id}>{e.name}</option>)}
                  </Select>
                  <small>Secret values stay blank. Review copied values before saving.</small>
                </div>}
              <div className="variable-table">
                <div className="variable-row"><b>Variables</b><b/><b>Secret</b></div>
                {variables.map((v,i) => <div className="variable-row" key={i}>
                  <input aria-label={"Variable "+(i+1)} autoComplete="off" placeholder="Name" value={v.key} onChange={e => change(i,{key:e.target.value})}/>
                  <input aria-label={"Value "+(i+1)} autoComplete="off" placeholder={v.secret ? "Session only" : "Value"} type={v.secret ? "password" : "text"} value={v.value} onChange={e => change(i,{value:e.target.value})}/>
                  <input className="sl-check" aria-label={"Secret "+(i+1)} type="checkbox" checked={v.secret} onChange={e => change(i,{secret:e.target.checked})}/>
                  <button type="button" className="icon-btn" aria-label={"Remove variable "+(i+1)} onClick={() => setVars(variables.length > 1 ? variables.filter((_,j) => i !== j) : [variable()])}><Icon name="close" size={14}/></button>
                </div>)}
                <button className="link" type="button" onClick={() => setVars([...variables,variable()])}><Icon name="plus" size={14}/>Add variable</button>
              </div>
              <small>Use a variable as {"{{base_url}}"} in a URL, header or body. Secret values work in Auth only and clear when you leave. Other values are saved as plain text.</small>
            </>}
            {a.kind === "collection" && item && <small>Exports include saved requests and their contents. Check for private values before sharing.</small>}
          </>}</div>}
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
      </fieldset>
      <div className="sheet-actions">
        {item && !deleting && <button disabled={disabled} type="button" className="btn ghost destructive" onClick={() => {fail(""); remove(true);}}>Delete</button>}
        {a.kind === "collection" && item && !deleting && <>
          <button disabled={disabled} type="button" className="btn ghost" onClick={() => void download()}>Export JSON</button>
          <button disabled={disabled} type="button" className="btn ghost" onClick={() => void download(false,true)}>Export Bruno</button>
        </>}
        {(a.kind === "collection" || a.kind === "environment") && item && !deleting &&
          <button disabled={disabled} type="button" className="btn ghost" title="Export Postman JSON" onClick={() => void download(true)}>Export Postman</button>}
        <div className="spacer"/>
        <button disabled={disabled} className="btn" type="button" onClick={() => deleting ? remove(false) : edit()}>Cancel</button>
        <button disabled={disabled || (!!importEnv && !loaded)} className={"btn " + (deleting ? "danger" : "primary")}>{action}</button>
      </div>
    </form>
  </dialog>;
}

function TemplateReview({store}:{store:ApiStore}) {
  const flagged = useMemo(()=>flaggedTemplates(store.lib),[store.lib]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [show, reveal] = useState(false);
  const [error, report] = useState("");
  if (!flagged.length) return null;
  return <>
    <small className="library-none">Review {flagged.length} saved requests with possible credentials before saving changes.</small>
    <button className="btn small" onClick={()=>{report(""); reveal(true); dialog.current?.showModal();}}>Review sensitive fields</button>
    <dialog className="sheet" data-wide="true" ref={dialog} aria-label="Review sensitive fields"
      onClose={()=>reveal(false)} onCancel={e=>{if(store.busy)e.preventDefault();}}>
      {show && <form onSubmit={async e=>{
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        try {
          const edits = new Map(flagged.map(r=>[r.id,String(data.get(r.id))]));
          const next = repairTemplates(store.lib,edits);
          report("");
          if (await store.save(next)) {reveal(false);dialog.current?.close();}
        } catch(err) {report(err instanceof SyntaxError ? "Check the JSON in each request." : commandError(err).message);}
      }}>
        <fieldset disabled={store.busy} className="sheet-body library-form">
          <h2>Review sensitive fields</h2>
          <p>Remove credential values from each request. Keep the JSON structure and row order. Saving updates these templates together. Open tabs keep their drafts.</p>
          {flagged.map(({name,id,url,params,headers,body,form})=><label key={id} className="field">{name}
            <textarea name={id} rows={9} spellCheck={false} autoComplete="off"
              defaultValue={JSON.stringify({url,params,headers,body,form},null,2)}/>
          </label>)}
          {(error || store.error) && <div className="banner banner-danger" role="alert">{error || store.error}</div>}
        </fieldset>
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={()=>dialog.current?.close()}>Cancel</button>
            <button className="btn primary" disabled={store.busy}>Save reviewed requests</button>
          </div>
      </form>}
    </dialog>
  </>;
}
