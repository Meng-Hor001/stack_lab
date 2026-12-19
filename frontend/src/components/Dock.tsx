import {logBuffer} from "../domain/logBuffer";
import { TerminalIcon } from "./TerminalIcon";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { commandError } from "../ipc/errors";
import { example, fixtureService } from "../demo/requests";
import { demo, desktop, runtimeClient, engine, type Container } from "../inventory";
import { Select } from "./Select";

type Props = { row: Container; visible: boolean; offline: boolean; open: number };

const ShellPane = lazy(() => import("./ShellPane"));
type Tab = { key: number; shell: "sh" | "bash" };

function TerminalBar({ hint, onClick, count = 0 }: {
  hint: string; onClick?: () => void; count?: number;
}) {
  return <div className="terminal-bar" aria-label="Container tools" role="group">
    <small className="truncate text-soft">{hint}</small>
    <button className="shrink-0" disabled={!onClick} onClick={onClick}>
      <TerminalIcon/>Terminal{count > 0 && <small>{count}</small>}
    </button>
  </div>;
}

export function Dock(props: Omit<Props, "row"> & { row: Container | null }) {
  const {row, visible, offline, open} = props;
  const enabled = desktop && (row === null || (!offline && row.state === "running" && row.runtime && row.started));
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, activate] = useState(0);
  const [shell, choose] = useState<Tab["shell"]>("sh");
  const next = useRef(1);
  const lastTab = useRef(0);
  const previousOpen = useRef(open);
  const [showLogs, setShowLogs] = useState(false);
  function add() {
    if (!enabled || tabs.length >= 4) return;
    const key = next.current++;
    setTabs([...tabs, {key, shell}]);
    activate(key);
  }
  function connect() {
    if (tabs.length) activate(current || lastTab.current || tabs[tabs.length - 1].key);
    else add();
  }
  function minimize() {
    if (current) lastTab.current = current;
    setShowLogs(false);
    activate(0);
  }
  function closeAll() {
    setTabs([]);
    lastTab.current = 0;
    activate(0);
    setShowLogs(false);
  }
  function close(key: number) {
    const remaining = tabs.filter(tab => tab.key !== key);
    setTabs(remaining);
    if (!remaining.length) minimize();
    else if (current === key) activate(remaining[remaining.length - 1].key);
  }
  useEffect(() => {
    if (open && open !== previousOpen.current) {
      minimize();
      setShowLogs(true);
    }
    previousOpen.current = open;
  }, [open]);
  const hint = !desktop ? "Terminal requires the desktop app" : !row ? "Local shell · runs on this computer" : offline ? "Reconnect the runtime first" :
    row.state !== "running" ? "Start the container to open a terminal" :
    !enabled ? "Refresh to verify the running container" : "Open container terminal";
  return <>
    {!current && !showLogs && <TerminalBar hint={enabled && row ? row.name : hint}
      onClick={enabled ? connect : undefined} count={tabs.length}/>}
    {!current && showLogs && row && <Logs key={JSON.stringify([row.runtime?.engine,row.runtime?.connection?.generation,row.id,row.started])} {...props} row={row} close={minimize} terminal={enabled ? connect : undefined}/>}
    {tabs.length > 0 && <section aria-label={row ? "Container terminal" : "Local terminal"} hidden={!current}
      className="shell-dock">
      <div className="shell-tabs">
        <span className="text-mint"><TerminalIcon/>{row ? "Container terminal" : "Local terminal"}</span>
        {tabs.map(tab => <div key={tab.key} className="shell-tab" data-active={tab.key === current}>
          <button className="plain" aria-pressed={tab.key === current} onClick={() => activate(tab.key)}>
            {row ? tab.shell : "Local"} {tab.key}
          </button>
          <button className="plain" aria-label={"Close terminal " + tab.key} onClick={() => close(tab.key)}>×</button>
        </div>)}
        <button className="plain" aria-label="New terminal" title="New terminal" disabled={tabs.length >= 4} onClick={add}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M8 2.5v11M2.5 8h11"/>
          </svg>
        </button>
        <div className="ml-auto flex items-center gap-1">
          {row && <Select aria-label="Shell for new terminal" value={shell} onChange={e => choose(e.target.value as Tab["shell"])}>
            <option value="sh">/bin/sh</option><option value="bash">/bin/bash</option>
          </Select>}
          <button className="plain" aria-label="Close all terminals" title="Close all terminals" onClick={closeAll}>×</button>
        </div>
      </div>
      {tabs.map(tab => <Suspense key={tab.key} fallback={<p>Loading terminal…</p>}>
        <ShellPane row={row} shell={tab.shell} active={current === tab.key && visible}/>
      </Suspense>)}
    </section>}
  </>;
}

// Serialize openings so a delayed response cannot replace a newer subscription.
let opening = Promise.resolve();
function Logs({ row, visible, offline, open, close, terminal }: Props & { close: () => void; terminal?: () => void }) {
  const [skipped,skip] = useState(0);
  const [ended,end] = useState(false);
  const [logs, setLogs] = useState<string[]>(demo && fixtureService(row) ? example : []);
  const [filter, setFilter] = useState("");
  const [stream, setStream] = useState("");
  const [follow, setFollow] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!demo);
  const [revision, refresh] = useState(0);
  const manual = useRef(0);
  const pin = useRef(true);
  const output = useRef<HTMLPreElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const owner = row.runtime?.engine ?? engine;
  const running = row.state === "running";
  const query = filter.trim().toLowerCase();
  const filtered = logs.filter(line => (!stream || line.endsWith("[" + stream + "]")) &&
    line.toLowerCase().includes(query));

  useEffect(() => {
    if (open && visible) search.current?.focus();
  }, [open, visible]);
  useEffect(() => {
    if (pin.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [logs, filter, stream, wrap, visible]);
  useEffect(() => {
    if (!visible || offline || demo) return;
    if (!follow && revision === manual.current) {
      setLoading(false);
      return;
    }
    manual.current = revision;
    let active = true;
    let timer: number | undefined;
    const client = runtimeClient(owner);
    const append=logBuffer();
    let token="";
    const closeStream=()=>{ if (token) void client.readLogs(token,true).catch(()=>{}); token=""; };
    function failed(err:unknown) {
      closeStream();
      if (active) {setError(commandError(err).message);setLoading(false);}
    }
    async function read() {
      if (!active || !token) return;
      try {
        const batch=await client.readLogs(token);
        if (!active) return;
        if (batch.lines.length || batch.dropped) {
          const next=append(batch.lines,batch.dropped);
          setLogs(next.lines);
          skip(next.skipped);
        }
        setLoading(false);
        if (batch.ended) {token="";end(true);}
        else timer=window.setTimeout(read,250);
      } catch(e) {failed(e);}
    }
    setLoading(true);
    setError("");
    end(false);
    if (follow && running && row.runtime?.connection?.generation) {
      const server=row.runtime.server, generation=row.runtime.connection.generation;
      opening=opening.then(async()=>{
        if (!active) return;
        token=await client.followLogs(row.id,server,generation);
        if (!active) {closeStream();return;}
        setLogs([]);
        skip(0);
        void read();
      }).catch(failed);
    } else {
      void client.recentLogs(row.id).then(lines=>{
        if (active) {setLogs(lines);skip(0);setLoading(false);}
      }).catch(failed);
    }
    return () => {
      active = false;
      window.clearTimeout(timer);
      closeStream();
    };
  }, [row.id, row.runtime?.server, row.runtime?.connection?.generation, owner, running, visible, offline, revision, follow]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 2000);
    return () => window.clearTimeout(timer);
  }, [message]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(filtered.join("\n"));
      setMessage("Copied");
    } catch { setMessage("Clipboard unavailable"); }
  }
  return <section className="flex min-h-0 min-w-0 flex-col border-t border-edge bg-field">
    <div className="panel-bar h-auto! px-4! min-h-14 overflow-x-auto py-2 whitespace-nowrap">
      <h2>Recent logs</h2>
      <code className="max-w-48 shrink-0 truncate max-[1080px]:hidden">{row.name}</code>
      <input ref={search} className="ml-auto min-w-32 flex-1 max-w-80" type="search"
        aria-label="Filter log lines" placeholder="Search logs" value={filter} onChange={e => setFilter(e.target.value)}/>
      {!demo && <Select aria-label="Log stream" value={stream} onChange={e => setStream(e.target.value)}>
        <option value="">All streams</option><option value="stdout">stdout</option><option value="stderr">stderr</option>
      </Select>}
      <button aria-pressed={wrap} className="aria-pressed:text-mint" onClick={() => setWrap(!wrap)}>Wrap</button>
      <button disabled={!filtered.length} onClick={copy}>Copy</button>
      {!demo && running && <button disabled={offline} onClick={() => setFollow(!follow)}>{follow ? "Pause" : "Resume"}</button>}
      {!demo && <button disabled={offline || loading} onClick={() => refresh(n => n+1)}>Refresh</button>}
      <button className="plain" aria-label="Close logs" onClick={close}>×</button>
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <pre ref={output} tabIndex={0} aria-label="Container log lines"
      onScroll={e => { const el = e.currentTarget; pin.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
      className={"min-h-0 flex-1 overflow-auto px-5 py-3 text-sm leading-6 " + (wrap ? "whitespace-pre-wrap wrap-anywhere" : "whitespace-pre")}>
      {!filtered.length && !error && (logs.length ? "No matching lines" : offline ? "Runtime unavailable" : loading ? "Loading logs…" : "No recent logs.")}
      {filtered.map((line,i) => {
        const timestamp = line.match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z /)?.[0];
        return <div key={i} className={line.endsWith("[stderr]") ? "text-amber-300" : ""}>
          {timestamp && <time title={timestamp} className="mr-4 text-muted">{timestamp.slice(11,23)}</time>}
          {line.slice(timestamp?.length ?? 0)}
        </div>;
      })}
    </pre>
    <footer className="flex shrink-0 items-center gap-4 border-t border-line py-1! text-sm">
      {filtered.length} / {logs.length} lines · UTC {skipped>0 && <span className="text-amber-300">{skipped} dropped or expired</span>}
      <span role="status" className="ml-auto">{message || (offline ? "Offline" : demo ? "Demo" : error ? "Refresh failed" : !running ? "Snapshot" : ended ? "Stream ended" : follow ? "Following" : "Paused")}</span>
      <button className="plain text-mint" onClick={() => { pin.current = true; if (output.current) output.current.scrollTop = output.current.scrollHeight; }}>Latest ↓</button>
      <button className="plain text-mint" disabled={!terminal} onClick={terminal}><TerminalIcon/>Terminal</button>
    </footer>
  </section>;
}
