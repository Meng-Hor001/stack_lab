import { lazy, Suspense, useEffect, useState } from "react";
import { desktop, sshIdentities, sshImport, sshKeys } from "../inventory";
import type { KeyInventory, KeyTask, SshIdentity } from "../ipc/client";

const ShellPane = lazy(()=>import("./ShellPane"));
type Props = {
  active:boolean; workspaceId?:string; identities:SshIdentity[];
  update:(rows:SshIdentity[])=>void; used:(id:string)=>boolean; assign:(i:SshIdentity)=>void;
};

export function Keychain({active,workspaceId,identities,update,used,assign}:Props) {
  const [inventory,setInventory] = useState<KeyInventory>();
  const [revision,refresh] = useState(0);
  const [page,show] = useState("SSH keys");
  const [task,run] = useState<KeyTask>();
  const [creating,create] = useState(false);
  const [name,rename] = useState("");
  const [algorithm,change] = useState<"ed25519"|"rsa">("ed25519");
  const [file,choose] = useState("");
  const [label,setLabel] = useState("");
  const [user,setUser] = useState("");
  const [message,tell] = useState("");
  const [pending,wait] = useState(false);
  const [query,search] = useState("");
  const [removal,remove] = useState("");
  const keys=inventory?.keys??[];
  useEffect(()=>{
    if(!active || !desktop || task) return;
    let live=true;
    sshKeys().then(data=>{if(live)setInventory(data);}).catch(e=>{if(live)tell(String(e));});
    return ()=>{live=false;};
  },[revision,active,task]);

  async function save(action:Parameters<typeof sshIdentities>[1]) {
    if(!workspaceId || pending) return;
    wait(true);
    try {
      update(await sshIdentities(workspaceId,action));
      setLabel("");setUser("");choose("");remove("");
      tell(action.kind==="remove"?"Identity removed. Key files kept.":"Identity saved. Choose Use on host to assign it.");
    } catch(e) {tell(String(e));}
    finally {wait(false);}
  }

  if(task) return <section hidden={!active} className="min-h-0 flex-1" style={{display:active?"flex":"none",flexDirection:"column"}}>
    <div className="flex items-center justify-between gap-3 border-b border-edge p-3">
      <span>{task.kind==="generate"?"Enter a passphrase at the OpenSSH prompts.":"Follow the OpenSSH prompts below."}</span>
      <button onClick={()=>{run(undefined);create(false);rename("");tell("");}}>Close and refresh</button>
    </div>
    <Suspense fallback={<p>Opening OpenSSH…</p>}><ShellPane task={task} row={null} shell="sh" active={active}/></Suspense>
  </section>;
  if(!active) return null;
  return <div className="overflow-auto">
    <div className="mx-auto max-w-[900px] p-6 xl:p-10">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">Keychain</h2>
        <button disabled={!desktop} onClick={()=>{tell("");refresh(n=>n+1);}}>Refresh</button>
      </div>
      <div className="my-5 flex flex-wrap gap-2 border-b border-edge">
        {["SSH keys","Identities","Known hosts"].map(tab=><button key={tab} onClick={()=>{show(tab);tell("");remove("");}}
          className="plain rounded-none border-b-2 aria-pressed:border-mint aria-pressed:text-mint" aria-pressed={page===tab}>{tab}</button>)}
      </div>
      {!desktop && <p>Open StackLab desktop to manage SSH keys.</p>}
      {message && <p role="status" className="mx-0 text-mint">{message}</p>}
      {page==="SSH keys" && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="mr-auto">Local keys · {keys.length}</h3>
          <button disabled={!desktop||pending} onClick={async()=>{
            wait(true);
            try {
              const imported=await sshImport();
              choose(imported);tell("Imported "+imported+". Create an identity to assign it to a host.");
              refresh(n=>n+1);
            } catch(e){tell(String(e));}
            finally{wait(false);}
          }}>Import key</button>
          <button className="primary" disabled={!desktop} onClick={()=>create(!creating)}>{creating?"Cancel":"+ Generate key"}</button>
        </div>
        {creating && <form className="my-4 flex flex-wrap items-end gap-3" onSubmit={e=>{
          e.preventDefault();
          if(!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name)||name.endsWith(".pub")||keys.some(k=>k.name===name))
            return tell("Choose an unused filename with letters, numbers, underscores, dots or hyphens.");
          run({kind:"generate",name,algorithm});
        }}>
          <label>Filename in ~/.ssh<input required maxLength={180} className="mt-2 block" placeholder="stacklab_dev" value={name} onChange={e=>rename(e.target.value)}/></label>
          <label>Algorithm<select className="mt-2 block" value={algorithm} onChange={e=>change(e.target.value==="rsa"?"rsa":"ed25519")}>
            <option value="ed25519">Ed25519</option><option value="rsa">RSA 4096</option>
          </select></label>
          <button className="primary">Continue in terminal</button>
        </form>}
        <p className="mx-0 text-sm">StackLab discovers key pairs in ~/.ssh. Keep the private file and its matching .pub file together.</p>
        {inventory && !inventory.agent && <p className="mx-0 text-sm">SSH agent unavailable. You can still use a key directly when connecting.</p>}
        {keys.map(k=><div key={k.name} className="border-t border-edge py-4">
          <div className="flex items-center gap-3"><b className="truncate">{k.name}</b><small>{k.public.split(" ")[0]}</small>{k.loaded&&<small className="text-mint">In agent</small>}</div>
          <p className="mx-0 break-all font-mono text-sm">{k.fingerprint}</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={()=>{choose(k.name);show("Identities");tell("");}}>Create identity</button>
            <button onClick={async()=>{try {await navigator.clipboard.writeText(k.public);tell("Public key copied.");}catch{tell("Clipboard unavailable.");}}}>Copy public key</button>
            <button disabled={!inventory?.agent} onClick={()=>run({kind:k.loaded?"unload":"load",name:k.name,fingerprint:k.fingerprint})}>{k.loaded?"Remove from agent":"Add to agent for 1 hour"}</button>
          </div>
        </div>)}
      </>}
      {page==="Identities" && <>
        <form className="mb-6 grid gap-3 sm:grid-cols-2" onSubmit={e=>{
          e.preventDefault();
          const k=keys.find(k=>k.name===file);
          if(!k)return tell("Select a local key first.");
          void save({kind:"add",identity:{id:crypto.randomUUID(),name:label.trim(),user:user.trim(),key:file,fingerprint:k.fingerprint}});
        }}>
          <label>Identity name<input className="mt-2 block w-full" required maxLength={128} value={label} onChange={e=>setLabel(e.target.value)} placeholder="Development"/></label>
          <label>Username<input className="mt-2 block w-full" required maxLength={128} value={user} onChange={e=>setUser(e.target.value)} placeholder="devops"/></label>
          <label>SSH key<select className="mt-2 block w-full" required value={file} onChange={e=>choose(e.target.value)}>
            <option value="">Select a local key</option>
            {keys.map(k=><option key={k.name}>{k.name}</option>)}
          </select></label>
          <button className="primary self-end" disabled={pending||!workspaceId||!file}>Save identity</button>
        </form>
        {identities.map(i=>{
          const found=keys.some(k=>k.name===i.key&&k.fingerprint===i.fingerprint);
          return <div key={i.id} className="flex flex-wrap items-center gap-3 border-t border-edge py-4">
            <div className="mr-auto"><b>{i.name}</b><p className="m-0">{i.user} · {i.key}{!found&&" · Check key file"}</p></div>
            <button disabled={!found} onClick={()=>assign(i)}>Use on host</button>
            <button disabled={pending||used(i.id)} title={used(i.id)?"Unassign from hosts first":"Keep key files"} onClick={()=>removal===i.id?void save({kind:"remove",id:i.id}):remove(i.id)}>{removal===i.id?"Confirm removal":"Remove"}</button>
          </div>;
        })}
      </>}
      {page==="Known hosts" && <>
        <input type="search" aria-label="Search known hosts" className="mb-4 w-full" placeholder="Search names or fingerprints" value={query} onChange={e=>search(e.target.value)}/>
        <p className="mx-0 text-sm">Fingerprints from ~/.ssh/known_hosts. Hashed names may be hidden.</p>
        {!inventory?.known.length && <p>No known hosts found.</p>}
        {inventory?.known.filter(s=>s.toLowerCase().includes(query.toLowerCase())).map((s,i)=><div key={i} className="break-all border-t border-edge py-3 font-mono text-sm">{s}</div>)}
      </>}
    </div>
  </div>;
}
