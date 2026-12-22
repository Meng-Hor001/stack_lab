import { useEffect, lazy, Suspense, useRef, useState } from "react";
import { desktop, sshIdentities } from "../inventory";
import { Keychain } from "../components/Keychain";
import { Icon } from "../components/Icon";
import type { SshTarget, SshIdentity } from "../ipc/client";
import { TAB_LIMIT } from "../ipc/terminal";

const ShellPane = lazy(() => import("../components/ShellPane"));
const blank = {identity:"", id:"", name:"", group:"", host:"", user:"", port:"", folder:""};
type Profile = typeof blank;
type Tab = {id:number; target:SshTarget; title:string};
type Props = {workspace:string; workspaceId?:string; visible?:boolean; back:()=>void};

function load(key:string): Profile[] | null {
  try {
    const data = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(data)) return null;
    const profiles = data.map(p=>({identity:"",...p}));
    return profiles.every(p=>Object.keys(blank).every(k => typeof p[k] === "string")) ? profiles : null;
  } catch { return null; }
}

function address(p:Profile) {
  return (p.user ? p.user+"@" : "") + (p.host.includes(":") ? "["+p.host+"]" : p.host) + (p.port ? ":"+p.port : "");
}

export function SshProfile({workspace,workspaceId,visible=true}:Props) {
  const key = "stacklab.ssh.v1." + (workspaceId ?? workspace);
  const [hosts,setHosts] = useState(() => load(key));
  const [draft,edit] = useState<Profile>(hosts?.[0] ?? blank);
  const [identities,setIdentities] = useState<SshIdentity[]>([]);
  const identity = identities.find(i=>i.id===draft.identity);
  useEffect(()=>{
    if(!desktop || !workspaceId) return;
    let live = true;
    sshIdentities(workspaceId,{kind:"list"}).then(rows=>{if(live)setIdentities(rows);})
      .catch(e=>{if(live)fail(String(e));});
    return ()=>{live=false;};
  },[workspaceId]);
  const [query,search] = useState("");
  const [tabs,setTabs] = useState<Tab[]>([]);
  const [section,setSection] = useState<"hosts"|"keychain">("hosts");
  const [editor,setEditor] = useState(false);
  const [active,select] = useState(0);
  const [error,fail] = useState("");
  const [deleting,confirmDelete] = useState(false);
  const sequence = useRef(0);
  const saved = hosts?.find(p => p.id === draft.id);
  const dirty = JSON.stringify(saved ?? blank) !== JSON.stringify(draft);
  const filtered = (hosts ?? []).filter(p => [p.group,p.name,address(p),p.folder].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const groups = [...new Set(filtered.map(p=>p.group))].sort();
  function choose(p:Profile, discard=false):boolean {
    if (dirty && !discard && p.id !== draft.id) {fail("Save or discard your changes first."); return false;}
    select(0);
    edit(p);
    setEditor(true);
    confirmDelete(false);
    fail("");
    return true;
  }
  function hostsPage() {
    if (dirty) {setSection("hosts");select(0);setEditor(true);fail("Save or discard your changes first.");return;}
    select(0);setSection("hosts");setEditor(false);edit(blank);confirmDelete(false);fail("");
  }
  function persist(next:Profile[], current:Profile) {
    try { window.localStorage.setItem(key,JSON.stringify(next)); }
    catch { return fail("Could not save hosts on this device."); }
    setHosts(next);
    setEditor(false);
    edit(current);
    confirmDelete(false);
    fail("");
    search("");
  }
  function submit(connect:boolean) {
    const p = {...draft, host:draft.host.trim(), name:draft.name.trim(), group:draft.group.trim(), user:draft.user.trim()};
    if (p.identity && !identity) return fail("Choose an available identity or use SSH defaults.");
    if (identity) p.user = identity.user;
    if (!p.host || p.host.startsWith("-") || !/^[a-zA-Z0-9_.:-]+$/.test(p.host) || p.user.startsWith("-") || !/^[a-zA-Z0-9_.-]*$/.test(p.user))
      return fail("Enter a hostname, SSH alias or IP address. Enter the username separately.");
    if (p.folder && !/^\/[a-zA-Z0-9 ._+/-]*$/.test(p.folder)) return fail("Use an absolute path with letters, numbers, spaces or / . _ + -");
    if (!connect) {
      p.id ||= crypto.randomUUID();
      return persist(saved ? hosts!.map(h=>h.id===p.id?p:h) : [...hosts!,p],p);
    }
    if (!desktop) return;
    const id = ++sequence.current;
    const target = {...(identity ? {key:identity.key,fingerprint:identity.fingerprint} : {}),host:p.host,user:p.user,port:p.port ? Number(p.port) : null,folder:p.folder};
    setTabs([...tabs,{id,target,title:p.name || p.host}]);
    select(id);
    setEditor(false);
    fail("");
  }
  function field(k:Exclude<keyof Profile,"id">, label:string, hint:string, wide=false) {
    return <label className={wide ? "col-span-2" : ""}>{label}
      <input className="mt-2 block h-11 w-full min-w-0 text-ink" type={k==="port"?"number":"text"}
        required={k==="host"} min={1} max={65535} maxLength={k==="folder"?1024:k==="host"?253:128}
        spellCheck={false} placeholder={hint} value={draft[k]}
        onChange={e=>{edit({...draft,[k]:e.target.value}); confirmDelete(false); fail("");}}/>
    </label>;
  }
  return <main className="ssh-workspace grid min-h-0 min-w-0 grid-cols-[210px_minmax(0,1fr)] overflow-hidden bg-field">
    <aside className="flex min-h-0 flex-col gap-1 overflow-auto border-r border-edge bg-panel p-3">
      <p className="mx-2 mb-3 mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted">Connections</p>
      <button className="plain h-10 justify-start gap-3 rounded-lg px-3 aria-pressed:bg-mint-dim aria-pressed:text-mint" aria-pressed={section==="hosts"} onClick={hostsPage}><Icon name="server" size={18} className="text-soft"/> <span>Hosts</span><small className="ml-auto rounded-md bg-field px-2 py-0.5 text-soft">{hosts?.length??0}</small></button>
      <button className="plain h-10 justify-start gap-3 rounded-lg px-3 aria-pressed:bg-mint-dim aria-pressed:text-mint" aria-pressed={section==="keychain"} onClick={()=>{setSection("keychain");setEditor(false);select(0);}}><Icon name="ssh" size={18} className="text-soft"/> <span>Keychain</span></button>
      <div className="my-2 border-t border-edge"/>
      <button className="primary h-10 justify-start gap-3 rounded-lg px-3" onClick={()=>{if(dirty)return fail("Save or discard your changes first.");edit(blank);setEditor(true);setSection("hosts");select(0);}}><Icon name="plus" size={18}/> <span>New host</span></button>
      <p className="mx-2 mb-1 mt-5 text-xs font-semibold uppercase tracking-[0.14em] text-muted">Sessions</p>
      <button className="plain h-10 justify-start gap-3 rounded-lg px-3" onClick={()=>active?select(active):saved?submit(true):setEditor(true)}><Icon name="ssh" size={18} className="text-soft"/> <span>Terminal</span>{tabs.length>0&&<small className="ml-auto rounded-md bg-field px-2 py-0.5 text-soft">{tabs.length}</small>}</button>
    </aside>
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="flex min-h-12 items-center gap-2 border-b border-edge bg-panel px-3">
        <span className="text-sm text-soft">{section==="hosts"?(saved?.name||draft.name||"Hosts"):"Keychain"}</span>
        {saved && section==="hosts" && !editor && <button className="primary ml-3" disabled={!desktop||tabs.length>=TAB_LIMIT} onClick={()=>submit(true)}>Connect SSH</button>}
        <span className="flex-1"/>
        <button className="plain" aria-label="Search hosts" onClick={()=>{hostsPage();requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('input[aria-label="Search hosts"]')?.focus());}}><Icon name="search"/></button>
      </div>
      {tabs.length>0 && <div className="shell-tabs">
        {section==="hosts" && editor && <button className="plain" aria-pressed={!active} onClick={()=>select(0)}>{saved?.name||draft.name||"New host"}{dirty?" •":""}</button>}
        {section==="keychain" && <button className="plain text-mint">Keychain</button>}
        {tabs.map(t=><div key={t.id} className={active===t.id?"flex border-b-2 border-mint":"flex"}>
          <button className="plain max-w-52" title={t.target.host} onClick={()=>select(t.id)}><span className="truncate">{t.title} · {t.id}</span></button>
          <button className="plain" aria-label={"Close session "+t.title} onClick={()=>{
            const rest=tabs.filter(s=>s!==t);
            setTabs(rest);
            if(active===t.id) select(rest.at(-1)?.id??0);
          }}>×</button>
        </div>)}
      </div>}
      {!editor && error && <p role="alert" className="text-danger">{error}</p>}
      <Keychain active={section==="keychain" && !active && visible} workspaceId={workspaceId} identities={identities} update={setIdentities}
        used={id=>draft.identity===id || !!hosts?.some(h=>h.identity===id)}
        assign={i=>{edit({...draft,user:i.user,identity:i.id});fail("");select(0);}}/>
      {!active && section==="hosts" && !editor && saved ? <div className="mx-auto w-full max-w-[1100px] overflow-auto p-6 xl:p-10">
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div><p className="m-0 text-sm text-soft">{saved.group||"Ungrouped"} · SSH host</p><h2 className="mt-2 mb-1 text-3xl font-semibold">{saved.name||saved.host}</h2><p className="m-0 font-mono">{address(saved)}</p></div>
          <div className="flex gap-2"><button onClick={()=>setEditor(true)}>Edit host</button><button className="primary" disabled={!desktop||tabs.length>=TAB_LIMIT} onClick={()=>submit(true)}>Connect SSH</button></div>
        </div>
        <section className="rounded-xl border border-edge bg-panel">
          <h3 className="border-b border-edge px-5 py-3 text-sm font-semibold">Connection</h3>
          <dl className="grid gap-4 p-5 sm:grid-cols-2">
            <div><dt className="text-sm text-soft">Identity</dt><dd className="mt-1">{identities.find(i=>i.id===saved.identity)?.name??"OpenSSH defaults"}</dd></div>
            <div><dt className="text-sm text-soft">Remote project</dt><dd className="mt-1 font-mono">{saved.folder||"Home directory"}</dd></div>
          </dl>
        </section>
        <h3 className="mt-8 text-sm font-semibold">Sessions</h3>
        {!tabs.length && <p className="mx-0">No active sessions for this host.</p>}
        {tabs.filter(t=>t.target.host===saved.host).map(t=><button className="mr-2" key={t.id} onClick={()=>select(t.id)}>{t.title} · Session {t.id}</button>)}
      </div> : null}
      {!active && section==="hosts" && !editor && !saved && <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="m-0 text-xl font-semibold">Hosts</h2><p className="m-0 mt-1 text-sm text-soft">{workspace} workspace</p></div><input className="h-10 w-full max-w-sm" type="search" aria-label="Search hosts" placeholder="Search hosts or groups" value={query} onChange={e=>search(e.target.value)}/></div>
        {groups.length>0 && <><h2 className="mb-3 text-sm font-semibold text-soft">Groups</h2><div className="mb-7 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">{groups.map(group=><button key={group} className="flex h-[76px] items-center justify-start gap-4 rounded-xl border border-edge bg-panel px-4 text-left transition-colors hover:border-mint/40 hover:bg-raised" onClick={()=>search(group)}><span className="flex size-10 items-center justify-center rounded-xl bg-[var(--ssh-tile)] text-blue"><Icon name="folderPlus"/></span><span className="flex-col"><b>{group||"Ungrouped"}</b><small className="text-soft">{(hosts??[]).filter(h=>h.group===group).length} hosts</small></span></button>)}</div></>}
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Hosts</h2><span className="text-sm text-soft">{filtered.length} hosts</span></div>
        {!filtered.length && <div className="rounded-xl border border-dashed border-edge bg-panel/50 p-8 text-center"><p className="mx-0 mb-4 text-soft">{query?"No matching hosts":"Add a host to build your SSH workspace."}</p><button className="primary" onClick={()=>{edit(blank);setEditor(true);}}>+ New host</button></div>}
        {groups.map(group=><section key={group} className="mb-6"><h3 className="mb-3 text-sm font-medium text-soft">{group||"Ungrouped"}</h3><div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">{filtered.filter(p=>p.group===group).map(p=><button key={p.id} onClick={()=>{if(choose(p))setEditor(false);}} className="group flex min-h-[88px] items-center justify-start gap-4 rounded-xl border border-edge bg-panel px-4 py-3 text-left transition-colors hover:border-mint/40 hover:bg-raised"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[var(--ssh-tile)] text-mint"><Icon name="ssh"/></span><span className="min-w-0 flex-col gap-1"><b className="block truncate">{p.name||p.host}</b><small className="block truncate font-mono text-soft">{address(p)}</small><small className="block truncate text-muted">{p.folder||"SSH"}{p.identity?" · "+(identities.find(i=>i.id===p.identity)?.name??"key"):" · OpenSSH"}</small></span><span className="ml-auto text-mint opacity-0 transition-opacity group-hover:opacity-100">Open →</span></button>)}</div></section>)}
      </div>}
      {!active && section==="hosts" && editor && <div className="overflow-auto">
        <form autoComplete="off" className="mx-auto max-w-[760px] p-6 xl:p-10" onSubmit={e=>{
          e.preventDefault();
          submit((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="connect");
        }}>
          <p className="m-0 truncate text-sm text-soft">{workspace} workspace</p>
          <h2 className="mt-2 mb-6 truncate text-2xl font-semibold">{draft.name || draft.host || "New host"}</h2>
          <div className="grid grid-cols-2 gap-5 text-soft">
            {field("name","Profile name","Development server")}
            {field("group","Group","Engineering")}
            {field("host","Host or SSH config alias","dev.example.com",true)}
            <label className="col-span-2">Identity
              <select className="mt-2 block h-11 w-full text-ink" value={draft.identity} onChange={e=>{
                const i=identities.find(item=>item.id===e.target.value);
                edit({...draft,identity:e.target.value,user:i?.user??draft.user});fail("");confirmDelete(false);
              }}>
                <option value="">OpenSSH defaults</option>
                {draft.identity && !identity && <option value={draft.identity}>Identity unavailable</option>}
                {identities.map(i=><option key={i.id} value={i.id}>{i.name} · {i.user} · {i.key}</option>)}
              </select>
            </label>
            {identity ? <label>Username<input className="mt-2 block h-11 w-full" readOnly value={identity.user}/></label> : field("user","Username","SSH default")}
            {field("port","Port","SSH default")}
            {field("folder","Remote project folder","/srv/my-project",true)}
          </div>
          <p className="mx-0 my-5 text-sm leading-6">Leave the folder blank for a normal login. OpenSSH uses your local configuration and agent. Enter passwords only in the terminal.</p>
          {!desktop && <p>Open StackLab desktop to connect.</p>}
          {error && <p role="alert" className="text-danger">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-edge pt-5">
            <button type="button" className="plain mr-auto" onClick={hostsPage}>Back to hosts</button>
            {saved && <button type="button" className="plain mr-auto text-danger" onClick={()=>{
              if(!deleting) return confirmDelete(true);
              persist(hosts!.filter(p=>p!==saved),blank);
            }}>{deleting?"Confirm delete":"Delete"}</button>}
            {(dirty||deleting) && <button type="button" className="plain" onClick={()=>choose(saved??blank,true)}>{deleting?"Cancel":"Discard"}</button>}
            <button disabled={!hosts || !dirty} value="save">Save host</button>
            <button className="primary" value="connect" disabled={!desktop||!draft.host||tabs.length>=TAB_LIMIT}>{saved?"Connect SSH":"Connect"}</button>
          </div>
        </form>
      </div>}
      <Suspense fallback={<p>Opening terminal…</p>}>
        {tabs.map(t=><ShellPane key={t.id} ssh={t.target} row={null} shell="sh" active={visible && active===t.id}/>)}
      </Suspense>
    </div>
  </main>;
}
