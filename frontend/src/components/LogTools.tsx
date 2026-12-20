import { useEffect, useMemo, useRef, useState } from "react";
import { logDocument, snapshotLogs } from "../domain/logs";
import { desktop, exportCollection } from "../inventory";
import { commandError } from "../ipc/errors";
import { Select } from "./Select";

export function LogLevel({level,change}:{level:string;change:(value:string)=>void}) {
  return <Select aria-label="Log severity" value={level} onChange={e=>change(e.target.value)}>
    <option value="">All levels</option><option value="error">Errors</option>
    <option value="warn">Warnings</option><option value="info">Info</option>
    <option value="debug">Debug / trace</option><option value="unknown">Unclassified</option>
  </Select>;
}

export function LogExport({lines,scope}:{lines:string[];scope:string}) {
  const [snapshot,set] = useState<(ReturnType<typeof snapshotLogs> & {scope:string})>();
  return <>
    <button className="btn ghost small" disabled={!lines.length} title="Preview filtered logs for export"
      onClick={()=>set({...snapshotLogs(lines),scope})}>Export</button>
    {snapshot && <Preview {...snapshot} close={()=>set(undefined)}/>}
  </>;
}

function Preview({safe,hidden,scope,close}:ReturnType<typeof snapshotLogs> & {scope:string;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [format,select] = useState<"json"|"txt">("txt");
  const [busy,wait] = useState(false);
  const [error,fail] = useState("");
  const {document:payload,preview,tooLarge} = useMemo(()=>logDocument(safe,format),[safe,format]);
  useEffect(()=>{ dialog.current?.showModal(); },[]);
  async function save() {
    wait(true);
    fail("");
    try {
      if (desktop) await exportCollection(payload);
      else {
        const link=document.createElement("a");
        link.href=URL.createObjectURL(new Blob([preview],{type:format==="txt"?"text/plain":"application/json"}));
        link.download="stacklab-logs."+format;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      }
      close();
    } catch (e) {
      const problem=commandError(e);
      if (problem.code!=="cancelled") fail(problem.message);
    } finally { wait(false); }
  }
  return <dialog ref={dialog} className="sheet log-preview" data-wide="true" aria-label="Export logs"
    onCancel={e=>{e.preventDefault();if(!busy) close();}}>
    <div className="sheet-body">
      <h2>Export logs</h2>
      <p>{scope} · {safe.length} filtered lines · {hidden} hidden</p>
      <p>This snapshot masks common credentials and URL queries. Review it for private data before sharing.</p>
      <Select aria-label="Export format" disabled={busy} value={format}
        onChange={e=>select(e.target.value==="json"?"json":"txt")}>
        <option value="txt">Text (.txt)</option><option value="json">JSON (.json)</option>
      </Select>
      {tooLarge ? <p role="alert">This snapshot exceeds 4 MiB. Narrow your filters and try again.</p> :
        <pre tabIndex={0} aria-label="Export preview">{preview}</pre>}
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="sheet-actions">
      <button className="btn" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn primary" disabled={busy || tooLarge} onClick={save}>Save {format.toUpperCase()}</button>
    </div>
  </dialog>;
}
