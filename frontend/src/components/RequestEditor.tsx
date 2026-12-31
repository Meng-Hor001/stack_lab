import { capture } from "../domain/captures";
import { readGraphql, writeGraphql, type GraphqlBody } from "../domain/graphql";
import { checkCount, outcomes, RequestChecks } from "./RequestChecks";
import { useVariableSuggestions } from "./VariableSuggestions";
import {renewSession,type Session as OAuthSession} from "../domain/oauthClient";
import { emptyChecks } from "../domain/responseChecks";
import { runTest, testLimit, type ResponseTest } from "../domain/responseTests";
import { sameTest } from "../domain/responseData";
import { useEffect, useRef, useState } from "react";
import { simulateHttp, fixtureService } from "../demo/requests";
import { variableIssues, destination, included, interpolate, resolveRequest, templateOf, type Saved, type Template } from "../domain/apiLibrary";
import type { OperationDraft } from "../domain/openapi";
import { activity, type Activity } from "../domain/overview";
import { fillPath, methods, originOf, pathNames, pathShape, pathValue, splitAddress, splitQuery, statusText, webAddress, type Auth, type HistoryEntry, type Method, type Pair, type Reply, type FileField } from "../domain/requests";
import { publishedServices, reviewedService, targetKey, type Target } from "../domain/serviceLink";
import { cancelRequest, demo, desktop, exportCollection, sendRequest, type Container } from "../inventory";
import { followsRedirects } from "../state/preferences";
import { commandError } from "../ipc/errors";
import { sessionOnly } from "../state/credentialMode";
import type { Session } from "../state/session";
import type { ApiStore } from "../state/useApiLibrary";
import { useWorkspaces } from "../state/Workspaces";
import { ApiPanes } from "./ApiPanes";
import { AuthPanel, type SignInKind } from "./AuthPanel";
import { emptySignIn, JwtForm, OAuthForm } from "./SignIn";
import { PageBanner } from "./Banner";
import { ConfirmDialog } from "./ConfirmDialog";
import { HttpResponse } from "./HttpResponse";
import { Icon } from "./Icon";
import { JsonEditor } from "./JsonEditor";
import type { OpenTab } from "../domain/openTabs";
import { FileFields } from "./FileFields";
import { RequestFields } from "./RequestFields";
import { RequestLogs, type Evidence } from "./RequestLogs";
import { Select } from "./Select";
import { StoredAuth } from "./StoredAuth";

const tabs = ["Params", "Headers", "Auth", "Body", "Checks", "Query", "Variables"] as const;
type Tab = typeof tabs[number];
const httpTabs: Tab[] = ["Params", "Headers", "Auth", "Body", "Checks"], graphqlTabs: Tab[] = ["Query", "Variables", "Headers", "Auth", "Checks"];
/** Starting point for a tab that is not a saved request. `oauth` names an applied credential. */
export type Seed = OperationDraft & {target?:Target; generation?:string; name?:string; oauth?:string; template?:Template; auth?:Auth|null};
type Props = {
  refresh: () => Promise<unknown>;
  onResult?: (entry: Activity | null) => void;
  header: Session;
  rows: Container[];
  selected: string;
  initialPort?: string;
};

export function RequestEditor({ refresh, seed, restored, keep: keepOpen, header, rows, selected, initialPort, onResult, graphql, active, stacked, record, update, undo, store, saved, group, link, importSchema, mock, demoSignIn, releaseOAuth, pasteCurl }: Props & {
  /** Opens a pasted cURL command for review. */
  pasteCurl?:(command:string)=>void;
  /** Edits the JSON body as a GraphQL query and its variables. */
  graphql?:boolean;
  /** The tab as it was when it was last open. */
  restored?:OpenTab; keep:(tab:OpenTab)=>void;
  seed?:Seed; importSchema:(reply:Reply,service?:string)=>void; releaseOAuth:()=>void;
  /** Opens the simulated sign-in of the browser demo. */
  demoSignIn?:()=>void;
  mock?:(method:Method,reply:Reply)=>void;
  store:ApiStore; saved?:Saved; group?:string; link:(id:string)=>void;
  active:boolean; stacked:boolean; record:(entry:HistoryEntry,path:string,tab:OpenTab)=>void;
  update:(method:Method,host:string,dirty:boolean,pending:boolean,stuck:boolean) => void;
  /** Puts the saved request back and opens it fresh. Returns why it could not. */
  undo:(original:Template)=>Promise<string>;
}) {
  const { current: workspace } = useWorkspaces();
  const services = publishedServices(rows);
  const initial = services.find(s => s.id === selected &&
    (!initialPort || s.origin === originOf("http://127.0.0.1:" + initialPort)));
  const start = restored?.template ?? saved ?? seed?.template;
  const [target,setTarget] = useState(restored ? restored.template.target : saved ? saved.target : seed ? seed.target : initial?.target);
  const [generation,setGeneration] = useState(() => restored?.generation ? restored.generation : seed ? seed.generation :
    target && services.find(s => s.key === targetKey(target))?.generation);
  const [url, setUrl] = useState(() => restored?.template.url ?? saved?.url ?? seed?.url ?? (initial ? initial.origin + "/health" : ""));
  const [method, choose] = useState<Method>(start?.method ?? seed?.method ?? "GET");
  const [tab, pick] = useState<Tab>(seed?.oauth || seed?.auth ? "Auth" : graphql ? "Query" : "Params");
  const [params, setParams] = useState<Pair[]>(start?.params?.length ? start.params : [["", ""]]);
  const [headers, setHeaders] = useState<Pair[]>(start?.headers?.length ? start.headers : seed?.oauth ? [["Accept","application/json"]] : [["", ""]]);
  const [disabledParams,disableParams] = useState<number[]>(start?.disabledParams ?? []);
  const [disabledHeaders,disableHeaders] = useState<number[]>(start?.disabledHeaders ?? []);
  const [credential,setCredential] = useState(restored?.credential ?? "");
  const [auth, setAuth] = useState<Auth | null>(() => seed?.oauth ? {kind:"bearer",name:"",secret:"demo",origin:originOf(seed.url)} : restored?.auth ?? seed?.auth ?? null);
  const token = useRef<OAuthSession>(undefined);
  const [signKind,pickKind] = useState<SignInKind>();
  const [signIn,editSignIn] = useState(emptySignIn);
  const [reference,bind] = useState(seed?.oauth ?? "");
  const [cleared,markCleared] = useState(false);
  const [values,setValues] = useState<Record<string,string>>(restored?.values ?? {});
  const [moving,askOrigin] = useState(false);
  const [sent,recordSent] = useState(restored?.sent ?? "");
  const [format, setFormat] = useState<Template["format"]>(start?.format ?? "none");
  const [form,setForm] = useState<Pair[]>(start?.form?.length ? start.form : [["",""]]);
  const [disabledForm,disableForm] = useState<number[]>(start?.disabledForm ?? []);
  const [files,setFiles] = useState<FileField[]>(start?.files ?? []);
  const [body, write] = useState(start?.body ?? "");
  const [identify,setIdentify] = useState(false);
  const [evidence,showLogs] = useState<Evidence>();
  const [baseline,pin] = useState<Reply>();
  const [prior, remember] = useState<Reply>();
  const [checks,setChecks] = useState(start?.checks ?? emptyChecks);
  const [tests,setTests] = useState<ResponseTest[]>(start?.tests ?? []);
  const [captures,setCaptures] = useState<Pair[]>(start?.captures ?? []);
  const [kept,tellKept] = useState("");
  const [query,setQuery] = useState(() => readGraphql(start?.body ?? "") ?? {query:"",variables:""});
  const latest = useRef(store);
  latest.current = store;
  const [result, respond] = useState<Reply | undefined>(restored?.reply);
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const current = useRef("");
  const origin = destination(url,store.env);
  // A restored tab whose environment now points elsewhere goes through the same review as a live one.
  const previous = useRef({origin:restored?.origin || origin,url});
  const [reviewHeaders,review] = useState(false);
  useEffect(() => {
    const before = previous.current;
    if (before.origin && before.origin !== origin) {
      if (reference && current.current) { stop(); wait(false); }
      if (auth || credential) markCleared(true);
      if (reference) { token.current = undefined; bind(""); releaseOAuth(); }
      setAuth(null); setCredential("");
      remember(undefined); pin(undefined);
      respond(undefined);
      showLogs(undefined);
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
  const names = pathNames(url);
  const missing = names.filter(name => !pathValue(values[name]));
  const address = fillPath(url,values);
  // The same request, whether its query is still in the address or already in Params.
  const flat = splitQuery(address,params,disabledParams) ?? {url:address,params,disabled:disabledParams};
  const fingerprint = JSON.stringify([method,flat.url,flat.params,headers,body,format,flat.disabled,disabledHeaders,form,disabledForm,files,store.env?.id]);
  const template = templateOf({checks,tests,captures,target,method,url,params,headers,format,body,disabledParams,disabledHeaders,form,disabledForm,files});
  // Pasted requests exist nowhere else, so they count as unsaved from the start.
  const initialTemplate = useRef(seed?.template || restored?.dirty ? undefined : template);
  const dirty = JSON.stringify(template) !== JSON.stringify(saved ? templateOf(saved) : initialTemplate.current);
  // An OAuth session belongs to this editor and is not carried over.
  // Requests in a collection save themselves shortly after a change.
  const json = JSON.stringify(template);
  const opened = useRef(json), touched = useRef(!!restored?.dirty), leaving = useRef(false);
  const [held,hold] = useState(!!saved && !!restored?.dirty && !!restored.cut);
  const [unsaved,tellUnsaved] = useState("");
  const original = useRef<Template>(undefined);
  if (saved) original.current ??= templateOf(saved);
  const writing = useRef(() => {});
  writing.current = () => {
    if (saved && touched.current && !held && !leaving.current) void store.keep(saved.id,template).then(tellUnsaved);
  };
  useEffect(() => {
    if (json !== opened.current) touched.current = true;
    if (!saved || !touched.current || held) return;
    const timer = window.setTimeout(() => writing.current(),800);
    return () => window.clearTimeout(timer);
  },[json,saved?.id,held]);
  useEffect(() => () => writing.current(),[]);
  const changed = !!saved && !!original.current && (dirty || JSON.stringify(templateOf(saved)) !== JSON.stringify(original.current));
  const [undoing,askUndo] = useState(false);
  const open:OpenTab = {cut:held,template,origin,values,dirty,credential:credential || undefined,auth:reference ? null : auth,reply:result,sent,generation};
  useEffect(() => keepOpen(open),[JSON.stringify([template,origin,values,dirty,credential,reference,auth,sent,generation]),result]);
  const activeHeaders = included(headers,disabledHeaders);
  const needsReview = reviewHeaders && activeHeaders.length > 0 && !!origin;
  function addTest(test:ResponseTest) {
    if (tests.length < testLimit && !tests.some(row => sameTest(row,test))) setTests([...tests,test]);
    pick("Checks");
  }
  function addCapture(row:Pair) {
    if (captures.length < 16 && !captures.some(([pointer]) => pointer === row[0])) setCaptures([...captures.filter(([pointer,key]) => pointer || key),row]);
    pick("Checks");
    if (result) void keep(result,store.env?.id,[row]);
  }
  function saveRequest(copy = false) {
    if (saved && !copy) {
      hold(false);
      touched.current = true;
      void store.keep(saved.id,template).then(tellUnsaved);
      return;
    }
    const target = saved?.group ?? (store.lib.groups.some(g => g.id === group) ? group ?? "" : "");
    store.edit({kind:"request",group:target,saved:link,template});
  }
  const service = target && reviewedService(services,target,generation,origin);
  // Containers can load after a restored or saved request. Link it to its service once, as opening it later would.
  const unlinked = useRef(!!target && !generation);
  useEffect(() => {
    if (!unlinked.current || !target) return;
    const found = services.find(s => s.key === targetKey(target))?.generation;
    if (found) { unlinked.current = false; setGeneration(found); }
  },[services.map(s => s.key + s.generation).join()]);
  const [rejected,rejectTarget] = useState(false);
  const stale = !!target && (rejected || !service || (desktop && !generation));
  /** The container that answers at this address now. */
  const here = services.find(s => s.origin === origin && s.generation);
  function relink() {
    unlinked.current = false;
    rejectTarget(false);
    setTarget(here?.target);
    setGeneration(here?.generation);
    clearAuth();
    // The address stays, but another container may answer. Ask before it gets the headers.
    review(true);
  }
  function associate(key:string) {
    const next = services.find(s => s.key === key);
    unlinked.current = false;
    rejectTarget(false);
    setTarget(next?.target);
    setGeneration(next?.generation);
    clearAuth();
    setHeaders([["",""]]);
    disableHeaders([]);
    showLogs(undefined);
    respond(undefined);
    remember(undefined); pin(undefined);
    let path = "/health";
    if (origin) {
      const prior = new URL(splitAddress(interpolate(url,store.env)).url);
      path = prior.pathname + prior.search;
    }
    edit(next ? next.origin + path : "");
  }
  function edit(next: string) {
    setUrl(next);
    fail("");
  }
  const typedFrom = useRef("");
  /** Shows a typed or pasted query as rows in Params, once the address field is left. */
  function tidyAddress() {
    if (graphql || pending || url === typedFrom.current) return;
    const next = splitQuery(url,params,disabledParams);
    if (!next) return;
    setUrl(next.url); setParams(next.params); disableParams(next.disabled);
    pick("Params");
  }
  function stop() {
    const id = current.current;
    current.current = "";
    if (id && desktop) void cancelRequest(id).catch(() => {});
  }
  useEffect(() => () => stop(), []);
  /** Keeps the chosen values of a response in the environment the request was sent with. */
  async function keep(reply:Reply, environment?:string, rows = template.captures) {
    if (!rows?.length) return;
    const {lib,save} = latest.current;
    const env = lib.environments.find(e => e.id === environment);
    if (!env) return tellKept("Nothing saved. Choose an environment first.");
    const {variables,saved,missing} = capture(env.variables,reply,rows);
    const done = !saved.length || await save({...lib,environments:lib.environments.map(e => e.id === env.id ? {...e,variables} : e)});
    tellKept(!done ? "The values could not be saved." : [saved.length ? "Saved " + saved.join(", ") + " to " + env.name + "." : "",
      missing.length ? "Not in this response: " + missing.join(", ") + "." : ""].filter(Boolean).join(" "));
  }
  function editQuery(next:GraphqlBody) {
    setQuery(next);
    try { write(writeGraphql(next)); } catch { /* The note under the variables explains what to fix. */ }
  }
  let queryProblem = "";
  if (graphql) try { writeGraphql(query); } catch (e) { queryProblem = (e as Error).message; }
  async function send() {
    if (current.current || stale || needsReview || missing.length || queryProblem) return;
    const id = crypto.randomUUID();
    current.current = id;
    fail("");
    showLogs(undefined);
    tellKept("");
    const environment = store.env?.id;
    if (result) remember(result);
    respond(undefined);
    wait(true);
    try {
      const draft = resolveRequest({id,auth,...template,url:address},store.env,true);
      if (target && identify) {
        if (draft.headers.some(([k])=>k.toLowerCase()==="x-request-id"))
          throw Error("Remove the existing X-Request-ID header or turn off automatic IDs.");
        draft.headers.push(["X-Request-ID",id]);
      }
      if (reference && token.current && Date.now() >= token.current.until) {
        const previous = token.current;
        if (draft.auth?.kind !== "bearer") throw Error("Sign in again.");
        const next = await renewSession(previous,id,sendRequest,
          () => current.current === id && token.current === previous);
        if (!next) return;
        token.current = next;
        draft.auth = {...draft.auth,secret:next.secret};
        setAuth(draft.auth);
      }
      const outgoing = {...draft,redirects:draft.redirects && followsRedirects(),
        link:target && generation ? {...target,generation} : undefined,
        credential:credential && workspace ? {workspace:workspace.id,id:credential} : undefined};
      if (demo) await new Promise(done => window.setTimeout(done,350));
      if (current.current !== id) return;
      const reply = demo ? simulateHttp(draft, rows) : await sendRequest(outgoing);
      if (current.current !== id) return;
      if (target && service) {
        const end = reply.end ?? Date.now();
        showLogs({link:{...target,generation:generation ?? "demo"},name:service.name,
          start:reply.start ?? end-reply.ms,end,requestId:identify ? id : undefined,
          simulated:demo ? "10:41:08   INFO   Uvicorn running on 0.0.0.0:8000 [stdout]\n"+new Date(end).toTimeString().slice(0,8)+"   INFO   "+method+" "+new URL(reply.url).pathname+" HTTP/1.1 "+statusText(reply.status)+(identify ? " X-Request-ID="+id : "")+" [stdout]" : undefined});
      }
      respond(reply);
      recordSent(fingerprint);
      if (reply.status < 400) void keep(reply,environment);
      if (workspace) onResult?.(activity(workspace.id, header.server, method, reply));
      record({method,origin:originOf(reply.url),status:reply.status,ms:reply.ms,
        start:reply.start ?? Date.now()-reply.ms,container:target?.container,
        ...(desktop ? {} : {path:pathShape(interpolate(url,store.env))})},pathShape(interpolate(url,store.env)),open);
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
  useEffect(() => { update(method, host, dirty, pending, held || !!unsaved); }, [method, host, dirty, pending, held, unsaved]);
  const counts: Partial<Record<Tab,number>> = {Checks:checkCount(checks) + tests.length,Params:included(params,disabledParams).length, Headers:activeHeaders.length};
  const suggestions = useVariableSuggestions(store.env);
  const issues = variableIssues(template,auth,store.env);
  const lost = !!url && !origin && !issues.length;
  const ready = !issues.length && !!url && !stale && !needsReview && !missing.length && !queryProblem;
  const fresh = result && !pending && !error && sent === fingerprint ? result : undefined;
  const checked = fresh ? [...outcomes(fresh,checks),...tests.map(test => runTest(fresh,test))] : [];
  const passed = checked.filter(item => item.passed).length;
  const fixture = demo && rows.some(row => fixtureService(row) && row.state === "running");
  function clearAuth() {
    if (reference && current.current) { stop(); wait(false); }
    setAuth(null); setCredential("");
    if (reference) { token.current = undefined; bind(""); releaseOAuth(); }
  }
  function changeOrigin(next:string) {
    askOrigin(false);
    const from = splitAddress(url).url;
    const path = from.startsWith(origin) ? from.slice(origin.length) : "/";
    setTarget(undefined); setGeneration(undefined); rejectTarget(false);
    markCleared(true); clearAuth();
    setHeaders([["",""]]); disableHeaders([]);
    showLogs(undefined);
    edit(next + path);
    pick("Auth");
  }
  const reviewOrigin = origin && !pending ? () => askOrigin(true) : undefined;
  return <div hidden={!active} className="api-editor" {...suggestions.events} onKeyDown={e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!e.repeat && !pending && store.ready && !store.busy) saveRequest(e.shiftKey);
    }
    if (!e.repeat && !e.nativeEvent.isComposing && e.key === "Enter" && !e.defaultPrevented && ready && !pending &&
      // Enter alone sends from a one-line field. In a body or a sign-in form it keeps its own meaning.
      (e.ctrlKey || e.metaKey || !e.shiftKey && !e.altKey && (e.target as Element).matches(":is(.api-url, .api-path, .api-fields, .api-auth) input:not([type=checkbox])"))) {
      e.preventDefault();
      void send();
    }
  }}>
    {suggestions.list}
    <div className="api-address">
      <div className="api-url" data-method={method}>
        <Select aria-label="HTTP method" disabled={pending} value={method}
          onChange={e => { choose(e.target.value as Method); if (e.target.value === "HEAD") setFormat("none"); }}>
          {methods.map(m => <option key={m}>{m}</option>)}
        </Select>
        <div data-painted={!!url} title={host ? "Sends to " + host : undefined}>
          <input value={url} disabled={pending} placeholder="http://localhost:8080/orders"
            aria-label="Request URL" autoComplete="off" spellCheck={false} onFocus={() => { typedFrom.current = url; }} onBlur={tidyAddress}
            onPaste={e => {
              const command = e.clipboardData.getData("text/plain");
              if (pasteCurl && /^\s*\$?\s*curl(?:\.exe)?\s/i.test(command)) { e.preventDefault(); pasteCurl(command); }
            }} onChange={e => edit(e.target.value)} />
          {!!url && <PaintedUrl url={address}/>}
        </div>
      </div>
      {!saved ? <button className="icon-btn api-copy" aria-label="Add to a collection" title="Add to a collection (Ctrl / ⌘ + S)"
        disabled={pending || !store.ready || store.busy} onClick={() => saveRequest()}><Icon name="folderPlus" size={16}/></button> :
        changed && <button className="icon-btn api-copy" aria-label="Undo changes" title="Undo the changes made since you opened this tab"
          disabled={pending || !store.ready || store.busy} onClick={() => askUndo(true)}><Icon name="undo" size={16}/></button>}
      {pending ? <button className="btn api-send" aria-label="Cancel request" title="Cancel request" onClick={() => {
        stop(); wait(false); fail("Request cancelled. Check the server before repeating a write.");
      }}><Icon name="stop" size={16}/></button> :
        <button className="btn primary api-send" aria-label="Send request" title="Send request (Enter)" disabled={!ready} onClick={() => void send()}><Icon name="send" size={18}/></button>}
    </div>
    {held ? <PageBanner title="Changes not saved yet" action={<button className="btn small" disabled={pending} onClick={() => saveRequest()}>Save these changes</button>}>
      StackLab may have left out passwords or text when it closed. Check the request first.</PageBanner> :
      saved && dirty && unsaved && <PageBanner title="Changes not saved">{unsaved}</PageBanner>}
    {issues.length > 0 && <div className="banner banner-danger variable-errors" role="status">{issues.join(" · ")}</div>}
    {stale && <PageBanner title="Container changed" action={<><button className="btn small" disabled={pending} onClick={() => void refresh()}>Check again</button>
      <button className="btn small" disabled={pending} onClick={relink}>{here ? "Link to " + here.name : "Send without a link"}</button></>}>
      {here ? "It was recreated or replaced at this address." : "Container " + target.container.slice(0,12) + " is not at this address now."} This clears Auth.</PageBanner>}
    {needsReview && <PageBanner title="Review headers" action={<><button className="btn small" onClick={() => pick("Headers")}>View headers</button>
      <button className="btn small" onClick={() => review(false)}>Allow headers</button></>}>They now go to {origin}.</PageBanner>}
    <ApiPanes stacked={stacked} request={
      <section className="api-request">
        <div className="text-tabs api-tabset">
          {(graphql ? graphqlTabs : httpTabs).map(t => <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>{t}
            {!!counts[t] && <small>{counts[t]}</small>}
          </button>)}
        </div>
        <fieldset disabled={pending} className="api-content">
          {tab === "Params" && <>
            {names.length > 0 && <>
              <h3>Path parameters</h3>
              <div className="api-path">
                {names.map(name => <label key={name} className="field">{name}, required
                  <input className="mono" autoComplete="off" value={values[name] ?? ""} placeholder={"Enter " + (/order/.test(name) ? "an order ID" : "a value")}
                    aria-invalid={!!values[name] && !pathValue(values[name])} onChange={e => setValues({...values,[name]:e.target.value})}/></label>)}
                {fixture && names.length === 1 && <div className="field">Sample IDs<div>{["1","2"].map(id =>
                  <button key={id} type="button" className={values[names[0]] === id ? "btn primary" : "btn"} aria-pressed={values[names[0]] === id}
                    onClick={() => setValues({[names[0]]:id})}>Use {id}</button>)}</div></div>}
              </div>
              {missing.length > 0 && <p className="api-note" data-tone="amber">{values[missing[0]] ? "Use letters, digits and . _ ~ - for " + missing[0] : "Enter " + missing.join(" and ") + " to enable Send"}</p>}
            </>}
            {!url ? <><h3>Query parameters</h3><p className="api-note">{fixture ? "Enter a request URL, or start from the demo request. A container is optional." : "Enter a request URL, or pick a running container."}</p>
                {fixture && <button type="button" className="btn" onClick={() => {
                  const next = services.find(s => s.origin === "http://127.0.0.1:18080");
                  if (next) associate(next.key);
                }}>Use demo request</button>}
                <span hidden><RequestFields headers={false} rows={params} update={setParams} disabled={disabledParams} setDisabled={disableParams}/></span></> :
                <RequestFields headers={false} rows={params} update={setParams} disabled={disabledParams} setDisabled={disableParams}/>}
          </>}
          {tab === "Headers" && <><RequestFields headers rows={headers} update={setHeaders} disabled={disabledHeaders} setDisabled={disableHeaders} />
            {target && <label className="api-check"><input className="sl-check" type="checkbox" checked={identify} onChange={e=>setIdentify(e.target.checked)}/>
              Send a new X-Request-ID with each request</label>}
            <p className="api-note">Authorization, Cookie and API key headers work here, but their values cannot be saved. Use Auth to store a credential.</p></>}
          {tab === "Auth" && <AuthPanel origin={origin} auth={auth} setAuth={next => { setAuth(next); markCleared(false); }} credential={credential} reference={reference}
            cleared={cleared} clear={clearAuth} review={reviewOrigin} kind={signKind} pickKind={pickKind} expires={token.current?.until}
            signIn={signKind === "jwt" ? <JwtForm key={origin} draft={signIn} edit={editSignIn} fill={text => interpolate(text,store.env,true)} made={!!auth}
              apply={secret => { setAuth({kind:"bearer",name:"",secret,origin}); markCleared(false); }}/> :
              signKind === "oauth" ? demoSignIn ? <><p className="api-note">The demo shows a simulated sign-in.</p><button type="button" className="btn" onClick={demoSignIn}>Open demo sign-in</button></> :
              <OAuthForm key={origin} origin={origin} draft={signIn} edit={editSignIn} fill={text => interpolate(text,store.env,true)}
                apply={next => { token.current = next; bind("OAuth 2.0"); setAuth({kind:"bearer",name:"",secret:next.secret,origin}); markCleared(false); }}/> : undefined}>
            {desktop && workspace && !sessionOnly() && <StoredAuth workspace={workspace.id} origin={origin}
              link={target && generation ? {...target,generation} : undefined} stale={stale}
              selected={credential} choose={id=>{setAuth(null);setCredential(id);markCleared(false);}}/>}
          </AuthPanel>}
          {tab === "Query" && <textarea aria-label="GraphQL query" spellCheck={false} autoComplete="off" className="mono" value={query.query}
            placeholder={"query Order($id: ID!) {\n  order(id: $id) {\n    status\n  }\n}"} onChange={e => editQuery({...query,query:e.target.value})}/>}
          {tab === "Variables" && <div className="body-panel"><JsonEditor value={query.variables} change={variables => editQuery({...query,variables})}/>
            {queryProblem && <p className="api-note" role="alert" data-tone="amber">{queryProblem}</p>}</div>}
          {tab === "Checks" && <RequestChecks checks={checks} setChecks={setChecks} tests={tests} setTests={setTests} captures={captures} setCaptures={setCaptures}
            result={fresh} environment={store.env?.name} saved={kept}/>}
          {tab === "Body" && <div className="body-panel">
            <div role="group" aria-label="Body format" className="segmented">
              {(["none","json","raw","form","multipart"] as const).map(mode =>
                <button type="button" key={mode} disabled={method === "HEAD" && mode !== "none"}
                  aria-pressed={format === mode} onClick={() => setFormat(mode)}>
                  {{none:"None",json:"JSON",raw:"Text",form:"Form",multipart:"Upload"}[mode]}
                </button>)}
            </div>
            {format === "none" && <div><h3>No request body</h3>
              <p className="api-note">{["GET","HEAD"].includes(method) ? method + " requests send no body." : "Choose a format above to add data."}</p></div>}
            {format === "form" && <div>
              <RequestFields headers={false} form rows={form} update={setForm} disabled={disabledForm} setDisabled={disableForm}/>
            </div>}
            {format === "multipart" && <div>
              <RequestFields headers={false} form rows={form} update={setForm} disabled={disabledForm} setDisabled={disableForm}/>
              <FileFields rows={files} update={setFiles}/>
            </div>}
            {format === "json" && <JsonEditor value={body} change={write}/>}
            {format === "raw" && <textarea aria-label="Request body" spellCheck={false} className="mono"
              value={body} onChange={e => write(e.target.value)} />}
          </div>}
        </fieldset>
      </section>
    } response={
      <RequestLogs evidence={result && !pending && !error ? evidence : undefined} tracing={identify} trace={() => setIdentify(true)}><HttpResponse baseline={baseline} pin={pin} prior={prior} result={result} pending={pending} error={error} waiting={host}
        changed={!!result && sent !== fingerprint} hint={reference ? "Send the request to test the applied credential" : undefined}
        importSchema={reply => importSchema(reply,service?.name)} mock={mock && (reply => mock(method,reply))} test={addTest} save={addCapture} write={desktop ? exportCollection : undefined}/></RequestLogs>
    }/>
    {(checked.length > 0 || lost) && <footer>
      {checked.length > 0 && <span data-tone={passed === checked.length ? "mint" : "danger"} role="status"><Icon name={passed === checked.length ? "check" : "close"} size={14}/>{passed} of {checked.length} checks passed</span>}
      {lost && <span>Check the URL and the active environment</span>}</footer>}
    <ConfirmDialog open={undoing} title="Undo changes?" confirm="Undo changes" onClose={() => askUndo(false)}
      description={"Puts “" + (saved?.name ?? "") + "” back to how it was when you opened this tab."}
      onConfirm={() => {
        askUndo(false);
        leaving.current = true;
        void undo(original.current!).then(problem => { if (problem) { leaving.current = false; tellUnsaved(problem); } });
      }}/>
    {moving && <OriginDialog origin={origin} services={services.map(s => s.origin)} close={() => askOrigin(false)} change={changeOrigin}/>}
  </div>;
}

/** The address with its variables highlighted and path values filled in. Shown until the field is focused. */
function PaintedUrl({ url }: { url:string }) {
  return <code aria-hidden="true">{url.split(/(\{\{[^{}]*\}\})/).map((text,i) => i % 2 ? <b key={i}>{text}</b> : text)}</code>;
}

function OriginDialog({ origin, services, close, change }: { origin:string; services:string[]; close:()=>void; change:(origin:string)=>void }) {
  const [value,edit] = useState(services.find(s => s && s !== origin) ?? "");
  const next = originOf(webAddress(value));
  const valid = !!next && next !== origin;
  return <ConfirmDialog open title="Send to another server" confirm="Change server" blocked={!valid} onClose={close} onConfirm={() => change(next)}
    description="Keeps the path. Clears the credential and headers first, so they are never sent to the new server."
    facts={[["Server now",origin],["New server",next || "Enter an address"]]}>
    <label className="field origin-field">New server<input className="mono" autoFocus value={value} spellCheck={false} placeholder="https://api.test.invalid"
      onChange={e => edit(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && valid) change(next); }}/>
      {!!value && !next && <small className="invalid">Enter an HTTP or HTTPS address without a path.</small>}</label>
  </ConfirmDialog>;
}
