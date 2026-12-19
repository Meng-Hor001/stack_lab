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
  const {requests,report:preview}=timeline(row,events,history.entries,filter===""?undefined:history.entries[Number(filter)]);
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
