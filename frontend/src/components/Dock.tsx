import { useEffect, useRef, useState } from "react";
import { commandError } from "../ipc/errors";
import { example, fixtureService } from "../demo/requests";
import { demo, runtimeClient, engine, type Container } from "../inventory";
import { Select } from "./Select";

type Props = { row: Container; visible: boolean; offline: boolean; open: number };

export function Dock({ row, visible, offline, open }: Props) {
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
    if (open) search.current?.focus();
  }, [open]);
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
    let pending = false;
    const client = runtimeClient(owner);
    async function load() {
      if (!active || pending || document.hidden) return;
      window.clearTimeout(timer);
      pending = true;
      setLoading(true);
      try {
        const next = await client.recentLogs(row.id);
        if (!active) return;
        setLogs(next);
        setError("");
      } catch (err) {
        if (active) setError(commandError(err).message);
      } finally {
        pending = false;
        if (active) {
          setLoading(false);
          if (follow && running) timer = window.setTimeout(load, 2000);
        }
      }
    }
    void load();
    if (follow && running) document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [row.id, owner, running, visible, offline, revision, follow]);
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
    <div className="panel-bar h-auto! min-h-14 overflow-x-auto py-2 whitespace-nowrap">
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
      {filtered.length} / {logs.length} lines · latest 200 · UTC
      <span role="status" className="ml-auto">{message || (offline ? "Offline" : demo ? "Demo" : error ? "Refresh failed" : !running ? "Snapshot" : follow ? "Following every 2 s" : "Paused")}</span>
      <button className="plain text-mint" onClick={() => { pin.current = true; if (output.current) output.current.scrollTop = output.current.scrollHeight; }}>Latest ↓</button>
    </footer>
  </section>;
}
