import { useEffect, useRef, useState } from "react";
import { LogExport } from "../components/LogTools";
import { Icon } from "../components/Icon";
import { PageState } from "../components/PageState";
import type { Notice } from "../components/Toast";
import { loggedRequest, logBars, logMatcher, logTone, mergeLogs, requestId, type LogEntry } from "../domain/logStream";
import { rowKey } from "../domain/runtimes";
import type { Page } from "../domain/resources";
import { publishedServices } from "../domain/serviceLink";
import { demo, desktop, engine, runtimeClient, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import type { Seed } from "../components/RequestEditor";
import "./Logs.css";

/** Each read starts the Docker CLI once per container, so the list is kept short. */
const most = 12, everyMs = 5000, shown = 1000;
const clock = (at: number) => new Date(at).toISOString().slice(11, 19);

export function Logs({ rows, initial, offline, navigate, inspect, send, notify }: {
  rows: Container[]; initial?: string[]; offline: boolean; navigate: (page: Page) => void;
  inspect: (key: string) => void; send: (seed: Seed) => void; notify: (notice: Notice) => void;
}) {
  const [picked, pick] = useState<string[] | undefined>(initial);
  const [read, store] = useState<Map<string, { lines?: string[]; error?: string }>>(new Map());
  const [query, search] = useState("");
  const [pattern, setPattern] = useState(false);
  const [level, setLevel] = useState<"" | "warn" | "error">("");
  const [follow, setFollow] = useState(true);
  const [opened, open] = useState("");
  const output = useRef<HTMLDivElement>(null);
  const pin = useRef(true);
  const known = new Map(rows.map(row => [rowKey(row), row]));
  const chosen = (picked ?? rows.filter(row => row.state === "running" || row.diagnosis).map(rowKey)).filter(key => known.has(key)).slice(0, most);
  const wanted = chosen.join("\n");
  const live = useRef({ known, chosen });
  live.current = { known, chosen };

  useEffect(() => {
    if (!wanted || offline || !(desktop || demo)) return;
    let active = true;
    let timer: number | undefined;
    async function pass() {
      if (!document.hidden) for (const key of live.current.chosen) {
        const row = live.current.known.get(key);
        if (!active) return;
        if (!row) continue;
        try {
          const lines = await runtimeClient(row.runtime?.engine ?? engine).recentLogs(row.id);
          if (active) store(old => new Map(old).set(key, { lines }));
        } catch (reason) {
          const { code, message } = commandError(reason);
          // Another action holds the engine for a moment. The next pass reads it again.
          if (active && code !== "busy") store(old => new Map(old).set(key, { lines: old.get(key)?.lines, error: message }));
        }
      }
      if (active && follow) timer = window.setTimeout(pass, everyMs);
    }
    void pass();
    return () => { active = false; window.clearTimeout(timer); };
  }, [wanted, offline, follow]);

  const all = mergeLogs(chosen.map(key => ({ key, name: known.get(key)!.name, lines: read.get(key)?.lines ?? [] })));
  const match = logMatcher(query, pattern);
  const found = all.filter(entry => (!level || logTone(entry) === level) && (!match || match(entry)));
  const visible = found.slice(-shown);
  const bars = logBars(found);
  const peak = Math.max(1, ...bars.map(bar => bar.count));
  const errors = chosen.filter(key => read.get(key)?.error);
  const loading = chosen.some(key => !read.has(key));
  const newest = visible.at(-1)?.id;
  useEffect(() => { if (pin.current && output.current) output.current.scrollTop = output.current.scrollHeight; }, [newest, visible.length]);

  const projects = new Map<string, Container[]>();
  for (const row of rows) {
    const key = row.compose_project ? JSON.stringify([row.runtime?.engine, row.runtime?.server, row.compose_project]) : rowKey(row);
    projects.set(key, [...projects.get(key) ?? [], row]);
  }
  function choose(keys: string[], on: boolean) {
    const next = on ? [...new Set([...chosen, ...keys])] : chosen.filter(key => !keys.includes(key));
    if (next.length > most) notify({ title: "Up to " + most + " containers at once", detail: "Clear one before adding another", tone: "amber" });
    pick(next.slice(0, most));
  }
  function choice(row: Container, child: boolean) {
    const key = rowKey(row), lines = read.get(key)?.lines;
    return <label key={key} data-child={child}><input type="checkbox" className="sl-check" checked={chosen.includes(key)} onChange={event => choose([key], event.target.checked)}/>
      <i data-tone={row.state === "running" ? "mint" : row.diagnosis ? "danger" : "muted"}/><span title={row.name}>{row.name}</span>
      {lines && chosen.includes(key) && <small>{lines.length}</small>}</label>;
  }
  const services = publishedServices(rows);
  function detail(entry: LogEntry) {
    const id = requestId(entry.message), request = loggedRequest(entry.message);
    const service = request && services.find(item => item.id === entry.key);
    return <div className="logs-detail">
      <code>{entry.line}</code>
      <div>
        {id && <button className="btn small" onClick={() => { search(id); setPattern(false); setLevel(""); }}>Follow this request</button>}
        {request && service && <button className="btn small" onClick={() => send({ method: request.method, url: service.origin + request.path, target: service.target, generation: service.generation })}>Open in API client</button>}
        <button className="btn small" onClick={() => inspect(entry.key)}>Show container</button>
        <button className="btn small" onClick={() => void navigator.clipboard.writeText(entry.line).then(() => notify({ title: "Line copied" }), () => notify({ title: "Clipboard unavailable", tone: "amber" }))}>Copy</button>
      </div></div>;
  }
  return <main className="screen logs-screen">
    <div className="page-head"><h1>Logs</h1><small>{chosen.length === 1 ? "1 container" : chosen.length + " containers"}</small><div className="spacer"/>
      <LogExport lines={found.map(entry => entry.name + " " + entry.line)} scope={chosen.length + " containers"}/>
      <button className="btn" disabled={!chosen.length || offline} onClick={() => setFollow(!follow)}>{follow ? "Pause" : "Resume"}</button></div>
    {!rows.length ? <PageState icon="logs" title="No containers yet" actions={<button className="btn primary" onClick={() => navigate("Containers")}>Open Containers</button>}>
      Logs appear here after you start a container.</PageState> :
    <div className="logs-layout">
      <nav className="logs-sources" aria-label="Containers to read">
        <div><h2>Containers</h2>{chosen.length ? <button className="link" onClick={() => pick([])}>Clear</button> : <button className="link" onClick={() => pick(undefined)}>Running</button>}</div>
        {[...projects].map(([key, members]) => {
          if (!members[0].compose_project) return choice(members[0], false);
          const keys = members.map(rowKey), on = keys.filter(item => chosen.includes(item)).length;
          return <div key={key} role="group" aria-label={members[0].compose_project}>
            <label><input type="checkbox" className="sl-check" checked={on === keys.length} ref={node => { if (node) node.indeterminate = on > 0 && on < keys.length; }}
              onChange={event => choose(keys, event.target.checked)}/><b>{members[0].compose_project}</b></label>
            {members.map(row => choice(row, true))}</div>;
        })}
      </nav>
      <section className="logs-main" aria-label="Log lines">
        <div className="logs-tools">
          <label className="search-field"><Icon name="search" size={16}/><input type="search" aria-label="Search logs" aria-invalid={!match} placeholder={pattern ? "Regular expression" : "Search text or container"}
            value={query} onChange={event => search(event.target.value)}/></label>
          <button className="btn logs-pattern" aria-pressed={pattern} aria-label="Use a regular expression" title="Use a regular expression" onClick={() => setPattern(!pattern)}>.*</button>
          <div className="segmented" role="group" aria-label="Level">{([["", "All"], ["warn", "Warnings"], ["error", "Errors"]] as const).map(([key, name]) =>
            <button key={name} aria-pressed={level === key} onClick={() => setLevel(key)}>{name}</button>)}</div>
        </div>
        {!match && <div className="banner banner-amber" role="alert"><Icon name="info" size={16}/>This regular expression is not complete, so every line is shown.</div>}
        {!!errors.length && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/><div><strong>Could not read {errors.map(key => known.get(key)!.name).join(", ")}</strong>{read.get(errors[0])?.error}</div></div>}
        {!!bars.length && <div className="logs-chart" role="img" aria-label={found.length + " lines between " + clock(bars[0].from) + " and " + clock(found.at(-1)!.at) + ", " + bars.reduce((n, bar) => n + bar.error, 0) + " errors"}>
          <div>{bars.map(bar => <i key={bar.from} title={clock(bar.from) + ", " + bar.count + (bar.count === 1 ? " line" : " lines")}>
            <b data-tone="error" style={{ height: 100 * bar.error / peak + "%" }}/><b data-tone="warn" style={{ height: 100 * bar.warn / peak + "%" }}/>
            <b style={{ height: 100 * (bar.count - bar.error - bar.warn) / peak + "%" }}/></i>)}</div>
          <p><time>{clock(bars[0].from)}</time><time>{clock(bars[30].from)}</time><time>{clock(found.at(-1)!.at)}</time></p></div>}
        <div className="logs-grid logs-heading"><span>Time</span><span>Container</span><span>Level</span><span>Message</span></div>
        <div className="logs-lines" ref={output} tabIndex={0} aria-label="Lines from the chosen containers"
          onScroll={event => { const box = event.currentTarget; pin.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24; }}>
          {visible.map(entry => { const tone = logTone(entry); return <div key={entry.id} data-tone={tone} data-open={opened === entry.id}>
            <button className="logs-grid" aria-expanded={opened === entry.id} onClick={() => { pin.current = false; open(opened === entry.id ? "" : entry.id); }}>
              <time>{entry.time?.slice(0, 12) ?? "–"}</time><span title={entry.name}>{entry.name}</span><b>{entry.level ?? "–"}</b><span>{entry.message}</span></button>
            {opened === entry.id && detail(entry)}</div>; })}
          {!visible.length && <PageState icon="logs" title={!chosen.length ? "Choose a container" : offline ? "Engine disconnected" : loading ? "Reading logs…" : all.length ? "No matching lines" : "No recent logs"}
            actions={!!all.length && <button className="btn" onClick={() => { search(""); setLevel(""); }}>Clear filters</button>}>
            {!chosen.length ? "Tick one or more containers on the left." : "Each container's 200 newest lines are shown."}</PageState>}
        </div>
        <div className="terminal-bar logs-foot"><span className="dot" role="status" data-tone={offline ? "amber" : follow ? "mint" : "muted"}>{offline ? "Offline" : follow ? "Updates every " + everyMs / 1000 + " seconds" : "Paused"}</span>
          <small>{found.length} of {all.length} lines{found.length > shown ? ", newest " + shown + " shown" : ""}, UTC</small><div className="spacer"/><small>Common secrets are hidden when you export</small></div>
      </section>
    </div>}
  </main>;
}
