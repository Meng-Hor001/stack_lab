import {StreamClient} from "../components/StreamClient";
import { MockServer } from "../components/MockServer";
import { routeFromReply } from "../domain/mocks";
import { addMock } from "../state/mocks";
import { ClientGrant, LiveGrpc } from "../components/LiveProtocols";
import { useEffect, useRef, useState } from "react";
import "./ApiClient.css";
import { ApiLibrary, EnvironmentPicker, LibraryDialog } from "../components/ApiLibrary";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { GrpcClient } from "../components/GrpcClient";
import { HeadTools } from "../components/HeadTools";
import { Icon } from "../components/Icon";
import { PasteCurl } from "../components/RequestCode";
import { isGraphql, writeGraphql } from "../domain/graphql";
import { OAuthPage, type OAuthState } from "../components/OAuthPage";
import { OpenApiImport } from "../components/OpenApiImport";
import { RequestEditor, type Seed } from "../components/RequestEditor";
import { SavedOperations } from "../components/SavedOperations";
import type { Notice } from "../components/Toast";
import { secureOrigin, simulateHttp } from "../demo/requests";
import { destination, type Saved } from "../domain/apiLibrary";
import { sentKey, sentRequest, type OpenTab } from "../domain/openTabs";
import { operationFields, previewSchema } from "../domain/openapi";
import type { Activity } from "../domain/overview";
import { statusText, statusTone, type Draft, type HistoryEntry, type Method, type Reply } from "../domain/requests";
import type { Page } from "../domain/resources";
import { publishedServices, targetKey } from "../domain/serviceLink";
import { demo, desktop, sendRequest, type Container } from "../inventory";
import { keepTabs, openTabs, pruneTabs, rememberSent, sentRequests, storeTabs } from "../state/openTabs";
import type { Session } from "../state/session";
import { useApiLibrary } from "../state/useApiLibrary";
import { useRequestHistory } from "../state/useRequestHistory";
import { useWorkspaces } from "../state/Workspaces";

type Props = {
  /** A saved request, or a new one, that another page asked for. */
  wanted?: { saved?: Saved; seed?: Seed };
  taken?: () => void;
  refresh: () => Promise<unknown>;
  onResult?: (entry: Activity | null) => void;
  header: Session;
  rows: Container[];
  selected: string;
  initialPort?: string;
  navigate: (page: Page) => void;
  notify?: (notice: Notice) => void;
};

export function ApiClient(props: Props) {
  const { current } = useWorkspaces();
  return <Bench key={current?.id ?? "loading"} {...props} />;
}

type View = "Mock" | "Streams" | "HTTP" | "gRPC" | "OAuth" | "OpenAPI";
type RequestTab = { restored?:OpenTab; graphql?:boolean; seed?:Seed; id: number; dirty?:boolean; pending?:boolean; savedId?:string; group?:string; method: Method; host: string };
const blank = (id: number): RequestTab => ({ id, method:"GET", host:"" });

function Bench(props: Props) {
  const {data,current,beforeLeave} = useWorkspaces();
  const store = useApiLibrary(current?.id);
  const bench = useRef<HTMLDivElement>(null);
  const [library,showLibrary] = useState(() => !(typeof window !== "undefined" && window.innerWidth < 1010));
  const saved = (tab:RequestTab) => store.lib.requests.find(r => r.id === tab.savedId);
  const [requests, setRequests] = useState([blank(1)]);
  const [active, activate] = useState(1);
  const {entries,enabled,apply,error:historyError} = useRequestHistory(current?.id);
  const sent = new Map((current ? sentRequests(current.id) : []).map(row => [row.key,row]));
  const history = entries.map(entry => ({...entry,path:entry.path ?? sent.get(sentKey(entry))?.path}));
  const [stacked, stack] = useState(false);
  const next = useRef(2);
  const dialog = useRef<HTMLDialogElement>(null);
  const [view,open] = useState<View>("HTTP");
  const [mocked,pickMock] = useState<string>();
  const [oauth,setOAuth] = useState<OAuthState>({grant:"code"});
  const [applied,bind] = useState<{to:"HTTP"|"gRPC";reference:string}>();
  const [rpcOpened,keepRpc] = useState(false);
  const [source,review] = useState<{reply?:Reply;service?:string}>({});
  const [added,flag] = useState("");
  const [pasting,paste] = useState(false);
  /** Routes per service, or null when a service has no schema. */
  const [found,find] = useState(new Map<string,number|null>());
  const [clearing,askClear] = useState(false);
  const leave = useRef<HTMLDialogElement>(null);
  const decision = useRef<((ok:boolean)=>void) | null>(null);
  /** False until the tabs from last time are open, so an empty client never replaces them. */
  const [opened,ready] = useState(false);
  const editors = useRef(new Map<number,OpenTab>());
  const timer = useRef(0);
  const latest = useRef({requests,active,opened});
  latest.current = {requests,active,opened};
  function keep() {
    const {requests,active,opened} = latest.current;
    if (!opened || !current) return;
    keepTabs(current.id,requests.flatMap(r => {
      const tab = editors.current.get(r.id);
      return tab ? [{...tab,savedId:r.savedId,group:r.group,graphql:r.graphql,name:r.seed?.name ?? r.restored?.name,active:r.id === active}] : [];
    }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => storeTabs(current.id),300);
  }
  useEffect(keep,[requests,active,opened]);
  useEffect(() => () => { window.clearTimeout(timer.current); if (current && latest.current.opened) storeTabs(current.id); },[]);
  useEffect(() => {
    if (!store.ready || !current || opened) return;
    if (data) pruneTabs(data.items.map(w => w.id));
    const tabs = openTabs(current.id).map(({active,...tab}) => {
      // A request deleted from its collection stays open as an unsaved one.
      const linked = store.lib.requests.find(r => r.id === tab.savedId);
      const restored = linked || !tab.savedId ? tab : {...tab,savedId:undefined,dirty:true};
      return {active,tab:{...blank(next.current++),restored:linked && !tab.dirty ? {...restored,template:linked} : restored,
        savedId:linked?.id,group:linked?.group ?? tab.group,graphql:tab.graphql,method:tab.template.method}};
    });
    if (tabs.length) {
      // Tab 1 is used only when another page asked for a container.
      setRequests(old => [...tabs.map(t => t.tab),...(props.selected ? old : [])]);
      if (!props.selected) activate((tabs.find(t => t.active) ?? tabs[tabs.length - 1]).tab.id);
    }
    ready(true);
  },[store.ready]);
  const sending = requests.some(r => r.pending);
  useEffect(() => {
    if (!beforeLeave || !(sending || store.busy)) return;
    beforeLeave.current = () => new Promise<boolean>(resolve => {
      if (decision.current || !leave.current) return resolve(false);
      decision.current = resolve;
      leave.current.returnValue = "";
      leave.current.showModal();
    });
    return () => { beforeLeave.current = null; };
  },[beforeLeave,sending,store.busy]);
  useEffect(() => () => decision.current?.(false),[]);
  const [closing,setClosing] = useState<RequestTab>();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-pressed="true"]')?.parentElement?.scrollIntoView({block:"nearest",inline:"nearest"});
  }, [active]);
  function add(request?:Saved, group?:string, seed?:Seed, graphql = !!request && isGraphql(request)) {
    if (bench.current?.clientWidth && bench.current.clientWidth <= 760) showLibrary(false);
    const existing = request && requests.find(t => t.savedId === request.id);
    if (existing) { activate(existing.id); return; }
    const id = next.current++;
    setRequests(old => [...old, {...blank(id),seed,savedId:request?.id,group,graphql}]);
    activate(id);
  }
  /** Opens a copy of a request from History. Entries from older versions only know the server. */
  function repeat(entry:HistoryEntry) {
    const row = sent.get(sentKey(entry));
    if (!row) return add(undefined,undefined,{method:entry.method as Method,url:entry.origin + (entry.path ?? "/")});
    const id = next.current++;
    // A container that is gone must not block a request to the same address.
    const target = row.template.target && services.some(s => s.key === targetKey(row.template.target!)) ? row.template.target : undefined;
    setRequests(old => [...old,{...blank(id),method:row.template.method,graphql:row.graphql,
      restored:{template:{...row.template,target},origin:row.origin,values:row.values,credential:row.credential,graphql:row.graphql,dirty:true}}]);
    activate(id);
    show("HTTP");
    if (row.shortened) props.notify?.({title:"Request opened without its body",detail:"Bodies over 100,000 characters are not kept in History"});
    else if (row.secrets) props.notify?.({title:"Request opened without its credentials",detail:"Enter passwords and tokens again before sending"});
  }
  function requestClose(tab:RequestTab) {
    if (!tab.dirty && !tab.pending) { close(tab.id); return; }
    setClosing(tab);
  }
  // The demo opens its two sample requests when nothing else was asked for.
  useEffect(() => {
    if (!demo || !opened || props.selected || props.wanted || requests.length > 1 || requests[0].savedId || requests[0].host) return;
    const samples = store.lib.requests.filter(r => ["health","order"].includes(r.id));
    if (samples.length) {
      const tabs = samples.map(r => ({...blank(next.current++),savedId:r.id,group:r.group}));
      setRequests(tabs);
      activate(tabs[0].id);
    }
  },[opened]);
  useEffect(() => {
    if (!props.wanted || !opened) return;
    const { saved, seed } = props.wanted;
    const [first] = requests;
    show("HTTP");
    add(saved && store.lib.requests.find(r => r.id === saved.id), saved?.group, seed);
    // Replace the empty tab that a freshly opened client starts with.
    if (requests.length === 1 && !first.savedId && !first.seed && !first.host && !first.dirty) setRequests(old => old.filter(r => r.id !== first.id));
    props.taken?.();
  },[props.wanted,opened]);
  const graphql = !!requests.find(r => r.id === active)?.graphql;
  /** HTTP and GraphQL share the open requests. Switching shows the latest one of that kind. */
  function mode(next:"HTTP"|"GraphQL") {
    show("HTTP");
    const wanted = next === "GraphQL";
    if (graphql === wanted) return;
    const other = requests.filter(r => !!r.graphql === wanted).at(-1);
    if (other) activate(other.id);
    else add(undefined,undefined,wanted ? {method:"POST",url:"",template:{method:"POST",url:"",params:[],headers:[],format:"json",body:writeGraphql({query:"",variables:""})}} : undefined,wanted);
  }
  async function explore(service:ReturnType<typeof publishedServices>[number], open = true) {
    try {
      const reply = await fetchSchema(service.origin + "/openapi.json");
      if (reply.status >= 400) throw Error();
      const count = previewSchema(reply).operations.length;
      find(old => new Map(old).set(service.key,count));
      if (open) { review({reply,service:service.name}); show("OpenAPI"); }
    } catch {
      find(old => new Map(old).set(service.key,null));
      if (open) add(undefined,undefined,{method:"GET",url:service.origin + "/",target:service.target,generation:service.generation});
    }
  }
  function show(next:View) {
    if (next === "gRPC") keepRpc(true);
    open(next);
  }
  const services = publishedServices(props.rows);
  const service = services.find(s => s.id === props.selected) ?? services[0];
  async function fetchSchema(url:string) {
    const draft:Draft = {id:crypto.randomUUID(),method:"GET",url,params:[],headers:[["Accept","application/json"]],format:"none",body:"",auth:null};
    return demo ? simulateHttp(draft,props.rows) : sendRequest(draft);
  }
  async function importSchema(schema:ReturnType<typeof previewSchema>) {
    const taken = new Set(store.lib.groups.filter(g => !g.parent).map(g => g.name.toLowerCase()));
    let name = schema.title;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = schema.title + " (" + n + ")";
    const group = crypto.randomUUID(), used = new Set<string>();
    const target = services.find(s => s.origin === schema.origin)?.target;
    const added:Saved[] = schema.operations.map(op => {
      const base = op.summary || (op.method + " " + op.path).slice(0,72);
      let label = base;
      for (let n = 2; used.has(label.toLowerCase()); n++) label = base.slice(0,72) + " (" + n + ")";
      used.add(label.toLowerCase());
      return {id:crypto.randomUUID(),name:label,group,target,method:op.method,url:schema.origin + op.path,...operationFields(op)};
    });
    if (!await store.save({...store.lib,groups:[...store.lib.groups,{id:group,name,parent:""}],requests:[...store.lib.requests,...added]})) return;
    props.notify?.({title:added.length + (added.length === 1 ? " endpoint" : " endpoints") + " imported",detail:"Select one to open it in the API client"});
    return added.map(r => r.id);
  }
  // Live services are only asked when the user presses their button. Demo answers are simulated.
  useEffect(() => { if (demo) for (const service of services) if (!found.has(service.key)) void explore(service,false); },[services.map(s => s.key).join()]);
  function close(id: number) {
    editors.current.delete(id);
    const remaining = requests.filter(r => r.id !== id);
    if (!remaining.length) remaining.push(blank(next.current++));
    setRequests(remaining);
    if (id === active) activate(remaining[Math.max(0, requests.findIndex(r => r.id === id) - 1)].id);
  }
  const toolbar = <header className="page-head">
    <h1>API client</h1>
    <div className="api-modes" role="group" aria-label="Protocol">
      {(["HTTP","GraphQL"] as const).map(name => <button key={name} aria-pressed={view === "HTTP" && graphql === (name === "GraphQL")} onClick={() => mode(name)}>{name}</button>)}
      {(desktop ? ["gRPC","Streams","Mock"] as const : ["gRPC"] as const).map(name =>
        <button key={name} aria-pressed={view === name} onClick={() => show(name)}>{name}</button>)}</div>
    <div className="spacer"/>
    {view === "HTTP" && <>
      <div className="api-environment"><Icon name="variable" size={16}/><EnvironmentPicker store={store}/></div>
      <button className="btn" onClick={() => paste(true)}>Paste cURL</button>
      <HeadTools label="Import" trigger="Import" className="btn" disabled={!store.ready}>
        <button className="btn" onClick={() => store.edit({kind:"import"})}>Import collection</button>
        <button className="btn" onClick={() => { review({service:service?.name}); show("OpenAPI"); }}>Import OpenAPI</button>
        <button className="btn" onClick={() => store.edit({kind:"environment",importFile:true})}>Import Postman environment</button>
      </HeadTools>
    </>}
    {view !== "Streams" && view !== "Mock" && <HeadTools label="More tools" trigger={<Icon name="more" size={18}/>}>
      {view === "HTTP" && <SavedOperations store={store} open={(draft,{target})=>add(undefined,undefined,{...draft,target,
        generation:target && services.find(s=>s.key===targetKey(target))?.generation})}/>}
      <button className="btn" onClick={() => show("OAuth")}>OAuth 2.0{applied?.to === view ? " applied" : ""}</button>
      <button className="btn api-layout" onClick={() => stack(!stacked)}>{stacked ? "Split side by side" : "Stack vertically"}</button>
      {view === "HTTP" && <button className="btn api-toggle" onClick={() => showLibrary(!library)}>{library ? "Hide collections" : "Show collections"}</button>}
    </HeadTools>}
  </header>;
  return <main className="api-client screen" data-library={library}>
      {(view === "HTTP" || view === "gRPC" || view === "Streams" || view === "Mock") && toolbar}
      {view === "OpenAPI" && <OpenApiImport address={service ? service.origin + "/openapi.json" : ""} source={source.service ? source.service + ", " + props.header.server : props.header.server || "Local schema"}
        reply={source.reply} busy={store.busy || !store.ready} fetchSchema={fetchSchema} importSchema={importSchema} close={() => show("HTTP")}
        open={id => { const request = store.lib.requests.find(r => r.id === id); if (request) add(request,request.group); show("HTTP"); }}/>}
      {view === "OAuth" && desktop && <ClientGrant back={()=>show("HTTP")} apply={(url,token)=>{
        add(undefined,undefined,{method:"GET",url,oauth:"Session token",token});
        show("HTTP");
      }}/>}
      {view === "OAuth" && !desktop && <OAuthPage state={oauth} update={setOAuth} back={show} apply={(to,token) => {
        bind({to,reference:token.reference});
        if (to === "HTTP") add(undefined,undefined,{method:"GET",url:secureOrigin + "/orders/1",name:"Get order",oauth:token.reference});
        show(to);
      }}/>}
      {desktop && view==="Streams" && current && <StreamClient workspace={current.id}/>}
      {desktop && view === "Mock" && current && <MockServer key={current.id} workspace={current.id} first={mocked} tryIt={(method,url) => {
        add(undefined,undefined,{method:method as Method,url}); show("HTTP");
      }}/>}
      {rpcOpened && <div className="api-view" hidden={view !== "gRPC"}>{desktop ? current && <LiveGrpc workspace={current.id}/> : <GrpcClient stacked={stacked} reference={applied?.to === "gRPC" ? applied.reference : undefined}
        openAuth={() => show("OAuth")} clearAuth={() => bind(undefined)}/>}</div>}
      <div className="api-view" hidden={view !== "HTTP"}>
      {store.error && !store.action && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{store.error}</div>}
      <div ref={bench} className="api-workbench">
        <ApiLibrary rows={props.rows} store={store} open={request => add(request,request?.group)} services={services} found={found} explore={service => void explore(service)} methods={new Map(requests.map(t => [t.savedId ?? "",t.method]))}
          selected={requests.find(r => r.id === active)?.savedId} history={history} showHistory={() => dialog.current?.showModal()}
          repeat={repeat} added={added}/>
        <div className="api-workarea">
      <div className="api-strip" hidden={requests.length < 2 && library}>
        {!library && <button className="icon-btn" aria-label="Show collections" title="Show collections" onClick={() => showLibrary(true)}><Icon name="sidebar" size={16}/></button>}
        <div ref={strip} className="api-tabs">
          {requests.map(r => {
            const label = saved(r)?.name ?? r.seed?.name ?? r.restored?.name ?? (r.host || "New request");
            return <div key={r.id} data-active={active === r.id}>
              <button title={label} aria-pressed={active === r.id} onClick={() => activate(r.id)}>
                <b data-method={r.method}>{r.method}</b><span>{label}</span>
                {r.pending && <Icon name="refresh" size={12} className="animate-spin"/>}
                {r.dirty && !r.pending && <i aria-label="Unsaved changes" title="Unsaved changes"/>}
              </button>
              <button aria-label={"Close request " + r.id} onClick={() => requestClose(r)}><Icon name="close" size={12}/></button>
            </div>;
          })}
        </div>
        <button className="icon-btn" aria-label="New request" title="New request" onClick={() => add()}><Icon name="plus" size={16}/></button>
      </div>
      {requests.map(request => <RequestEditor {...props} key={request.id} selected={request.id === 1 ? props.selected : ""}
        graphql={request.graphql} seed={request.seed} restored={request.restored} keep={tab => { editors.current.set(request.id,tab); keep(); }} store={store} saved={saved(request)} group={request.group}
        importSchema={(reply,service) => { review({reply,service}); show("OpenAPI"); }} mock={desktop && !demo && current ? (method,reply) => {
          const route = routeFromReply(method,reply);
          addMock(current.id,route); pickMock(route.id); show("Mock");
        } : undefined} releaseOAuth={() => {
          bind(old => old?.to === "HTTP" ? undefined : old);
          setRequests(old => old.map(r => r.id === request.id && r.seed ?
            {...r,seed:{...r.seed,oauth:undefined,token:undefined}} : r));
        }}
        link={savedId => setRequests(old => old.map(r => r.id === request.id ? {...r,savedId} : r))}
        active={active === request.id} stacked={stacked} record={(entry,path,tab) => {
          if (enabled && current) rememberSent(current.id,sentRequest(sentKey(entry),path,{...tab,graphql:request.graphql}));
          apply({kind:"append",entry});
        }}
        update={(method,host,dirty,pending) => setRequests(old => old.map(r => r.id === request.id ? {...r,method,host,dirty,pending} : r))} />)}
        </div>
      </div>
      </div>
      {pasting && <PasteCurl resolve={url => destination(url,store.env)} close={() => paste(false)} open={({template,auth}) =>
        add(undefined,undefined,{method:template.method,url:template.url,template,auth},isGraphql(template))}/>}
      {store.action && <LibraryDialog store={store} action={store.action} notify={(notice,group) => { props.notify?.(notice); flag(group ?? ""); }}/>}
      <dialog ref={leave} className="sheet" aria-label="Leave API client"
        onClose={() => {
          decision.current?.(leave.current?.returnValue === "leave");
          decision.current = null;
        }}>
        <form method="dialog">
          <div className="sheet-body"><h2>Leave API client?</h2>
            {sending && <p>Pending requests will be cancelled. The server may already have processed them.</p>}
            {store.busy && <p>Waiting for your library to finish saving…</p>}</div>
          <div className="sheet-actions">
            <button className="btn" autoFocus value="stay">Stay</button>
            <button disabled={store.busy} className="btn danger" value="leave">Leave</button>
          </div>
        </form>
      </dialog>
      <ConfirmDialog open={!!closing} danger title={"Close " + (closing && saved(closing)?.name || "request") + "?"} confirm="Close tab" cancel="Keep open"
        onClose={() => setClosing(undefined)} onConfirm={() => { if (closing) close(closing.id); setClosing(undefined); }}>
        {closing?.dirty && <p>Closing this tab discards your unsaved changes.</p>}
        {closing?.pending && <p>Closing cancels the request. The server may already have processed it.</p>}
      </ConfirmDialog>
      <dialog ref={dialog} className="sheet" data-wide="true" aria-label="Request history">
        <div className="sheet-body"><h2>History</h2>
          <p>{desktop ? "The last 100 completed requests in this workspace." : "Completed requests in this session."} Select one to open it again. Passwords and tokens are not kept.</p>
          {history.length > 0 ? <div className="history-table">{history.map((entry,i) => <button type="button" key={i} title="Open as a new request" onClick={() => { dialog.current?.close(); repeat(entry); }}>
            <b data-method={entry.method}>{entry.method}</b><span title={entry.origin}>{entry.origin}{entry.path}</span>
            <small>{entry.ms} ms</small><strong data-tone={statusTone(entry.status)}>{statusText(entry.status)}</strong>
            <time title={new Date(entry.start).toISOString()}>{new Date(entry.start).toLocaleString()}</time></button>)}</div> : <p>No recorded requests.</p>}
          <label className="api-check"><input className="sl-check" type="checkbox" checked={enabled}
            onChange={e=>apply({kind:"enable",enabled:e.target.checked})}/>Record completed requests</label>
          {historyError && <div className="banner banner-danger" role="alert">{historyError}</div>}
        </div>
        <div className="sheet-actions">
          <button className="btn ghost destructive" disabled={!history.length} onClick={() => { dialog.current?.close(); askClear(true); }}>Clear history</button>
          <div className="spacer"/>
          <button autoFocus className="btn" onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </dialog>
      <ConfirmDialog open={clearing} danger title="Clear request history?" confirm="Clear history"
        description="Delete all recorded requests in this workspace. Saved requests and open tabs will stay intact."
        onClose={() => askClear(false)} onConfirm={() => { askClear(false); apply({kind:"clear"}); props.onResult?.(null); }}/>
  </main>;
}
