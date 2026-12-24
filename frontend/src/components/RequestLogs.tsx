import { LogExport, LogLevel } from "./LogTools";
import { useEffect, useState, type ReactNode } from "react";
import { demo, requestLogs } from "../inventory";
import { correlate, filterLogs } from "../domain/logs";
import type { Link } from "../domain/serviceLink";
import { commandError } from "../ipc/errors";
import { ApiPanes } from "./ApiPanes";
import { Icon } from "./Icon";
import { LogLine } from "./LogLine";
import { Select } from "./Select";

export type Evidence = {link:Link; name:string; start:number; end:number; requestId?:string; simulated?:string};

export function RequestLogs({evidence,children,tracing,trace}:{evidence?:Evidence; children:ReactNode; tracing?:boolean; trace?:()=>void}) {
  if (!evidence) return children;
  return <ApiPanes stacked initial={70} most={85} label="Resize response and logs" request={children}
    response={<WindowLogs evidence={evidence} tracing={tracing} trace={trace}/>}/>;
}

function WindowLogs({evidence,tracing,trace:enable}:{evidence:Evidence; tracing?:boolean; trace?:()=>void}) {
  const {link,start,end,name,simulated} = evidence;
  const [windowOnly,showWindow] = useState(false);
  const [level,setLevel] = useState("");
  const [margin,setMargin] = useState(1);
  const [version,reload] = useState(0);
  const [lines,setLines] = useState<string[]>();
  const [error,fail] = useState("");
  const [query,search] = useState("");
  const [stream,filter] = useState("");
  const [notice,report] = useState("");
  const [open,expand] = useState(false);
  useEffect(() => {
    let live = true;
    setLines(undefined);
    fail("");
    report("");
    if (demo) { setLines(simulated ? simulated.split("\n") : []); return; }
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
  const trace = correlate(lines ?? [],evidence.requestId,windowOnly);
  const visible = filterLogs(trace.lines,query,stream,level);
  const scope = trace.exact ? "Request ID match" : "Approximate time window";
  async function copy() {
    try { await navigator.clipboard.writeText(visible.join("\n")); report("Copied"); }
    catch { report("Copy failed"); }
  }
  return <section className="request-logs" aria-label="Container logs">
    <div className="log-title"><h3 title={name + " " + link.container}>Logs from {name}</h3>
      <button className="link" aria-expanded={open} onClick={()=>expand(!open)}>{open ? "Hide filters" : "Filter"}</button></div>
    {lines && !error && <p className="log-match" data-exact={trace.exact}>
      {trace.exact ? <><Icon name="check" size={14}/>{trace.count === 1 ? "This line was" : "These lines were"} written by your request</> :
        !lines.length ? "The container wrote nothing at that moment" :
        <>Lines from the same moment. {evidence.requestId && !trace.count ? "This service does not log the request ID, so some may belong to other requests." :
          "Some may belong to other requests."}
          {!evidence.requestId && enable && (tracing ? <b>Send again to match exactly.</b> :
            <button className="link" title="Adds an X-Request-ID header. Works when the service writes that ID to its logs." onClick={enable}>Match my request exactly</button>)}</>}
    </p>}
    <div className="log-controls" hidden={!open}>
      <strong>{demo ? "Simulated, " : ""}{scope}</strong>
      {evidence.requestId && <button className="btn ghost small" title={evidence.requestId}
        disabled={!trace.count} aria-pressed={trace.exact} onClick={()=>showWindow(trace.exact)}>
        {trace.exact ? "Show time window" : trace.count+(trace.count===1 ? " ID match" : " ID matches")}
      </button>}
      <Select aria-label="Log time margin" value={margin} onChange={e=>setMargin(Number(e.target.value))}>
        {[1,5,30].map(n=><option key={n} value={n}>{"±"+n+" s"}</option>)}
      </Select>
      <Select aria-label="Filter stream" value={stream} onChange={e=>filter(e.target.value)}>
        <option value="">All streams</option><option>stdout</option><option>stderr</option>
      </Select>
      <LogLevel level={level} change={setLevel}/>
      <input aria-label="Search logs" placeholder="Search logs" value={query} onChange={e=>search(e.target.value)}/>
      <button className="btn ghost small" onClick={()=>reload(v=>v+1)}>Refresh</button>
      <button className="btn ghost small" disabled={!visible.length} onClick={copy}>Copy</button>
      <LogExport lines={visible} scope={name+" · "+scope}/>
      <span role="status">{notice} {visible.length} of {trace.lines.length} lines</span>
      {evidence.requestId && <code className="trace-id">X-Request-ID {evidence.requestId}</code>}
      <time title={new Date(start).toISOString()}>{name}, {new Date(start).toISOString().slice(11,23)} to {new Date(end).toISOString().slice(11,23)} UTC</time>
    </div>
    {error ? <p role="alert">{error}</p> : !lines ? <p role="status">Reading logs…</p> :
      !visible.length ? lines.length > 0 && <p>No lines match your filter</p> :
      <pre tabIndex={0}>{visible.map((line,i)=><LogLine key={i} line={line}/>)}</pre>}
    {lines?.length === 200 && <small>Showing the latest 200 lines. Earlier lines may be missing.</small>}
  </section>;
}
