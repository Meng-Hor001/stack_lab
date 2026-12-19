import { useRef, useState } from "react";
import type { Container, Limits, Settings } from "../domain/containers";
import { Select } from "./Select";

export function LimitFields({limits, editing=false, affinityUnavailable=false}: {limits?:Limits; editing?:boolean; affinityUnavailable?:boolean}) {
  const [initial,retries]=limits?.restart?.split(":") ?? [""];
  const [policy,setPolicy]=useState(initial);
  return <fieldset className="grid gap-3 rounded-xl border border-edge p-3 [&_label]:grid [&_label]:gap-1 [&_input]:h-9">
    <legend className="px-1 text-mint">Resource limits and restart</legend>
    <div className="grid grid-cols-2 gap-3">
      <label>CPU cores
        <input type="number" min="0.01" max="1024" step="0.001" name="cpu" defaultValue={limits?.cpu ? limits.cpu/1000 : ""} placeholder="Unlimited"/>
      </label>
      <label>Memory (MiB)
        <input type="number" min="6" max="16777216" name="memory" defaultValue={limits?.memory ?? ""} placeholder="Unlimited"/>
      </label>
    </div>
    <div className="grid grid-cols-2 gap-3">
      <label>CPU affinity<input name="affinity" maxLength={256} disabled={affinityUnavailable}
        defaultValue={affinityUnavailable && !editing ? "" : limits?.affinity??""}
        placeholder={affinityUnavailable ? "Unavailable" : "0,2-3"}/></label>
      <label>PID limit<input type="number" min="1" max="4194304" name="pids" defaultValue={limits?.pids??""} placeholder="Engine default"/></label>
      <label className="col-span-2">Memory + swap (MiB)<input type="number" min="6" max="33554432" name="swap" defaultValue={limits?.swap??""} placeholder="Engine default"/></label>
    </div>
    {affinityUnavailable && <div className="grid gap-2 text-sm text-soft">
      <p className="m-0">This session lacks the cpuset controller. Use the CPU cores field to limit CPU time. It cannot pin processes to specific cores.</p>
      {limits?.affinity && (editing
        ? <span>Existing affinity stays unchanged.</span>
        : <label className="flex! items-center gap-2">
            <input type="checkbox" required className="sl-check shrink-0"/>
            <span className="wrap-anywhere">Create without the original CPU affinity ({limits.affinity}).</span>
          </label>)}
    </div>}
    <label>Restart policy
      <Select aria-label="Restart policy" name="restart" value={policy} onChange={e=>setPolicy(e.target.value)}>
        <option value="">{editing ? "Keep current" : "Engine default"}</option>
        <option value="no">Never</option>
        <option value="on-failure">On failure</option>
        <option value="always">Always</option>
        <option value="unless-stopped">Unless stopped</option>
      </Select>
    </label>
    {policy==="on-failure" && <label>Maximum retries
      <input name="retries" type="number" min="1" max="65535" defaultValue={retries} placeholder="Unlimited"/>
    </label>}
    <small className="text-soft">{editing ? "Blank fields keep their current values. To remove a limit, duplicate with that field blank. Lowering memory can terminate the workload." : "0.5 CPU allows half a core. Leave CPU or memory blank for no explicit limit."}</small>
  </fieldset>;
}

export function PortFields({source,rows,recreate}:{recreate?:boolean;source?:Container;rows:Container[]}) {
  const next=useRef(100);
  const [items,setItems]=useState(recreate && source?.ports.length ? source.ports.map((p,key)=>({key,host:p.host,target:p.target.split("/")[0],protocol:p.target.split("/")[1]})) : [{key:0,host:"",target:"",protocol:"tcp"}]);
  return <>
    {items.map(({key,host,target,protocol})=><div key={key} className="grid grid-cols-[1fr_1fr_90px_auto] items-end gap-2 [&_input]:w-full [&_label]:min-w-0">
      <label>Host port<input type="number" name="host" min="1" max="65535" defaultValue={host} placeholder="18082"/></label>
      <label>Container port<input type="number" name="target" min="1" max="65535" defaultValue={target} placeholder="8000"/></label>
      <label>Protocol<select className="h-9 rounded border border-edge bg-panel" name="protocol" defaultValue={protocol}><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
      <button type="button" className="plain h-9" aria-label="Remove mapping" onClick={()=>setItems(items.filter(i=>i.key!==key))}>×</button>
    </div>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="plain text-mint" disabled={items.length>=32}
        onClick={()=>setItems([...items,{key:next.current++,host:"",target:"",protocol:"tcp"}])}>+ Add port</button>
      {source?.ports.map((p,i)=>{
        const [target,protocol]=p.target.split("/");
        if(!["tcp","udp"].includes(protocol)) return null;
        return <button key={i} type="button" className="plain text-mint" disabled={items.length>=32} onClick={e=>{
          const used=new Set([...rows.flatMap(r=>r.ports.map(x=>Number(x.host))),...new FormData(e.currentTarget.form!).getAll("host").map(Number)]);
          let host=Math.max(1024,Number(p.host)+1);
          while(used.has(host)) host++;
          setItems([...items,{key:next.current++,host:host<=65535?String(host):"",target,protocol}]);
        }}>+ Map {p.target}</button>
      })}
    </div>
  </>;
}

export function ExtraFields({settings}:{settings?:Settings}){
  const h=settings?.probe;
  return <details className="rounded-xl border border-edge p-3" open={!!settings}>
    <summary className="cursor-pointer text-mint">Health check, labels and host directories</summary>
    <label className="mt-3">Health command inside container
      <input name="probe" defaultValue={h?.command} placeholder="Leave blank for image default"/>
    </label>
    <div className="my-3 grid grid-cols-2 gap-2 [&_input]:w-full [&_label]:min-w-0">
      {(["interval","timeout","retries","grace"] as const).map((key,i)=><label key={key}>
        {["Interval (s)","Timeout (s)","Retries","Start period (s)"][i]}
        <input type="number" name={key==="retries"?"healthRetries":key} min={key==="grace"?0:1} max={key==="retries"?65535:86400} defaultValue={h?.[key]??[30,5,3,0][i]}/>
      </label>)}
    </div>
    <label>Labels · one key=value per line
      <textarea className="py-2 font-mono" name="labels" defaultValue={settings?.labels?.join("\n")} placeholder="team=backend"/>
    </label>
    <label className="mt-3">Host directories · one per line
      <textarea className="py-2 font-mono" name="binds" placeholder="/home/me/project:/app:ro"/>
    </label>
    <small className="text-soft">Use absolute paths such as C:\Projects\app:/app on Windows. Mounts default to read-only. Append :rw to allow writes. Share only trusted directories with trusted images.</small>
  </details>;
}
