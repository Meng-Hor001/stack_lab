import { useEffect, useRef, useState } from "react";
import { mockAddress, mockMethods, mockSetup, newRoute, sampleRoute, type MockBook, type MockRoute, type MockStatus } from "../domain/mocks";
import { statusTone } from "../domain/requests";
import { mockServer } from "../inventory";
import { commandError } from "../ipc/errors";
import { keepMocks, mockBook } from "../state/mocks";
import { Icon } from "./Icon";
import { Select } from "./Select";
import "./MockServer.css";

/** Routes that answer in place of a real API. The desktop runs the server and keeps it running on other screens. */
export function MockServer({ workspace, first, tryIt }: { workspace: string; first?: string; tryIt: (method: string, url: string) => void }) {
  const [book, edit] = useState<MockBook>(() => mockBook(workspace));
  const [selected, select] = useState(first ?? book.routes[0]?.id);
  const [status, show] = useState<MockStatus>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [unsaved, warn] = useState(false);
  const shown = useRef(true);
  const mine = status?.port != null && status.owner === workspace;
  const route = book.routes.find(r => r.id === selected);
  useEffect(() => {
    shown.current = true;
    let timer = 0;
    async function poll() {
      try { const next = await mockServer({ kind: "status" }); if (shown.current) show(next); } catch { /* The next check tries again. */ }
      if (shown.current) timer = window.setTimeout(poll, document.hidden ? 5000 : 1000);
    }
    void poll();
    return () => { shown.current = false; window.clearTimeout(timer); };
  }, []);
  function change(next: MockBook) { edit(next); warn(!keepMocks(workspace, next)); }
  const update = (part: Partial<MockRoute>) => change({ ...book, routes: book.routes.map(r => r.id === selected ? { ...r, ...part } : r) });
  async function start(quiet = false) {
    if (!quiet) wait(true);
    try {
      const next = await mockServer({ kind: "start", setup: mockSetup(book, workspace) });
      if (shown.current) { show(next); fail(""); }
    } catch (reason) { if (shown.current) fail(commandError(reason).message); }
    finally { if (!quiet && shown.current) wait(false); }
  }
  async function stop() {
    wait(true); fail("");
    try { show(await mockServer({ kind: "stop" })); } catch (reason) { fail(commandError(reason).message); }
    finally { wait(false); }
  }
  // Edits reach a running server after a short pause. A new port needs a click on Restart.
  const applied = useRef(book);
  useEffect(() => {
    if (!mine || applied.current === book || book.port !== status?.port || !book.routes.length) return;
    const timer = window.setTimeout(() => { applied.current = book; void start(true); }, 500);
    return () => window.clearTimeout(timer);
  }, [book, mine]);
  function add(made: MockRoute) { change({ ...book, routes: [...book.routes, made] }); select(made.id); }
  const moved = mine && status?.port !== book.port;
  return <div className="mock">
    <div className="mock-bar">
      <b data-on={mine} role="status">{mine ? "Running on http://127.0.0.1:" + status!.port : status?.port ? "Running for another workspace on port " + status.port : "Stopped"}</b>
      <label title="Lets pages in your browser call this server"><input type="checkbox" className="sl-check" checked={book.cors} onChange={e => change({ ...book, cors: e.target.checked })}/>Allow web pages</label>
      <label>Port<input type="number" min={1024} max={65535} value={book.port || ""} onChange={e => change({ ...book, port: Number(e.target.value) })}/></label>
      {status?.port != null && <button className="btn" disabled={busy} onClick={() => void stop()}>Stop</button>}
      {(!mine || moved) && <button className="btn primary" disabled={busy || !book.routes.length} onClick={() => { applied.current = book; void start(); }}>{moved ? "Restart" : "Start server"}</button>}
    </div>
    {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
    {unsaved && <div className="banner banner-amber" role="alert"><Icon name="info" size={16}/>These routes are too large to save. They last until StackLab closes.</div>}
    <div className="mock-body">
      <nav className="mock-list" aria-label="Mock routes">
        {book.routes.map(r => <button key={r.id} aria-pressed={r.id === selected} title={r.method + " " + r.path} onClick={() => select(r.id)}>
          <b data-method={r.method}>{r.method}</b><span>{r.path || "/"}</span><small>{r.status}</small></button>)}
        <button className="link" disabled={book.routes.length >= 200} onClick={() => add(book.routes.length ? newRoute() : sampleRoute())}><Icon name="plus" size={14}/>Add route</button>
      </nav>
      {route ? <section className="mock-edit" aria-label="Route" key={route.id}>
        <div className="mock-line">
          <label className="field">Method<Select aria-label="Mock method" value={route.method} onChange={e => update({ method: e.target.value })}>{mockMethods.map(m => <option key={m}>{m}</option>)}</Select></label>
          <label className="field">Path<input className="mono" maxLength={2048} spellCheck={false} placeholder="/orders/:id" value={route.path} onChange={e => update({ path: e.target.value.trim() })}/></label>
          <label className="field">Status<input type="number" min={200} max={599} value={route.status || ""} onChange={e => update({ status: Number(e.target.value) })}/></label>
          <label className="field">Delay (ms)<input type="number" min={0} max={60000} value={route.delay} onChange={e => update({ delay: Number(e.target.value) })}/></label>
        </div>
        <label className="field">Content type<input className="mono" maxLength={200} list="mock-types" value={route.content} onChange={e => update({ content: e.target.value })}/></label>
        <datalist id="mock-types">{["application/json", "text/plain", "text/html", "application/xml"].map(type => <option key={type} value={type}/>)}</datalist>
        <label className="field">Reply body<textarea rows={10} maxLength={1000000} spellCheck={false} value={route.body} onChange={e => update({ body: e.target.value })}/>
          <small>Use {"{{path.id}}"}, {"{{query.name}}"}, {"{{uuid}}"} or {"{{now}}"} to fill in values.</small></label>
        <label className="field">Headers<textarea rows={2} maxLength={8000} spellCheck={false} placeholder="X-Total: 12" value={route.headers} onChange={e => update({ headers: e.target.value })}/></label>
        <div className="mock-actions"><button className="btn" disabled={!mine || moved || !route.path.startsWith("/")} title={mine ? undefined : "Start the server first"}
          onClick={() => tryIt(route.method === "ANY" ? "GET" : route.method, mockAddress(status!.port!, route.path))}>Try it</button>
          <button className="btn ghost destructive" onClick={() => {
            const at = book.routes.findIndex(r => r.id === route.id), routes = book.routes.filter(r => r.id !== route.id);
            change({ ...book, routes }); select(routes[Math.min(at, routes.length - 1)]?.id);
            if (mine && !routes.length) void stop();
          }}>Delete route</button></div>
      </section> : <section className="mock-edit"><h2>Test your app before the real API is ready</h2>
        <p>Add a route, write the reply, and start the server. Your app on this computer can then call it. Apps inside containers cannot reach it.</p>
        <p>You can also send a request in HTTP and choose Mock in its response.</p></section>}
    </div>
    <section className="mock-hits" aria-label="Recent requests"><h2>Recent requests{mine && status!.total ? " (" + status!.total + ")" : ""}</h2>
      {mine && status!.hits.length ? <ol>{status!.hits.map((hit, i) => <li key={status!.total - i}><time>{new Date(hit.time).toLocaleTimeString()}</time><b data-method={hit.method}>{hit.method}</b>
        <span title={hit.path}>{hit.path}</span><strong data-tone={statusTone(hit.status)}>{hit.status}{hit.matched ? "" : " · no route"}</strong></li>)}</ol> :
        <p>{mine ? "No requests yet." : "Start the server to see requests here."}</p>}
    </section>
  </div>;
}
