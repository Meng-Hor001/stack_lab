import {useState} from "react";
import {desktop,exportCollection,type Container,type HistoryEntry} from "../inventory";
import {timeline} from "../domain/diagnostics";
import {commandError} from "../ipc/errors";
import {useWorkspaces} from "../state/Workspaces";
import {useRequestHistory} from "../state/useRequestHistory";
import {Select} from "./Select";

export function EventTimeline({row,events}:{row:Container;events:HistoryEntry[]}) {
  const {current}=useWorkspaces();
  const history=useRequestHistory(current?.id);
  const [filter,select]=useState("");
  const [message,report]=useState("");
  const [busy,wait]=useState(false);
  const saved=history.timelines.find(t=>t.engine===row.runtime?.engine && t.container===row.id);
  const merged=[...events,...(saved?.events??[]).filter(e=>!events.some(r=>r.time===e.time && r.action===e.action))].sort((a,b)=>b.time-a.time);
  const {requests,report:preview}=timeline(row,merged,history.entries,filter===""?undefined:history.entries[Number(filter)]);
  async function download() {
    wait(true); report("");
    try {
      const data=JSON.stringify(preview,null,2);
      if (desktop) await exportCollection(data);
      else {
        const a=document.createElement("a");
        a.download="stacklab-diagnostics.json";
        a.href=URL.createObjectURL(new Blob([data],{type:"application/json"}));
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      }
      report("Export complete");
    } catch(e) {
      const f=commandError(e);
      if(f.code!=="cancelled") report(f.message);
    } finally {wait(false);}
  }
  return <>
    <strong>{row.name}</strong>
    <p>Observed networks · {row.networks.join(", ") || "None reported"}</p>
    <label className="field">Time window
      <Select aria-label="Event time window" value={filter} onChange={e=>select(e.target.value)}>
        <option value="">All retained entries</option>
        {requests.map(r=><option key={history.entries.indexOf(r)} value={history.entries.indexOf(r)}>
          {new Date(r.start).toLocaleString()} · {r.method} {r.status} ±1s</option>)}
      </Select>
    </label>
    <p>{preview.correlation}</p>
    {desktop && row.runtime && <div>
      <button type="button" className="btn" disabled={!current || !history.enabled || !events.length || busy}
        onClick={async()=>{if(!row.runtime)return;wait(true);try {await history.apply({kind:"events",container:row.id,engine:row.runtime.engine,events});}finally{wait(false);}}}>Save lifecycle events</button>
      <small> {saved?.events.length??0} saved for this container. Keep up to 100 events for each of 20 containers.</small>
    </div>}
    {history.error && <p role="alert">{history.error}</p>}
    <div className="event-list">
      {!preview.entries.length && <p>No retained events in this window.</p>}
      {preview.entries.map((e,i)=><div key={i}><time title={new Date(e.at).toISOString()}>{new Date(e.at).toLocaleString()}</time>
        <span>{e.kind==="lifecycle"?e.action:e.method+" "+e.status+" · "+e.ms+" ms"}</span></div>)}
    </div>
    <details><summary>Preview sanitized JSON</summary><pre className="settings-preview">{JSON.stringify(preview,null,2)}</pre></details>
    <button className="btn" type="button" disabled={busy} onClick={()=>void download()}>Export timeline</button>
    <small role="status">{message}</small>
  </>;
}
