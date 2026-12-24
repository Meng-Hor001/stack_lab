import { filterLogs } from "../domain/logs";
import { LogExport, LogLevel } from "./LogTools";
import {logBuffer} from "../domain/logBuffer";
import { Icon } from "./Icon";
import { LogLine } from "./LogLine";
import { PageState } from "./PageState";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { commandError } from "../ipc/errors";
import { example, fixtureService } from "../demo/requests";
import { demo, desktop, runtimeClient, engine, type Container } from "../inventory";
import { Select } from "./Select";
import { TAB_LIMIT, freeNumber, type TabShortcut } from "../ipc/terminal";

type Props = { row: Container; visible: boolean; offline: boolean; open: number; shell?: number; summary?: string; metrics?: () => void; start?: () => void };

const ShellPane = lazy(() => import("./ShellPane"));
type Tab = { key: number; shell: "sh" | "bash"; number: number; name: string };

function tone(status = "Connecting…") {
  return status === "Connected" ? "live" : status === "Connecting…" ? "wait" : "ended";
}

function TerminalBar({ hint, title, onClick, count = 0, place }: {
  hint: string; title: string; onClick?: () => void; count?: number; place?: string;
}) {
  return <div className="terminal-bar" aria-label="Container tools" role="group">
    <small>{hint}</small>
    {place ? <span className="dot">{place}</span> : <button className="link" title={title} disabled={!onClick} onClick={onClick}>
      <Icon name="ssh" size={16}/>Terminal{count > 0 && <small>{count}</small>}</button>}
  </div>;
}

export function Dock(props: Omit<Props, "row"> & { row: Container | null; place?: string }) {
  const {row, visible, offline, open, summary = "", place, start} = props;
  const [blocked, block] = useState(false);
  const enabled = desktop && (row === null || (!offline && row.state === "running" && row.runtime && row.started));
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, activate] = useState(0);
  const [shell, choose] = useState<Tab["shell"]>("sh");
  const next = useRef(1);
  const lastTab = useRef(0);
  const previousOpen = useRef(open);
  const previousShell = useRef(props.shell);
  const [showLogs, setShowLogs] = useState(false);
  const [states, setStates] = useState<Record<number, string>>({});
  const [renaming, rename] = useState(0);
  const label = (tab: Tab) => tab.name || (row ? tab.shell : "Local") + " " + tab.number;
  function add() {
    if (!enabled || tabs.length >= TAB_LIMIT) return;
    const key = next.current++;
    setTabs([...tabs, {key, shell, number: freeNumber(tabs.map(t => t.number)), name: ""}]);
    activate(key);
  }
  function cycle(step: number) {
    const i = tabs.findIndex(tab => tab.key === current);
    if (i >= 0 && tabs.length > 1) activate(tabs[(i + step + tabs.length) % tabs.length].key);
  }
  function shortcut(command: TabShortcut, key: number) {
    if (command === "new") add();
    else if (command === "close") close(key);
    else cycle(command === "next" ? 1 : -1);
  }
  function saveName(key: number, value: string) {
    rename(0);
    setTabs(list => list.map(tab => {
      if (tab.key !== key) return tab;
      const name = value.trim().slice(0, 32);
      return {...tab, name: name === label({...tab, name: ""}) ? "" : name};
    }));
  }
  function connect() {
    if (!enabled) { setShowLogs(false); block(true); return; }
    if (tabs.length) activate(current || lastTab.current || tabs[tabs.length - 1].key);
    else add();
  }
  function minimize() {
    block(false);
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
  useEffect(() => {
    if (props.shell && props.shell !== previousShell.current) connect();
    previousShell.current = props.shell;
  }, [props.shell]);
  const stopped = !!row && row.state !== "running";
  const hint = !desktop ? "Terminal requires the desktop app" : !row ? "Opens a shell on this computer" : offline ? "Reconnect the runtime first" :
    stopped ? "Start the container to open a terminal" : !enabled ? "Refresh to verify the running container" : "Open container terminal";
  return <>
    {!current && !showLogs && !blocked && <TerminalBar hint={summary} title={hint} place={place}
      onClick={enabled || row ? connect : undefined} count={tabs.length}/>}
    {!current && blocked && row && <section className="dock" aria-label="Container terminal">
      <div className="dock-head"><Icon name="ssh" size={16}/><h2>Container terminal</h2><code>{row.name}</code><div className="spacer"/>
        <Select aria-label="Shell for new terminal" value={shell} onChange={e => choose(e.target.value as Tab["shell"])}>
          <option value="sh">/bin/sh</option><option value="bash">/bin/bash</option></Select>
        <button className="icon-btn" aria-label="Close terminal" onClick={minimize}><Icon name="close" size={16}/></button></div>
      <PageState icon="ssh" title={stopped ? "Container stopped" : "Shell unavailable"} actions={stopped ?
        <button className="btn primary" disabled={offline || !start} onClick={start}>Start container</button> :
        <button className="btn" onClick={() => { block(false); setShowLogs(true); }}>View logs</button>}>
        {stopped ? "Start " + row.name + " before opening a shell." : hint + "."}</PageState>
      <div className="dock-foot"><span>Runs inside the container with its configured permissions</span><span>Ctrl Shift C to copy</span></div>
    </section>}
    {!current && showLogs && row && <Logs key={JSON.stringify([row.runtime?.engine,row.runtime?.connection?.generation,row.id,row.started])} {...props} row={row} close={minimize} terminal={connect}/>}
    {tabs.length > 0 && <section aria-label={row ? "Container terminal" : "Local terminal"} hidden={!current}
      className="dock shell-dock">
      <div className="dock-head">
        <Icon name="ssh" size={16}/><h2>{row ? "Container terminal" : "Local terminal"}</h2>{row && <code>{row.name}</code>}
        <div className="shell-tabs" role="tablist" aria-label="Terminal tabs">
          {tabs.map(tab => <div key={tab.key} className="shell-tab" data-active={tab.key === current}>
            {renaming === tab.key ? <input className="shell-tab-name" aria-label="Terminal name" maxLength={32} autoFocus
              defaultValue={label(tab)} onFocus={e => e.currentTarget.select()} onBlur={e => saveName(tab.key, e.currentTarget.value)}
              onKeyDown={e => {
                if (e.key === "Escape") e.currentTarget.value = label(tab);
                if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
              }}/> :
            <button role="tab" aria-selected={tab.key === current} title={label(tab) + " · " + (states[tab.key] ?? "Connecting…") + "\nDouble-click to rename, middle-click to close"}
              onClick={() => activate(tab.key)} onDoubleClick={() => rename(tab.key)}
              onAuxClick={e => { if (e.button === 1) close(tab.key); }}>
              <i className="shell-tab-dot" data-tone={tone(states[tab.key])}/>{label(tab)}
            </button>}
            <button aria-label={"Close " + label(tab)} title="Close terminal (Ctrl+Shift+W)" onClick={() => close(tab.key)}><Icon name="close" size={12}/></button>
          </div>)}
        </div>
        <button className="icon-btn" aria-label="New terminal" disabled={!enabled || tabs.length >= TAB_LIMIT} onClick={add}
          title={tabs.length >= TAB_LIMIT ? "Up to " + TAB_LIMIT + " terminals per panel" : "New terminal (Ctrl+Shift+T)"}><Icon name="plus" size={16}/></button>
        <div className="spacer"/>
        {row && <Select aria-label="Shell for new terminal" value={shell} onChange={e => choose(e.target.value as Tab["shell"])}>
          <option value="sh">/bin/sh</option><option value="bash">/bin/bash</option>
        </Select>}
        <button className="icon-btn" aria-label="Hide terminal" title="Hide (shells keep running)" onClick={minimize}><Icon name="chevronDown" size={16}/></button>
        <button className="icon-btn" aria-label="Close all terminals" title="Close all terminals" onClick={closeAll}><Icon name="close" size={16}/></button>
      </div>
      {tabs.map(tab => <Suspense key={tab.key} fallback={<p>Loading terminal…</p>}>
        <ShellPane row={row} shell={tab.shell} active={current === tab.key && visible}
          onShortcut={command => shortcut(command, tab.key)}
          onStatus={status => setStates(all => all[tab.key] === status ? all : {...all, [tab.key]: status})}/>
      </Suspense>)}
    </section>}
  </>;
}

// Serialize openings so a delayed response cannot replace a newer subscription.
let opening = Promise.resolve();
function Logs({ row, visible, offline, open, close, terminal, metrics }: Props & { close: () => void; terminal?: () => void }) {
  const [skipped,skip] = useState(0);
  const [ended,end] = useState(false);
  const [logs, setLogs] = useState<string[]>(demo && fixtureService(row) ? example : []);
  const [filter, setFilter] = useState("");
  const [stream, setStream] = useState("");
  const [follow, setFollow] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [pausedAt, stamp] = useState("");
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
  const [level,setLevel] = useState("");
  const filtered = filterLogs(logs,filter,stream,level);

  useEffect(() => {
    if (open && visible) search.current?.focus();
  }, [open, visible]);
  useEffect(() => {
    if (pin.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [logs, filter, stream, level, wrap, visible]);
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
  const state = message || (offline ? "Offline" : error ? "Refresh failed" : !running ? "Snapshot" : ended ? "Stream ended" : follow ? "Following" : "Paused at " + pausedAt);
  return <section className="dock">
    <div className="dock-head">
      <h2>Recent logs</h2><code>{row.name}</code><div className="spacer"/>
      <label className="search-field"><Icon name="search" size={16}/><input ref={search} type="search"
        aria-label="Filter log lines" placeholder="Search logs" value={filter} onChange={e => setFilter(e.target.value)}/></label>
      <Select aria-label="Log stream" value={stream} disabled={demo} onChange={e => setStream(e.target.value)}>
        <option value="">All streams</option><option value="stdout">stdout</option><option value="stderr">stderr</option>
      </Select>
      <LogLevel level={level} change={setLevel}/>
      <button className="btn ghost" aria-pressed={wrap} title={wrap ? "Show each line on one row" : "Wrap long lines"} onClick={() => setWrap(!wrap)}>Wrap</button>
      <button className="btn ghost" disabled={!filtered.length} onClick={copy}>Copy</button>
      <LogExport lines={filtered} scope={row.name + (skipped ? " · "+skipped+" dropped or expired" : "")}/>
      {running && <button className="btn ghost" data-resume={!follow} disabled={offline} onClick={() => {
        if (follow) stamp(new Date().toISOString().slice(11,19));
        setFollow(!follow);
      }}>{follow ? "Pause" : "Resume"}</button>}
      {!demo && (!running || !follow || error || ended) && <button className="btn ghost" disabled={offline || loading} onClick={() => refresh(n => n+1)}>Refresh</button>}
      {running && metrics && <button className="btn ghost" onClick={metrics}>Metrics</button>}
      <button className="icon-btn" aria-label="Close logs" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    {error && <div role="alert" className="banner banner-danger m-3">{error}</div>}
    <pre ref={output} tabIndex={0} aria-label="Container log lines" data-wrap={wrap} className="log-lines"
      onScroll={e => { const el = e.currentTarget; pin.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
      {!filtered.length && !error && (logs.length ? "No matching lines" : offline ? "Runtime unavailable" : loading ? "Loading logs…" : "No recent logs")}
      {filtered.map((line,i) => <LogLine key={i} line={line}/>)}
    </pre>
    <div className="dock-foot">
      <span>{filtered.length} of {logs.length} lines, UTC</span>{skipped>0 && <span className="text-amber">{skipped} dropped or expired</span>}<div className="spacer"/>
      <span role="status" className="dot" data-tone={error ? "danger" : running && !offline && follow && !ended ? "mint" : "amber"}>{state}</span>
      <button className="link" onClick={() => { pin.current = true; if (output.current) output.current.scrollTop = output.current.scrollHeight; }}>Latest</button>
      <button className="link" disabled={!terminal} onClick={terminal}><Icon name="ssh" size={16}/>Terminal</button>
    </div>
  </section>;
}
