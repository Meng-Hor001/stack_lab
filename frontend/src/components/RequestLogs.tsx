import { useEffect, useState, type ReactNode } from "react";
import { demo, requestLogs } from "../inventory";
import { matchesRequestId } from "../domain/requests";
import type { Link } from "../domain/serviceLink";
import { commandError } from "../ipc/errors";
import { ApiPanes } from "./ApiPanes";

export type Evidence = {link:Link; name:string; start:number; end:number; requestId?:string; simulated?:string};

export function RequestLogs({evidence,children}:{evidence?:Evidence; children:ReactNode}) {
  if (!evidence) return children;
  return <ApiPanes stacked={false} label="Resize response and logs" request={children}
    response={<WindowLogs evidence={evidence}/>}/>;
}

function WindowLogs({evidence}:{evidence:Evidence}) {
  const {link,start,end,name,simulated} = evidence;
  const [exact,onlyExact] = useState(false);
  const [margin,setMargin] = useState(1);
  const [version,reload] = useState(0);
  const [lines,setLines] = useState<string[]>();
  const [error,fail] = useState("");
  const [query,search] = useState("");
  const [stream,filter] = useState("");
  const [notice,report] = useState("");
  useEffect(() => {
    let live = true;
    setLines(undefined);
    fail("");
    report("");
    if (demo) { setLines(simulated ? [simulated] : []); return; }
    async function read() {
      try {
        const next = await requestLogs(link,start,end,margin);
        if (live) {fail("");setLines(next); }
      } catch (e) {
        if (live) fail("Logs unavailable. " + commandError(e).message);
      }
    }
    // Read immediately and once more when the trailing margin has elapsed.
    void read().then(() => {
      if (!live) return;
      const delay = end + margin*1000 - Date.now();
      if (delay > 0 && delay <= 30000) timer = window.setTimeout(read, delay + 100);
    });
    let timer:number | undefined;
    return () => { live = false; window.clearTimeout(timer); };
  },[link,start,end,margin,version,simulated]);
  const matches=lines?.filter(line=>matchesRequestId(line,evidence.requestId)) ?? [];
  const useMatches=exact && matches.length>0;
  const visible = (useMatches ? matches : lines)?.filter(line => (!stream || line.endsWith("["+stream+"]")) &&
    line.toLowerCase().includes(query.toLowerCase()));
  async function copy() {
    try { await navigator.clipboard.writeText(visible!.join("\n")); report("Copied"); }
    catch { report("Copy failed"); }
  }
  return <section className="request-logs" aria-label="Container logs">
    <div className="api-bar"><h2>Container logs</h2><span className="truncate" title={link.container}>{name}</span></div>
    <div className="log-controls">
      <strong className="text-mint">{demo ? "Simulated · " : ""}{useMatches ? "ID match" : "Approximate"}</strong>
      {evidence.requestId && <button className="plain" title={evidence.requestId}
        disabled={!matches.length} aria-pressed={useMatches} onClick={()=>onlyExact(!useMatches)}>
        {useMatches ? "Show time window" : matches.length+" ID matches"}
      </button>}
      <select aria-label="Log time margin" value={margin} onChange={e=>setMargin(Number(e.target.value))}>
        {[1,5,30].map(n=><option key={n} value={n}>±{n}s</option>)}
      </select>
      <button className="plain" onClick={()=>reload(v=>v+1)}>Refresh</button>
      <time title={new Date(start).toISOString()}>{new Date(start).toISOString().slice(11,23)} – {new Date(end).toISOString().slice(11,23)} UTC</time>
      <input aria-label="Search logs" placeholder="Search logs" value={query} onChange={e=>search(e.target.value)}/>
      <select aria-label="Filter stream" value={stream} onChange={e=>filter(e.target.value)}>
        <option value="">All streams</option><option>stdout</option><option>stderr</option>
      </select>
      <button className="plain" disabled={!visible?.length} onClick={copy}>Copy</button>
      <span role="status">{notice}</span>
    </div>
    {error ? <p role="alert">{error}</p> : !lines ? <p role="status">Reading logs…</p> :
      !visible?.length ? <p>{lines.length ? "No matching lines" : "No lines in this window"}</p> :
      <pre>{visible.join("\n")}</pre>}
    {lines?.length === 200 && <small>Showing the latest 200 lines. Earlier lines may be missing.</small>}
  </section>;
}
