import { SavedOperations } from "../components/SavedOperations";
import { StoredAuth } from "../components/StoredAuth";
import { useRequestHistory } from "../state/useRequestHistory";
import { RequestLogs, type Evidence } from "../components/RequestLogs";
import { ApiPanes } from "../components/ApiPanes";
import type { OperationDraft } from "../domain/openapi";
import "./ApiClient.css";
import { ApiLibrary, LibraryDialog } from "../components/ApiLibrary";
import { useApiLibrary, type ApiStore } from "../state/useApiLibrary";
import { JsonEditor } from "../components/JsonEditor";
import { destination, interpolate, included, resolveRequest, templateOf, type Saved, type Template } from "../domain/apiLibrary";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { activity, type Activity } from "../domain/overview";
import { publishedServices, reviewedService, targetKey, type Target } from "../domain/serviceLink";
import { useEffect, useRef, useState } from "react";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import { RequestFields } from "../components/RequestFields";
import { HttpResponse } from "../components/HttpResponse";
import { simulateHttp, fixtureService } from "../demo/requests";
import { methods, originOf, type Auth, type HistoryEntry, type Method, type Pair, type Reply } from "../domain/requests";
import type { Page } from "../domain/resources";
import { cancelRequest, demo, desktop, sendRequest, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { useWorkspaces } from "../state/Workspaces";

const tabs = ["Params", "Headers", "Auth", "Body"] as const;
type Props = {
  refresh: () => Promise<unknown>;
  onResult?: (entry: Activity | null) => void;
  header: React.ComponentProps<typeof Header>;
  rows: Container[];
  selected: string;
  initialPort?: string;
  navigate: (page: Page) => void;
};

export function ApiClient(props: Props) {
  const { current } = useWorkspaces();
  return <Session key={current?.id ?? "loading"} {...props} />;
}

type Seed = OperationDraft & {target?:Target; generation?:string};
type RequestTab = { seed?:Seed; id: number; dirty?:boolean; pending?:boolean; savedId?:string; group?:string; method: Method; host: string };
const blank = (id: number): RequestTab => ({ id, method:"GET", host:"" });

function Session(props: Props) {
  const {current,beforeLeave} = useWorkspaces();
  const store = useApiLibrary(current?.id);
  const bench = useRef<HTMLDivElement>(null);
  const [library,showLibrary] = useState(true);
  const saved = (tab:RequestTab) => store.lib.requests.find(r => r.id === tab.savedId);
  const [requests, setRequests] = useState([blank(1)]);
  const [active, activate] = useState(1);
  const {entries:history,enabled,apply,error:historyError} = useRequestHistory(current?.id);
  const [stacked, stack] = useState(false);
  const next = useRef(2);
  const dialog = useRef<HTMLDialogElement>(null);
  const leave = useRef<HTMLDialogElement>(null);
  const decision = useRef<((ok:boolean)=>void) | null>(null);
  const changed = requests.some(r => r.dirty);
  const sending = requests.some(r => r.pending);
  useEffect(() => {
    if (!beforeLeave || !(changed || sending || store.busy)) return;
    beforeLeave.current = () => new Promise<boolean>(resolve => {
      if (decision.current || !leave.current) return resolve(false);
      decision.current = resolve;
      leave.current.returnValue = "";
      leave.current.showModal();
    });
    return () => { beforeLeave.current = null; };
  },[beforeLeave,changed,sending,store.busy]);
  useEffect(() => () => decision.current?.(false),[]);
  const discard = useRef<HTMLDialogElement>(null);
  const [closing,setClosing] = useState<RequestTab>();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-pressed="true"]')?.parentElement?.scrollIntoView({block:"nearest",inline:"nearest"});
  }, [active]);
  function add(request?:Saved, group?:string, seed?:Seed) {
    if (bench.current && bench.current.clientWidth <= 620) showLibrary(false);
    const existing = request && requests.find(t => t.savedId === request.id);
    if (existing) { activate(existing.id); return; }
    const id = next.current++;
    setRequests(old => [...old, {...blank(id),seed,savedId:request?.id,group}]);
    activate(id);
  }
  function requestClose(tab:RequestTab) {
    if (!tab.dirty && !tab.pending) { close(tab.id); return; }
    setClosing(tab);
    discard.current?.showModal();
  }
  function close(id: number) {
    const remaining = requests.filter(r => r.id !== id);
    if (!remaining.length) remaining.push(blank(next.current++));
    setRequests(remaining);
    if (id === active) activate(remaining[Math.max(0, requests.findIndex(r => r.id === id) - 1)].id);
  }
  return <div className="contents">
    <Sidebar page="API client" navigate={props.navigate} />
    <main className="api-client">
      <div className="api-heading">
        <button className="plain" aria-label="Toggle API library" title="Collections and environments" aria-pressed={library} onClick={() => showLibrary(!library)}><Icon name="files"/></button>
        <h1>API client</h1>
        {!library && store.env && <button className="plain api-active-env" title="Show environments"
          onClick={() => showLibrary(true)}><Icon name="variable"/><span className="block truncate">{store.env.name}</span></button>}
        <SavedOperations store={store} open={(draft,{target})=>add(undefined,undefined,{...draft,target,
          generation:target && publishedServices(props.rows).find(s=>s.key===targetKey(target))?.generation})}/>
        <button className="plain ml-auto" onClick={() => dialog.current?.showModal()}>
          <Icon name="history" size={16}/>History{history.length > 0 && <b>{history.length}</b>}
        </button>
        <button className="plain api-layout" aria-label={stacked ? "Split side by side" : "Stack vertically"}
          title={stacked ? "Split side by side" : "Stack vertically"} onClick={() => stack(!stacked)}>
          <Icon name="split" className={stacked ? "" : "rotate-90"}/>
        </button>
      </div>
      {store.error && !store.action && <p role="alert" className="text-danger">{store.error}</p>}
      <div ref={bench} className="api-workbench">
        {library && <ApiLibrary store={store} open={add} methods={new Map(requests.map(t => [t.savedId ?? "",t.method]))}
          selected={requests.find(r => r.id === active)?.savedId}/>}
        <div className="api-workarea">
      <div className="api-strip">
        <div ref={strip} className="api-tabs">
          {requests.map(r => {
            const label = saved(r)?.name ?? (r.host ? r.id + " · " + r.host : "Request " + r.id);
            return <div key={r.id} data-active={active === r.id}>
              <button className="plain" title={label} aria-pressed={active === r.id} onClick={() => activate(r.id)}>
                <b data-method={r.method}>{r.method}</b><span className="block truncate">{label}</span>
                {r.pending && <Icon name="refresh" className="animate-spin"/>}
                {r.dirty && <span aria-label="Unsaved changes" title="Unsaved changes" className="size-2 shrink-0 rounded-full bg-mint"/>}
              </button>
              <button className="plain" aria-label={"Close request " + r.id} onClick={() => requestClose(r)}><Icon name="close" size={14}/></button>
            </div>;
          })}
        </div>
        <button className="plain" aria-label="New request" title="New request" onClick={() => add()}><Icon name="plus"/></button>
      </div>
      {requests.map(request => <Editor {...props} key={request.id} selected={request.id === 1 ? props.selected : ""}
        seed={request.seed} openOperation={draft => add(undefined, undefined, draft)} store={store} saved={saved(request)} group={request.group}
        link={savedId => setRequests(old => old.map(r => r.id === request.id ? {...r,savedId} : r))}
        active={active === request.id} stacked={stacked} record={entry=>apply({kind:"append",entry})}
        update={(method,host,dirty,pending) => setRequests(old => old.map(r => r.id === request.id ? {...r,method,host,dirty,pending} : r))} />)}
        </div>
      </div>
      {store.action && <LibraryDialog store={store} action={store.action}/>}
      <footer>{demo ? "Demo · No network traffic" : "Local requests · 5s connect · 30s total · No redirects"}
        <span>{desktop ? "Unsaved drafts and session auth clear on exit" : "In memory only"}</span></footer>
      <dialog ref={leave} className="api-history" aria-label="Leave API client"
        onClose={() => {
          decision.current?.(leave.current?.returnValue === "leave");
          decision.current = null;
        }}>
        <form method="dialog">
          <div className="api-heading"><h2>Leave API client?</h2></div>
          {changed && <p>Leaving discards unsaved request changes.</p>}
          {sending && <p>Pending requests will be cancelled. The server may already have processed them.</p>}
          {store.busy && <p>Waiting for your library to finish saving…</p>}
          <div className="flex justify-end gap-3 p-4">
            <button autoFocus value="stay">Stay</button>
            <button disabled={store.busy} className="bg-danger! text-canvas!" value="leave">Leave</button>
          </div>
        </form>
      </dialog>
      <dialog ref={discard} className="api-history" aria-label="Close request">
        <div className="api-heading"><h2>Close {closing && saved(closing)?.name || "request"}?</h2></div>
        {closing?.dirty && <p>Closing this tab discards your unsaved changes.</p>}
        {closing?.pending && <p>Closing cancels the request. The server may already have processed it.</p>}
        <div className="flex justify-end gap-3 p-4">
          <button autoFocus onClick={() => discard.current?.close()}>Keep open</button>
          <button className="bg-danger! text-canvas!" onClick={() => {
            discard.current?.close();
            if (closing) close(closing.id);
          }}>Close tab</button>
        </div>
      </dialog>
      <dialog ref={dialog} className="api-history" aria-label="Request history">
        <div className="api-heading"><h2>History</h2>
          <button className="plain ml-auto" disabled={!history.length} onClick={() => {apply({kind:"clear"}); props.onResult?.(null);}}>Clear</button>
          <button className="plain" aria-label="Close history" onClick={() => dialog.current?.close()}><Icon name="close"/></button>
        </div>
        {!history.length && <p>No recorded requests.</p>}
        {history.map((entry,i) => <div className="api-entry" key={i}>
          <time title={new Date(entry.start).toISOString()}>{new Date(entry.start).toLocaleString()}</time><b data-method={entry.method}>{entry.method}</b>
          <span className="block truncate" title={entry.origin}>{entry.origin}</span>
          <small>{entry.container?.slice(0,12)} · {entry.ms} ms</small>
          <strong className={entry.status >= 400 ? "text-danger" : "text-mint"}>{entry.status}</strong>
        </div>)}
        <label className="api-entry"><input type="checkbox" checked={enabled}
          onChange={e=>apply({kind:"enable",enabled:e.target.checked})}/>Record completed requests</label>
        <p>{desktop ? "Last 100 in this workspace." : "Session only."} Paths, queries, headers and bodies are excluded.</p>
        {historyError && <p role="alert">{historyError}</p>}
      </dialog>
    </main>
  </div>;
}

function Editor({ refresh, seed, openOperation, header, rows, selected, initialPort, onResult, active, stacked, record, update, store, saved, group, link }: Props & {
  seed?:Seed; openOperation:(draft:Seed)=>void;
  store:ApiStore; saved?:Saved; group?:string; link:(id:string)=>void;
  active:boolean; stacked:boolean; record:(entry:HistoryEntry)=>void;
  update:(method:Method,host:string,dirty:boolean,pending:boolean) => void;
}) {
  const { current: workspace } = useWorkspaces();
  const services = publishedServices(rows);
  const initial = services.find(s => s.id === selected &&
    (!initialPort || s.origin === originOf("http://127.0.0.1:" + initialPort)));
  const [target,setTarget] = useState(saved ? saved.target : seed ? seed.target : initial?.target);
  const [generation,setGeneration] = useState(() => seed ? seed.generation :
    target && services.find(s => s.key === targetKey(target))?.generation);
  const [url, address] = useState(() => saved?.url ?? seed?.url ?? (initial ? initial.origin + "/health" : ""));
  const [method, choose] = useState<Method>(saved?.method ?? seed?.method ?? "GET");
  const [tab, pick] = useState<typeof tabs[number]>("Params");
  const [params, setParams] = useState<Pair[]>(saved?.params.length ? saved.params : [["", ""]]);
  const [headers, setHeaders] = useState<Pair[]>(saved?.headers.length ? saved.headers : [["", ""]]);
  const [disabledParams,disableParams] = useState<number[]>(saved?.disabledParams ?? []);
  const [disabledHeaders,disableHeaders] = useState<number[]>(saved?.disabledHeaders ?? []);
  const [credential,setCredential] = useState("");
  const [auth, setAuth] = useState<Auth | null>(null);
  const [format, setFormat] = useState<Template["format"]>(saved?.format ?? "none");
  const [form,setForm] = useState<Pair[]>(saved?.form?.length ? saved.form : [["",""]]);
  const [disabledForm,disableForm] = useState<number[]>(saved?.disabledForm ?? []);
  const [body, write] = useState(saved?.body ?? "");
  const [identify,setIdentify] = useState(false);
  const [evidence,showLogs] = useState<Evidence>();
  const [result, respond] = useState<Reply>();
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const current = useRef("");
  const origin = destination(url,store.env);
  const previous = useRef({origin,url});
  const [reviewHeaders,review] = useState(false);
  useEffect(() => {
    const before = previous.current;
    if (before.origin && before.origin !== origin) {
      setAuth(null); setCredential("");
      if (before.url !== url) {
        setHeaders([["",""]]);
        disableHeaders([]);
        review(false);
      } else {
        // Environment switches can affect inactive tabs. Preserve the user's
        // template but require review before sending headers elsewhere.
        review(true);
      }
    }
    previous.current = {origin,url};
  },[origin,url]);
  const template = templateOf({target,method,url,params,headers,format,body,disabledParams,disabledHeaders,form,disabledForm});
  const initialTemplate = useRef(template);
  const dirty = JSON.stringify(template) !== JSON.stringify(saved ? templateOf(saved) : initialTemplate.current);
  const activeHeaders = included(headers,disabledHeaders);
  const needsReview = reviewHeaders && activeHeaders.length > 0 && !!origin;
  function saveRequest(copy = false) {
    if (saved && !copy) {
      const requests = store.lib.requests.map(r => r.id === saved.id ? {...r,...template} : r);
      void store.save({...store.lib,requests});
      return;
    }
    const target = saved?.group ?? (store.lib.groups.some(g => g.id === group) ? group ?? "" : "");
    store.edit({kind:"request",group:target,saved:link,template});
  }
  const service = target && reviewedService(services,target,generation,origin);
  const [rejected,rejectTarget] = useState(false);
  const stale = !!target && (rejected || !service || (desktop && !generation));
  function associate(key:string) {
    const next = services.find(s => s.key === key);
    rejectTarget(false);
    setTarget(next?.target);
    setGeneration(next?.generation);
    setAuth(null); setCredential("");
    setHeaders([["",""]]);
    disableHeaders([]);
    showLogs(undefined);
    respond(undefined);
    let path = "/health";
    if (origin) {
      const prior = new URL(interpolate(url,store.env));
      path = prior.pathname + prior.search;
    }
    edit(next ? next.origin + path : "");
  }
  function edit(next: string) {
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
    if (current.current || stale || needsReview) return;
    const id = crypto.randomUUID();
    current.current = id;
    fail("");
    showLogs(undefined);
    respond(undefined);
    wait(true);
    try {
      const draft = resolveRequest({id,auth,...template},store.env);
      if (target && identify) {
        if (draft.headers.some(([k])=>k.toLowerCase()==="x-request-id"))
          throw Error("Remove the existing X-Request-ID header or turn off automatic IDs.");
        draft.headers.push(["X-Request-ID",id]);
      }
      const outgoing = {...draft,
        link:target && generation ? {...target,generation} : undefined,
        credential:credential && workspace ? {workspace:workspace.id,id:credential} : undefined};
      const reply = demo ? simulateHttp(draft, rows) : await sendRequest(outgoing);
      if (current.current !== id) return;
      if (target && service) {
        const end = reply.end ?? Date.now();
        showLogs({link:{...target,generation:generation ?? "demo"},name:service.name,
          start:reply.start ?? end-reply.ms,end,requestId:identify ? id : undefined,
          simulated:demo ? new Date(end).toISOString()+" "+method+" "+new URL(reply.url).pathname+" "+reply.status+(identify ? " X-Request-ID="+id : "")+" [stdout]" : undefined});
      }
      respond(reply);
      if (workspace) onResult?.(activity(workspace.id, header.server, method, reply));
      record({method,origin:originOf(reply.url),status:reply.status,ms:reply.ms,
        start:reply.start ?? Date.now()-reply.ms,container:target?.container});
    } catch (e) {
      if (current.current === id) {
        const problem = commandError(e);
        if (target && problem.code === "container_gone") {
          rejectTarget(true);
          setAuth(null); setCredential("");
          void refresh();
        }
        fail(problem.message);
      }
    } finally {
      if (current.current === id) {
        current.current = "";
        wait(false);
      }
    }
  }
  const host = origin ? new URL(origin).host : "";
  useEffect(() => { update(method, host, dirty, pending); }, [method, host, dirty, pending]);
  const counts = {Params:included(params,disabledParams).length, Headers:activeHeaders.length,
    Auth:auth || credential ? 1 : 0, Body:format === "none" ? 0 : 1};
  return <div hidden={!active} className="api-editor" onKeyDown={e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!e.repeat && !pending && store.ready && !store.busy) saveRequest(e.shiftKey);
    }
    if (!e.repeat && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key === "Enter" && url && !pending) {
      e.preventDefault();
      void send();
    }
  }}>
    <div className="api-address">
      <div className="api-url" data-method={method}>
        <Select aria-label="HTTP method" disabled={pending} value={method}
          onChange={e => { choose(e.target.value as Method); if (e.target.value === "HEAD") setFormat("none"); }}>
          {methods.map(m => <option key={m}>{m}</option>)}
        </Select>
        <input value={url} disabled={pending} placeholder="Enter an HTTP or HTTPS URL"
          aria-label="Request URL" autoComplete="off" spellCheck={false} onChange={e => edit(e.target.value)}
          onKeyDown={e => { if (!e.repeat && !e.nativeEvent.isComposing && e.key === "Enter" && !e.ctrlKey && !e.metaKey && url) void send(); }} />
      </div>
      <button className="api-save" aria-label="Save request" title="Save request (Ctrl / ⌘ + S)"
        disabled={pending || !store.ready || store.busy || (!!saved && !dirty)} onClick={() => saveRequest()}><Icon name="save"/><span>{saved && !dirty ? "Saved" : "Save"}</span></button>
      {saved && <button className="plain api-copy" aria-label="Save as new request" title="Save as new request (Ctrl / ⌘ + Shift + S)"
        disabled={pending || !store.ready || store.busy} onClick={() => saveRequest(true)}><Icon name="copy"/></button>}
      {pending ? <button onClick={() => {
        stop(); wait(false); fail("Request cancelled. Check the server before repeating a write.");
      }}>Cancel</button> :
        <button className="primary" title="Send request (Ctrl / ⌘ + Enter)" disabled={!url || stale || needsReview} onClick={() => void send()}>
          <Icon name="send" size={16}/>Send
        </button>}
    </div>
    {url.includes("{{") && <div className="api-destination">Destination <code>{origin || "Check the active environment and URL"}</code></div>}
    {stale && <div className="api-review" role="alert">
      <div>Linked service {target.container.slice(0,12)} on port {target.port.host} no longer matches.
        Refresh containers and select a service. Changing services clears Auth and headers.</div>
      <button disabled={pending} onClick={() => void refresh()}>Refresh services</button>
    </div>}
    {needsReview && <div className="api-review" role="status">
      <div>Review headers for {origin} before sending.</div>
      <button onClick={() => pick("Headers")}>View headers</button>
      <button onClick={() => review(false)}>Allow headers</button>
    </div>}
    <ApiPanes stacked={stacked} request={
      <section className="api-request">
        <div className="api-bar">
          <h2>Request</h2>
          <Icon name="server" size={16} className="ml-auto text-muted"/>
          <Select aria-label="Service association" value={stale ? "stale" : service?.key ?? ""} disabled={pending}
            onChange={e => associate(e.target.value)}>
            {stale && <option disabled value="stale">Select service again</option>}
            <option value="">Manual URL</option>
            {services.map(s => <option key={s.key} value={s.key}>{s.runtime} · {s.name} · {s.target.container.slice(0,12)} · {s.target.port.host}</option>)}
          </Select>
        </div>
        <div className="api-options">
          {tabs.map(t => <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>{t}
            {counts[t] > 0 && <small>{counts[t]}</small>}
          </button>)}
        </div>
        <fieldset disabled={pending}>
          {tab === "Params" && <RequestFields headers={false} rows={params} update={setParams} disabled={disabledParams} setDisabled={disableParams} />}
          {tab === "Headers" && target && <label className="flex items-center gap-2 mb-3">
            <input type="checkbox" checked={identify} onChange={e=>setIdentify(e.target.checked)}/>
            Send a new X-Request-ID with each request
          </label>}
          {tab === "Headers" && <RequestFields headers rows={headers} update={setHeaders} disabled={disabledHeaders} setDisabled={disableHeaders} />}
          {tab === "Auth" && <>
            <h2 className="mb-2">{credential ? "Using saved credential · "+credential.slice(0,8) : "Session authentication"}</h2>
            <div className="flex flex-wrap gap-2">
              <Select aria-label="Authentication mode" value={auth?.kind ?? "none"} disabled={!origin || demo || !!credential}
                onChange={e => setAuth(e.target.value === "none" ? null : {
                  kind: e.target.value as Auth["kind"], origin, name: e.target.value === "key" ? "X-API-Key" : "", secret: "",
                })}>
                <option value="none">No auth</option><option value="basic">Basic</option>
                <option value="bearer">Bearer</option><option value="key">API key</option>
              </Select>
              {auth && auth.kind !== "bearer" && <input aria-label="Username or API key header" autoComplete="off"
                value={auth.name} placeholder={auth.kind === "basic" ? "Username" : "Header name"}
                onChange={e => setAuth({ ...auth, name: e.target.value })} />}
              {auth && <input type="password" autoComplete="new-password" aria-label="Secret" placeholder="Secret or {{token}}"
                value={auth.secret} onChange={e => setAuth({ ...auth, secret: e.target.value })} />}
            </div>
            <p className="mx-0">{demo ? "Use the desktop app to test authentication." : !origin ? "Enter a valid URL first." :
              "Confirm " + origin + " before sending credentials. Changing origin clears credentials and headers."}</p>
            {desktop && workspace && <StoredAuth workspace={workspace.id} origin={origin} auth={auth}
              link={target && generation ? {...target,generation} : undefined} stale={stale}
              selected={credential} choose={id=>{setAuth(null);setCredential(id);}}/>}
          </>}
          {tab === "Body" && <div className="body-panel">
            <div role="group" aria-label="Body format" className="body-modes">
              {(["none","json","raw","form"] as const).map(mode =>
                <button type="button" key={mode} disabled={method === "HEAD" && mode !== "none"}
                  aria-pressed={format === mode} onClick={() => setFormat(mode)}>
                  {{none:"No body",json:"JSON",raw:"Raw text",form:"URL-encoded"}[mode]}
                </button>)}
            </div>
            {format === "none" && <div className="body-hint">
              <h2>{method === "HEAD" ? "HEAD requests can’t include a body" : "No body will be sent"}</h2>
              {method !== "HEAD" && <div>Choose JSON, raw text or URL-encoded fields above to add data.</div>}
            </div>}
            {format === "form" && <div>
              <RequestFields headers={false} form rows={form} update={setForm} disabled={disabledForm} setDisabled={disableForm}/>
            </div>}
            {format === "json" && <JsonEditor value={body} change={write}/>}
            {format === "raw" && <textarea aria-label="Request body" spellCheck={false} className="flex-1 w-full py-2 font-mono"
              value={body} onChange={e => write(e.target.value)} />}
          </div>}
        </fieldset>
      </section>
    } response={
      <RequestLogs evidence={evidence}><HttpResponse demoOrigin={demo && !url && rows.some(row => fixtureService(row) && row.state === "running" &&
        row.ports.some(port => port.host === "18080")) ? "http://127.0.0.1:18080" : undefined}
        save={store.ready && !store.busy ? (origin,operation,digest)=>{
          const others=(store.lib.specs ?? []).filter(s=>s.origin!==origin || s.operation.method!==operation.method ||
            s.operation.path!==operation.path || (s.target && targetKey(s.target))!==(target && targetKey(target)));
          return store.save({...store.lib,specs:[{origin,operation,digest,target,imported:Date.now()},...others]});
        } : undefined}
        openOperation={draft => openOperation({...draft,target,generation})} result={result} pending={pending} error={error} /></RequestLogs>
    }/>
  </div>;
}
