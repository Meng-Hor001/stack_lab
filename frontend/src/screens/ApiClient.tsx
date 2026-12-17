import { Select } from "../components/Select";
import { activity, type Activity } from "../domain/overview";
import { rowKey } from "../domain/runtimes";
import { healthPort } from "../domain/containers";
import { useEffect, useRef, useState } from "react";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import { RequestFields } from "../components/RequestFields";
import { HttpResponse } from "../components/HttpResponse";
import { simulateHttp } from "../demo/requests";
import { historyEntry, methods, originOf, prepare, type Auth, type Draft, type Entry, type Method, type Pair, type Reply } from "../domain/requests";
import type { Page } from "../domain/resources";
import { cancelRequest, demo, desktop, sendRequest, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { useWorkspaces } from "../state/Workspaces";

const tabs = ["Params", "Headers", "Auth", "Body"] as const;
type Props = {
  onResult?: (entry: Activity | null) => void;
  header: React.ComponentProps<typeof Header>;
  rows: Container[];
  selected: string;
  navigate: (page: Page) => void;
};

export function ApiClient(props: Props) {
  const { current } = useWorkspaces();
  return <Editor key={current?.id ?? "loading"} {...props} />;
}

function Editor({ header, rows, selected, navigate, onResult }: Props) {
  const { current: workspace } = useWorkspaces();
  const services = rows.filter(row => row.state === "running").flatMap(row =>
    row.ports.filter(healthPort)
      .map(p => ({ id: rowKey(row), name: row.name, runtime: row.runtime?.label ?? "Demo", origin: originOf("http://127.0.0.1:" + p.host) })));
  const initial = services.find(s => s.id === selected);
  const [url, address] = useState(() => initial ? initial.origin + "/health" : "");
  const [method, choose] = useState<Method>("GET");
  const [tab, pick] = useState<typeof tabs[number]>("Params");
  const [params, setParams] = useState<Pair[]>([["", ""]]);
  const [headers, setHeaders] = useState<Pair[]>([["", ""]]);
  const [auth, setAuth] = useState<Auth | null>(null);
  const [format, setFormat] = useState<Draft["format"]>("none");
  const [body, write] = useState("");
  const [result, respond] = useState<Reply>();
  const [error, fail] = useState("");
  const [history, record] = useState<Entry[]>([]);
  const [pending, wait] = useState(false);
  const current = useRef("");
  const origin = originOf(url);
  const service = services.find(s => s.origin === origin);
  function edit(next: string) {
    if (origin && origin !== originOf(next)) {
      setAuth(null);
      setHeaders([["", ""]]);
    }
    address(next);
    fail("");
  }
  function stop() {
    const id = current.current;
    current.current = "";
    if (id && desktop) void cancelRequest(id).catch(() => {});
  }
  useEffect(() => () => stop(), []);
  async function send() {
    if (current.current) return;
    const id = crypto.randomUUID();
    current.current = id;
    fail("");
    respond(undefined);
    wait(true);
    try {
      const draft = prepare({ id, method, url, auth, headers, params, format, body });
      const reply = demo ? simulateHttp(draft, rows) : await sendRequest(draft);
      if (current.current !== id) return;
      respond(reply);
      if (workspace) onResult?.(activity(workspace.id, header.server, method, reply));
      record(old => [historyEntry(method, reply), ...old.slice(0, 49)]);
    } catch (e) {
      if (current.current === id) fail(commandError(e).message);
    } finally {
      if (current.current === id) {
        current.current = "";
        wait(false);
      }
    }
  }
  return <div className="contents">
    <Header {...header} />
    <Sidebar page="API client" navigate={navigate} />
    <main className="min-h-0 min-w-0 overflow-auto px-6 pb-6 max-[961px]:px-3">
      <div className="flex h-16 items-center gap-4">
        <h1>API client</h1>
        <b className="rounded-md border border-edge bg-panel px-3 py-1 text-mint">Preview</b>
        <span className="ml-auto text-sm text-muted">{demo ? "Demo · No network traffic" : "5s connect · 20s total · No redirects"}</span>
      </div>
      <div className="mb-3 text-sm text-soft">Requests run on this computer. Review the URL before sending. Leaving this page clears the session.</div>
      <section className="min-h-[330px] rounded-lg border border-edge bg-panel p-4">
        <div className="flex flex-wrap items-center gap-3 text-soft">
          Service association
          <Select aria-label="Service association" value={service?.origin ?? ""} disabled={pending}
            onChange={e => edit(e.target.value ? e.target.value + "/health" : "")}>
            <option value="">Manual URL</option>
            {services.map(s => <option key={s.id + s.origin} value={s.origin}>{s.runtime} · {s.name} · {new URL(s.origin).port || "80"}</option>)}
          </Select>
          <code className="truncate">{service?.runtime ?? "Manual URL"}</code>
        </div>
        <div className="my-3 flex gap-2">
          <Select className="h-10 text-mint" aria-label="HTTP method" disabled={pending} value={method}
            onChange={e => { choose(e.target.value as Method); if (e.target.value === "HEAD") setFormat("none"); }}>
            {methods.map(m => <option key={m}>{m}</option>)}
          </Select>
          <input className="h-10 flex-1 font-mono" value={url} disabled={pending} placeholder="http://127.0.0.1:18080/health"
            aria-label="Request URL" autoComplete="off" spellCheck={false} onChange={e => edit(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") void send(); }} />
          <button className="primary h-10 min-w-20" disabled={pending || !url} onClick={() => void send()}>Send</button>
          <button className="h-10" disabled={!pending} onClick={() => {
            stop(); wait(false); fail("Request cancelled. Check the server before repeating a write.");
          }}>Cancel</button>
        </div>
        <div className="mb-3 flex gap-4 border-b border-line">
          {tabs.map(t => <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}
            className="plain h-9 rounded-none text-soft aria-pressed:border-b-2! aria-pressed:border-mint aria-pressed:text-mint">{t}</button>)}
        </div>
        <fieldset disabled={pending} className="max-h-56 min-w-0 overflow-auto">
          {tab === "Params" && <RequestFields headers={false} rows={params} update={setParams} />}
          {tab === "Headers" && <RequestFields headers rows={headers} update={setHeaders} />}
          {tab === "Auth" && <>
            <h2 className="mb-2">Session authentication</h2>
            <div className="flex flex-wrap gap-2">
              <Select aria-label="Authentication mode" value={auth?.kind ?? "none"} disabled={!origin || demo}
                onChange={e => setAuth(e.target.value === "none" ? null : {
                  kind: e.target.value as Auth["kind"], origin, name: e.target.value === "key" ? "X-API-Key" : "", secret: "",
                })}>
                <option value="none">No auth</option><option value="basic">Basic</option>
                <option value="bearer">Bearer</option><option value="key">API key</option>
              </Select>
              {auth && auth.kind !== "bearer" && <input aria-label="Username or API key header" autoComplete="off"
                value={auth.name} placeholder={auth.kind === "basic" ? "Username" : "Header name"}
                onChange={e => setAuth({ ...auth, name: e.target.value })} />}
              {auth && <input type="password" autoComplete="new-password" aria-label="Secret" placeholder="Secret"
                value={auth.secret} onChange={e => setAuth({ ...auth, secret: e.target.value })} />}
            </div>
            <p className="mx-0">{demo ? "Use the desktop app to test authentication." : !origin ? "Enter a valid URL first." :
              "Confirm " + origin + " before sending credentials. Changing origin clears credentials and headers."}</p>
          </>}
          {tab === "Body" && <>
            <Select aria-label="Body format" value={format} disabled={method === "HEAD"}
              onChange={e => setFormat(e.target.value as Draft["format"])}>
              <option value="none">No body</option><option value="json">JSON</option><option value="raw">Raw text</option>
            </Select>
            {format !== "none" && <textarea aria-label="Request body" spellCheck={false} className="mt-2 block h-24 w-full py-2 font-mono"
              value={body} onChange={e => write(e.target.value)} />}
          </>}
        </fieldset>
      </section>
      <div className="mt-5 grid h-[max(300px,calc(100vh-494px))] grid-cols-[minmax(0,2fr)_minmax(260px,1fr)] gap-4 max-[961px]:h-auto max-[961px]:grid-cols-1">
        <HttpResponse result={result} pending={pending} error={error} />
        <section className="flex min-h-60 min-w-0 flex-col overflow-hidden rounded-lg border border-edge bg-panel">
          <div className="panel-bar border-b border-line">
            <h2>History</h2>
            <button className="plain ml-auto text-soft"  onClick={() => { record([]); onResult?.(null); }}>Clear</button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {history.length === 0 && <p>No requests this session.</p>}
            {history.map((entry, i) => <div key={i} className="flex items-center gap-2 border-b border-line p-3 text-sm">
              <code className="text-sm">{entry.time}</code>
              <b className="truncate" title={entry.origin}>{entry.method} {entry.origin}</b>
              <strong className={entry.status >= 400 ? "ml-auto text-danger" : "ml-auto text-mint"}>{entry.status}</strong>
            </div>)}
          </div>
          <footer className="border-t border-line text-sm">Session only · Paths, query values, headers and bodies are excluded.</footer>
        </section>
      </div>
    </main>
  </div>;
}
