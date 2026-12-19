import {useEffect,useState} from "react";
import {localHttps,type Container} from "../inventory";
import {publishedServices} from "../domain/serviceLink";
import {commandError} from "../ipc/errors";
import {Select} from "./Select";

export function LocalHttps({rows,workspace}:{rows:Container[];workspace:string}) {
  const services=publishedServices(rows).filter(s=>s.generation);
  const [key,pick]=useState("");
  const selected=services.find(s=>JSON.stringify([s.key,s.generation])===key);
  const [label,edit]=useState("");
  const [port,setPort]=useState(8443);
  const [active,setActive]=useState<string|null>(null);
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
  async function change() {
    if(busy)return;
    wait(true);fail("");
    try {
      if(active) setActive(await localHttps("stop"));
      else if(selected?.generation) setActive(await localHttps("start",{label,port,link:{...selected.target,generation:selected.generation}}));
    } catch(e) {const f=commandError(e);if(f.code!=="cancelled")fail(f.message);}
    finally {wait(false);}
  }
  const valid=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
  return <div className="grid gap-3 w-full">
    {active ? <strong className="break-all">{active}</strong> : <>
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
        <label className="field">HTTPS port<Select aria-label="HTTPS port" value={port} disabled={busy} onChange={e=>setPort(Number(e.target.value))}>
          <option value={8443}>8443</option><option value={443}>443</option>
        </Select></label>
      </div>
      {selected && <small className="break-all">{valid?"https://"+label+".stacklab.localhost:"+port:"Use a lowercase DNS label"} → {selected.origin} · {selected.target.container.slice(0,12)}</small>}
    </>}
    <button className="btn justify-self-start" disabled={busy || (!active && (!selected || !valid))} onClick={()=>void change()}>
      {busy?"Checking…":active?"Disable HTTPS":"Review and enable"}
    </button>
    <small>One route per app. Caddy creates a local CA. Trust is never installed automatically. Switching workspaces stops the route.</small>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
