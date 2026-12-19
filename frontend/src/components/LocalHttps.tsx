import {useEffect,useState} from "react";
import {localHttps,type Container} from "../inventory";
import {publishedServices} from "../domain/serviceLink";
import {commandError} from "../ipc/errors";
import {Select} from "./Select";

const ports=[8443,8444,8445,8446,8447,8448,8449,8450,443];

export function LocalHttps({rows,workspace}:{rows:Container[];workspace:string}) {
  const services=publishedServices(rows).filter(s=>s.generation);
  const [key,pick]=useState("");
  const selected=services.find(s=>JSON.stringify([s.key,s.generation])===key);
  const [label,edit]=useState("");
  const [port,setPort]=useState(8443);
  const [active,setActive]=useState<string[]>([]);
  useEffect(()=>{
    if(active.some(url=>url.endsWith(":"+port))){
      const free=ports.find(p=>p!==443 && !active.some(url=>url.endsWith(":"+p)));
      if(free) setPort(free);
    }
  },[active,port]);
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  useEffect(()=>{
    let live=true;
    async function status(){
      try {const url=await localHttps("status");if(live)setActive(url);}
      catch(e){if(live)fail(commandError(e).message);}
    }
    if (!busy) void status();
    const timer=window.setInterval(()=>{if(!busy)void status();},4000);
    return ()=>{live=false;window.clearInterval(timer);};
  },[busy]);
  async function change(action:"export_ca"|"start"|`remove:${string}`) {
    if(busy)return;
    wait(true);fail("");
    try {
      if(action!=="start") setActive(await localHttps(action));
      else if(selected?.generation) setActive(await localHttps("start",{label,port,link:{...selected.target,generation:selected.generation}}));
    } catch(e) {const f=commandError(e);if(f.code!=="cancelled")fail(f.message);}
    finally {wait(false);}
  }
  const valid=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
  return <div className="grid gap-3 w-full">
    {active.map(url=><div className="flex gap-2 items-center" key={url}>
      <strong className="break-all">{url}</strong><span>Verified at startup</span>
      <button className="btn" disabled={busy} onClick={()=>void change(`remove:${url}`)}>Disable HTTPS</button>
    </div>)}
    {active.length>0 && <button className="btn justify-self-start" disabled={busy} onClick={()=>void change("export_ca")}>Export public CA certificate</button>}
      <label className="field">Published service
        <Select aria-label="HTTPS upstream" value={selected?key:""} disabled={busy} onChange={e=>{
          const value=e.target.value;
          pick(value);
          const match=services.find(s=>JSON.stringify([s.key,s.generation])===value);
          edit(match?(workspace+"-"+match.name).toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,63).replace(/^-|-$/g,""):"");
        }}>
          <option value="">{services.length?"Choose a running service":"No published TCP services"}</option>
          {services.map(s=><option key={s.key} value={JSON.stringify([s.key,s.generation])}>{s.runtime} · {s.name} · {s.origin}</option>)}
        </Select>
      </label>
      <div className="flex gap-3">
        <label className="field flex-1">Hostname prefix<input disabled={busy} maxLength={63} value={label} onChange={e=>edit(e.target.value)}/></label>
        <label className="field">HTTPS port<Select aria-label="HTTPS port" value={String(port)} disabled={busy} onChange={e=>setPort(Number(e.target.value))}>
          {ports.map(p=><option key={p} value={p} disabled={active.some(url=>url.endsWith(":"+p))}>{p}</option>)}
        </Select></label>
      </div>
      {selected && <small className="break-all">{valid?"https://"+label+".stacklab.localhost:"+port:"Use a lowercase DNS label"} → {selected.origin} · {selected.target.container.slice(0,12)}</small>}
    <button className="btn justify-self-start" disabled={busy || !selected || !valid || active.some(url=>url.endsWith(":"+port) || url.startsWith("https://"+label+"."))} onClick={()=>void change("start")}>
      {busy?"Checking…":"Review and enable"}
    </button>
    <small>Choose a unique hostname and port per route. Switching workspaces stops all routes. Use the exported certificate with curl --cacert for per-client trust. No system trust is installed.</small>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
