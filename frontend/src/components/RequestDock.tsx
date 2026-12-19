import { useEffect, useRef, useState } from "react";
import { cancelRequest, demo, desktop, engine, label, runtimeClient, sendRequest, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { example, fixtureService, simulateHttp } from "../demo/requests";
import { prettyJson } from "../domain/json";
import { historyEntry, methods, originOf, prepare, type Method, type Pair, type Reply } from "../domain/requests";
import { useRequestHistory } from "../state/useRequestHistory";
import { useWorkspaces } from "../state/Workspaces";
import { Icon } from "./Icon";
import { jsonSyntax } from "./JsonSyntax";
import { LogLine } from "./LogLine";
import { RequestFields } from "./RequestFields";
import { Select } from "./Select";

const tabs = ["Params", "Headers", "Auth", "Body"] as const;
const hints = { Params:"Parameters are appended to the URL", Headers:"Request headers", Auth:"Scope: this request", Body:"Sent as plain text" };

/** Quick request to a published port, with the container's latest log lines beside the response. */
export function RequestDock({ row, rows, port, close, openClient, openLogs, start }: {
  row: Container; rows: Container[]; port: string; close: () => void;
  openClient: () => void; openLogs: () => void; start: () => void;
}) {
  const { current } = useWorkspaces();
  const { apply } = useRequestHistory(current?.id);
  const [method, choose] = useState<Method>("GET");
  const [url, address] = useState("http://127.0.0.1:" + port + "/health");
  const [details, show] = useState(false);
  const [tab, pick] = useState<typeof tabs[number]>("Params");
  const [params, setParams] = useState<Pair[]>([["", ""]]);
  const [headers, setHeaders] = useState<Pair[]>([["Accept", "application/json"]]);
  const [noParams, skipParams] = useState<number[]>([]);
  const [noHeaders, skipHeaders] = useState<number[]>([]);
  const [token, secret] = useState("");
  const [body, write] = useState("");
  const [result, respond] = useState<Reply>();
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const [logs, setLogs] = useState<string[]>(demo && fixtureService(row) ? example : []);
  const active = useRef("");
  const running = row.state === "running";
  async function readLogs() {
    if (!desktop) return;
    try { setLogs((await runtimeClient(row.runtime?.engine ?? engine).recentLogs(row.id)).slice(-200)); }
    catch { /* The log pane keeps its last lines. */ }
  }
  useEffect(() => {
    void readLogs();
    return () => { if (active.current && desktop) void cancelRequest(active.current).catch(() => {}); active.current = ""; };
  }, [row.id]);
  useEffect(() => { address(old => old.replace(/^http:\/\/127\.0\.0\.1:\d+/, "http://127.0.0.1:" + port)); }, [port]);
  async function send() {
    if (pending) return;
    const id = crypto.randomUUID(), began = Date.now();
    active.current = id;
    wait(true);
    fail("");
    respond(undefined);
    try {
      const kept = (list: Pair[], skipped: number[]) => list.filter((_, i) => !skipped.includes(i));
      const draft = prepare({ id, method, url, params: kept(params, noParams), headers: kept(headers, noHeaders),
        format: body && method !== "HEAD" ? "raw" : "none", body,
        auth: token ? { kind: "bearer", name: "", secret: token, origin: originOf(url) } : null });
      const reply = demo ? simulateHttp(draft, rows) : await sendRequest(draft);
      if (active.current !== id) return;
      respond(reply);
      const { time: _time, ...entry } = historyEntry(method, reply);
      apply({ kind: "append", entry: { ...entry, start: began, ms: reply.ms, container: row.id } });
      if (demo && fixtureService(row)) setLogs(old => [...old, new Date().toISOString().slice(11, 23) + "   INFO   " + method + " " + new URL(reply.url).pathname + " HTTP/1.1 " + reply.status]);
    } catch (reason) {
      if (active.current === id) fail(commandError(reason).code === "failure" && reason instanceof Error ? reason.message : commandError(reason).message);
    } finally {
      if (active.current === id) { active.current = ""; wait(false); void readLogs(); }
    }
  }
  const json = result?.body && !result.binary ? prettyJson(result.body) : undefined;
  const lines = (json ?? result?.body ?? "").split("\n");
  return <section className="request-dock" aria-label={"Request " + row.name}>
    <div className="dock-head">
      <h2>Request</h2><code>{row.name}</code><div className="spacer"/>
      <button className="btn ghost" aria-expanded={details} onClick={() => show(!details)}>{details ? "Hide" : "Show"} request details</button>
      <button className="btn" disabled title="API client is locked" onClick={openClient}>
        <Icon name="lock" size={14}/>API client locked</button>
      <button className="icon-btn" aria-label="Close request" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <form className="request-line" onSubmit={e => { e.preventDefault(); void send(); }}>
      <Select aria-label="Quick request method" value={method} onChange={e => choose(e.target.value as Method)}>
        {methods.map(m => <option key={m}>{m}</option>)}</Select>
      <input aria-label="Quick request address" value={url} spellCheck={false} onChange={e => address(e.target.value)}/>
      <button className="btn primary" disabled={pending}>{pending ? "Sending…" : "Send"}</button>
    </form>
    {details && <div className="request-details">
      <div className="text-tabs" role="group" aria-label="Request details">{tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => pick(t)}>{t}</button>)}</div>
      <div><div>
        {tab === "Params" && <RequestFields headers={false} rows={params} update={setParams} disabled={noParams} setDisabled={skipParams}/>}
        {tab === "Headers" && <RequestFields headers rows={headers} update={setHeaders} disabled={noHeaders} setDisabled={skipHeaders}/>}
        {tab === "Auth" && <label className="field">Bearer token<input type="password" autoComplete="off" value={token} disabled={demo}
          placeholder={demo ? "No authorization in the demo" : "No authorization for this request"} onChange={e => secret(e.target.value)}/></label>}
        {tab === "Body" && <label className="field">Request body<textarea rows={3} value={body} spellCheck={false} disabled={method === "HEAD"} placeholder="No request body" onChange={e => write(e.target.value)}/></label>}
      </div><small>{hints[tab]}</small></div>
    </div>}
    <div className="request-result">
      <div>
        <div className="pane-title"><h3>Response</h3>
          {result && <><b data-failed={result.status >= 400}>{result.status}</b><small>{result.ms} ms</small><small>{result.bytes.toLocaleString()} B</small></>}</div>
        {!running && !result && !error ? <div className="pane-note"><strong>Container stopped</strong>Start {row.name}, then send again
            <button className="btn" onClick={start}>Start container</button></div> :
          error ? <div className="pane-note" role="alert"><strong>Connection failed</strong>{error}
            {!running && <button className="btn" onClick={start}>Start container</button>}</div> :
          result ? <pre className="numbered" tabIndex={0}>{result.binary ? "Binary response, preview unavailable" :
            lines.slice(0, 2000).map((line, i) => <span key={i}>{json ? jsonSyntax(line) : line}</span>)}</pre> :
            <p>{pending ? "Waiting for the response…" : "Send a request to see the response"}</p>}
      </div>
      <div>
        <div className="pane-title"><h3>Recent logs</h3><button className="link" onClick={openLogs}>Open logs</button></div>
        <pre tabIndex={0} aria-label={"Recent log lines, " + label(row.state)}>{logs.length ? logs.map((line, i) => <LogLine key={i} line={line}/>) : "No recent logs"}</pre>
      </div>
    </div>
  </section>;
}
