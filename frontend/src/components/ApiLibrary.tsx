import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Select } from "./Select";
import { readPostman, writePostman, readEnvironment, writeEnvironment } from "../domain/postman";
import { desktop, exportCollection } from "../inventory";
import { commandError } from "../ipc/errors";
import { newCollectionRequest, exportData, importData, limit, type Group, type Library, type Saved, type Template, type Variable } from "../domain/apiLibrary";
import type { ApiStore, LibraryAction } from "../state/useApiLibrary";

type Props = {store:ApiStore; open:(request?:Saved,group?:string)=>void; selected?:string; methods:Map<string,Template["method"]>};
export function ApiLibrary({store,open,selected,methods}:Props) {
  const {lib,edit,ready,env} = store;
  const [filter,search] = useState("");
  const [collapsed,collapse] = useState<string[]>([]);
  const [renaming,rename] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) {
      input.current?.scrollIntoView({block:"nearest"});
      input.current?.select();
    }
  },[renaming]);
  async function createRequest(g:Group) {
    const request = newCollectionRequest(lib,g.id);
    if (!await store.save({...lib,requests:[...lib.requests,request]})) return;
    search("");
    collapse(old => old.filter(id => id !== g.id && id !== g.parent));
    open(request,g.id);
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
      <div className="library-row">
        <button className="plain" aria-expanded={expanded} title={g.name}
          onClick={() => collapse(expanded ? [...collapsed,g.id] : collapsed.filter(id => id !== g.id))}>
          <Icon name="chevron" className={expanded ? "rotate-90" : ""}/><Icon name="files"/>
          <span>{g.name}</span>
        </button>
        {!g.parent && <button className="plain" title="New folder" aria-label={"New folder in "+g.name}
          onClick={() => edit({kind:"folder",parent:g.id})}><Icon name="folderPlus"/></button>}
        <button className="plain" title="New request" aria-label={"New request in "+g.name} disabled={store.busy} onClick={() => void createRequest(g)}><Icon name="plus"/></button>
        <button className="plain" title={g.parent ? "Edit folder" : "Edit or export collection"} aria-label={"Manage "+g.name}
          onClick={() => edit({kind:g.parent ? "folder" : "collection",item:g,parent:g.parent})}><Icon name="more"/></button>
      </div>
      {expanded && <div className="library-children">
        {folders.map(f => group(f,show))}
        {requests.map(r => {
          const method = methods.get(r.id) ?? r.method;
          const verb = <b data-method={method}>{method}</b>;
          return <div key={r.id} className="library-row library-request" data-selected={selected === r.id}>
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
              <button className="plain" title={r.name} aria-current={selected === r.id ? "true" : undefined}
                onClick={() => open(r,r.group)} onDoubleClick={() => rename(r.id)}
                onKeyDown={e => { if (e.key === "F2") { e.preventDefault(); rename(r.id); } }}>
                {verb}<span>{r.name}</span>
              </button>
              <button className="plain" aria-label={"Manage "+r.name} title="Rename, move or delete"
                onClick={() => edit({kind:"request",item:r,template:r,group:r.group})}><Icon name="more"/></button>
            </>}
          </div>;
        })}
        {!folders.length && !requests.length && <button className="plain library-add" disabled={store.busy} onClick={() => void createRequest(g)}><Icon name="plus"/>Add request</button>}
      </div>}
    </div>;
  }
  const roots = lib.groups.filter(g => !g.parent).map(g => group(g));
  return <aside className="api-library" aria-label="API library">
    <div className="library-heading"><h2>Collections</h2>
      <button className="plain ml-auto" title="Import collection" aria-label="Import collection" disabled={!ready} onClick={() => edit({kind:"import"})}><Icon name="importFile"/></button>
      <button className="plain" title="New collection" aria-label="New collection" disabled={!ready} onClick={() => edit({kind:"collection"})}><Icon name="plus"/></button>
    </div>
    <div className="library-tree">
      {lib.groups.length > 0 && <input type="search" aria-label="Filter requests" placeholder="Filter requests" value={filter} onChange={e => search(e.target.value)}/>}
      {roots}
      {!roots.length && <button className="plain" disabled={!ready} onClick={() => edit({kind:"collection"})}><Icon name="files"/>Create collection</button>}
      {roots.length > 0 && !roots.some(Boolean) && <p>No matches</p>}
    </div>
    <div className="library-heading"><h2>Environments</h2>
      <button className="plain ml-auto" title="Import Postman environment" aria-label="Import Postman environment"
        disabled={!ready} onClick={() => edit({kind:"environment",importFile:true})}><Icon name="importFile"/></button>
      <button className="plain" title="New environment" aria-label="New environment" disabled={!ready} onClick={() => edit({kind:"environment"})}><Icon name="plus"/></button>
    </div>
    <div className="library-env">
      {!lib.environments.length && <button className="plain" disabled={!ready} onClick={() => edit({kind:"environment"})}><Icon name="variable"/>Create environment</button>}
      {lib.environments.length > 0 && <div className="active-env">
        <EnvironmentPicker store={store}/>
        <button className="plain" disabled={!env} aria-label="Edit environment" title="Edit environment and variables"
          onClick={() => edit({kind:"environment",item:env})}><Icon name="edit"/></button>
      </div>}
      {env && <button className="plain" onClick={() => edit({kind:"environment",item:env})}>
        <Icon name="variable"/>{env.variables.length} {env.variables.length === 1 ? "variable" : "variables"}
      </button>}
    </div>
  </aside>;
}

export function EnvironmentPicker({store}:{store:ApiStore}) {
  const {lib,save,edit,ready,busy} = store;
  return <Select aria-label="Active environment" className="api-env-picker" disabled={!ready || busy}
    value={lib.active} onChange={e => {
      const id = e.target.value;
      if (id === "+") edit({kind:"environment"});
      else void save({...lib,active:id});
    }}>
    <option value="">No environment</option>
    {lib.environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
    <option value="+">+ New environment</option>
  </Select>;
}

const variable = ():Variable => ({key:"",value:"",secret:false});
export function LibraryDialog({store,action:a}:{store:ApiStore;action:LibraryAction}) {
  const {lib,save,edit,busy,error,fail} = store;
  const ref = useRef<HTMLDialogElement>(null);
  const item = a.kind === "import" ? undefined : a.item;
  const [name,rename] = useState(item?.name ?? "");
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
      const next:Library = {...lib};
      const id = item?.id ?? crypto.randomUUID();
      const named = {id,name:name.trim()};
      if (a.kind === "import") {
        if (!file || file.size > limit) throw Error("Choose a JSON file up to 4 MiB.");
        const raw = await file.text();
        const incoming = JSON.parse(raw)?.info?.schema ? readPostman(raw) : importData(raw);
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
          next.requests.push({...a.template,...named,group:target});
        }
      } else if (deleting) {
        next.groups = lib.groups.filter(g => g.id !== id && g.parent !== id);
        next.requests = lib.requests.filter(r => next.groups.some(g => g.id === r.group));
      } else {
        const entry = {...named,parent:a.parent ?? ""};
        next.groups = item ? lib.groups.map(g => g.id === id ? entry : g) : [...lib.groups,entry];
      }
      if (await save(next)) {
        if (!deleting && a.kind === "request") a.saved?.(id);
        edit();
      }
    } catch (e) { fail(e instanceof SyntaxError ? "Invalid JSON file." : commandError(e).message); }
    finally { wait(false); }
  }
  async function download(postman = false) {
    if (!item) return;
    wait(true);
    try {
      const data = env ? writeEnvironment({...env,name:name.trim(),variables:variables.filter(v => v.key || v.value)}) :
        postman ? writePostman(lib,item.id) : exportData(lib,item.id);
      if (new TextEncoder().encode(data).length > limit) throw Error("Export exceeds 4 MiB. Split the collection first.");
      if (desktop) await exportCollection(data);
      else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([data],{type:"application/json"}));
        link.download = env ? "environment.postman_environment.json" : postman ? "collection.postman_collection.json" : "collection.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),1000);
      }
      edit();
    } catch(e) { if (commandError(e).code !== "cancelled") fail(commandError(e).message); }
    finally { wait(false); }
  }
  const title = importEnv ? "Import Postman environment" : a.kind === "import" ? "Import collection" : deleting ? "Delete " + a.kind + "?" :
    a.kind === "request" ? "Save request" : (item ? "Edit " : "New ") + a.kind;
  return <dialog ref={ref} aria-label={title} className="api-history api-dialog" onCancel={e => {
    e.preventDefault(); if (!disabled) edit();
  }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <div className="api-heading"><h2>{title}</h2>
        <button disabled={disabled} type="button" className="plain ml-auto" aria-label="Close" onClick={() => edit()}><Icon name="close"/></button>
      </div>
      <fieldset disabled={disabled}>
        {deleting ? <p>Remove “{item?.name}”{a.kind === "collection" || a.kind === "folder" ? " and all its contents" : ""} from this workspace?</p> :
          a.kind === "import" ? <>
            <input type="file" required aria-label="Collection JSON" accept=".json,application/json" onChange={e => pick(e.target.files?.[0])}/>
            <p>Choose StackLab or Postman Collection v2.1 JSON. Postman scripts, authentication, examples and collection variables are skipped. Nested folders become paths.</p>
            <p>Requests are stored as plain text. Review URLs and headers for sensitive data before importing.</p>
          </> : <>
            {importEnv && <>
              <input type="file" required aria-label="Environment JSON" accept=".json,application/json"
                onChange={e => void loadEnvironment(e.target.files?.[0])}/>
              <p>Review enabled variables before saving. Secret and token values start blank. Saving selects this environment.</p>
            </>}
            <label>Name<input autoFocus required maxLength={80} value={name} onChange={e => rename(e.target.value)} placeholder={a.kind === "environment" ? "Development" : a.kind === "request" ? "Get users" : "Users"}/></label>
            {a.kind === "request" && <>
              <label>Save to</label>
              <Select aria-label="Save to" value={group} onChange={e => move(e.target.value)}>
                {lib.groups.map(g => <option key={g.id} value={g.id}>{g.parent ? lib.groups.find(c => c.id === g.parent)?.name + " / " + g.name : g.name}</option>)}
                <option value="">+ New collection</option>
              </Select>
              {!group && <label>Collection name<input required value={collection} maxLength={80} onChange={e => create(e.target.value)}/></label>}
              <p>URLs, parameters, headers and bodies are saved as plain text. Keep credentials in Auth. Saved requests exclude Auth values.</p>
            </>}
            {a.kind === "environment" && <>
              <div className="variable-row"><b>Variable</b><b>Value</b><b>Secret</b></div>
              {variables.map((v,i) => <div className="variable-row" key={i}>
                <input aria-label={"Variable "+(i+1)} autoComplete="off" placeholder="baseUrl" value={v.key} onChange={e => change(i,{key:e.target.value})}/>
                <input aria-label={"Value "+(i+1)} autoComplete="off" placeholder={v.secret ? "Session only" : "https://…"} type={v.secret ? "password" : "text"} value={v.value} onChange={e => change(i,{value:e.target.value})}/>
                <input aria-label={"Secret "+(i+1)} type="checkbox" checked={v.secret} onChange={e => change(i,{secret:e.target.checked})}/>
                <button type="button" className="plain" aria-label={"Remove variable "+(i+1)} onClick={() => setVars(variables.filter((_,j) => i !== j))}><Icon name="close"/></button>
              </div>)}
              <button className="plain" type="button" onClick={() => setVars([...variables,variable()])}><Icon name="plus"/>Add variable</button>
              <p>Use {"{{baseUrl}}"} in a request. Secret values such as {"{{token}}"} work in Auth only and clear when you leave. Other values are saved as plain text.</p>
            </>}
            {a.kind === "collection" && item && <p>Exports include saved requests and their contents. Check for private values before sharing.</p>}
          </>}
        {error && <p role="alert">{error}</p>}
        <div className="library-actions">
          {item && !deleting && <button type="button" className="plain text-danger!" onClick={() => {fail(""); remove(true);}}>Delete</button>}
          {a.kind === "collection" && item && !deleting && <button type="button" onClick={() => void download()}>Export JSON</button>}
          {(a.kind === "collection" || a.kind === "environment") && item && !deleting &&
            <button type="button" title="Export Postman JSON" onClick={() => void download(true)}>Export Postman</button>}
          <button className="plain ml-auto" type="button" onClick={() => deleting ? remove(false) : edit()}>Cancel</button>
          <button disabled={!!importEnv && !loaded} className={deleting ? "bg-danger! text-canvas!" : "primary"}>{deleting ? "Delete" : a.kind === "import" ? "Import" : "Save"}</button>
        </div>
      </fieldset>
    </form>
  </dialog>;
}
