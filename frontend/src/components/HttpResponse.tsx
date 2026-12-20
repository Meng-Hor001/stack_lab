import { ResponseComparison } from "./ResponseComparison";
import { checkProblem, emptyChecks, evaluateChecks, type Checks } from "../domain/responseChecks";
import { jsonSyntax } from "./JsonSyntax";
import { useEffect, useMemo, useRef, useState } from "react";
import { findOffsets, statusText, statusTone, type Reply } from "../domain/requests";
import { Facts } from "./ConfirmDialog";
import { Icon } from "./Icon";

import { prettyJson } from "../domain/json";

function jsonLines(value: string) {
  if (value.length > 32_000) return value;
  return value.split("\n").map((line,index) =>
    <span className="api-line" key={index}>{jsonSyntax(line)}</span>);

}

/** Turns a transport failure into the short label and hint shown beside the request. */
function failure(message: string) {
  if (/^TLS|certificate/i.test(message)) return { label:"TLS error", tone:"danger", title:"Certificate verification failed", hint:"Verify this origin’s TLS certificate and try again." };
  if (/timed out/i.test(message)) return { label:"Timed out 30 s", tone:"danger", title:"Request timed out", hint:"No HTTP response was received within 30 seconds." };
  if (/^Request cancelled/.test(message)) return { label:"Cancelled", tone:"amber", title:"Request cancelled", hint:message.replace(/^Request cancelled\.\s*/, "") };
  return { label:"Not sent", tone:"danger", title:"Request failed", hint:message };
}

/** Notes about a received response that still needs the reader's attention. */
function remark(reply: Reply) {
  if (reply.truncated) return ["Response truncated", "The preview shows the first 1 MB."];
  if (reply.binary || !reply.body) return;
  let data: unknown;
  try { data = JSON.parse(reply.body); } catch {
    return reply.headers.some(([name,value]) => name.toLowerCase() === "content-type" && /\bjson\b/i.test(value)) ?
      ["Invalid JSON", "View the raw body to inspect the server response."] : undefined;
  }
  if (reply.status < 400) return;
  const { detail, error, message } = (data && typeof data === "object" ? data : {}) as Record<string,unknown>;
  const text = [detail, message, error].find(v => typeof v === "string" && v) as string | undefined;
  return [text?.slice(0,160) ?? statusText(reply.status), "The server returned this HTTP response."];
}

export function HttpResponse({ baseline,pin,checks = emptyChecks, setChecks, prior, result, pending, error, waiting, changed, hint, importSchema }: {
  baseline?:Reply; pin:(value?:Reply)=>void;
  checks?:Checks; setChecks?:(next:Checks)=>void;
  prior?:Reply; result?:Reply; pending:boolean; error:string;
  /** Host shown while the request is running. */
  waiting?:string;
  /** The draft no longer matches the response on screen. */
  changed?:boolean; hint?:string; importSchema?:(reply:Reply)=>void;
}) {
  const [tab, select] = useState("Body");
  const problem=checkProblem(checks);
  const outcomes = useMemo(() => result && !changed ? evaluateChecks(result,checks) : [], [result,changed,checks]);
  const [pretty, format] = useState(true);
  const [copied, report] = useState("");
  const json = useMemo(() => {
    if (!result?.body || result.binary || result.truncated) return;
    return prettyJson(result.body);
  }, [result]);
  const text = tab === "Headers" ? result?.headers.map(([k,v]) => k + ": " + v).join("\n") :
    pretty && json ? json : result?.body;
  const binary = tab === "Body" && result?.binary;
  const [finding, showFind] = useState(false);
  const [query, search] = useState("");
  const [position, jump] = useState(0);
  const highlight = useRef<HTMLElement>(null);
  const matches = useMemo(() => findOffsets(text ?? "", finding && !binary ? query : ""), [text, query, finding, binary]);
  const count = Math.min(1000, matches.length);
  const index = count ? position % count : 0;
  const offset = matches[index];
  useEffect(() => {
    highlight.current?.scrollIntoView({block:"center", inline:"nearest"});
  }, [offset, text, query, finding]);
  function move(delta:number) {
    if (count) jump((index + delta + count) % count);
  }
  async function copy() {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); report("Copied"); }
    catch { report("Copy failed"); }
    window.setTimeout(() => report(""), 1800);
  }
  const schema = useMemo(() => !!result && !result.binary && !result.truncated && /"openapi"\s*:\s*"3\./.test(result.body.slice(0,4000)), [result]);
  const failed = error ? failure(error) : undefined;
  const note = result && tab === "Body" ? remark(result) : undefined;
  return <section className="api-response">
    <div className="api-bar">
      <h2>Response</h2>
      {prior && <PreviousResponse reply={prior}/>}
      {failed ? <span className="api-status" role="status"><b data-tone={failed.tone}>{failed.label}</b></span> :
      result && !pending && <span className="api-status" role="status">
        {changed ? <b>Previous, {statusText(result.status)}</b> : <b data-tone={statusTone(result.status)}>{statusText(result.status)}</b>}
        <i>{result.ms} ms</i><i>{result.bytes.toLocaleString()} B</i>
      </span>}
    </div>
    {failed ? <div className="api-notes"><div className={"banner banner-" + failed.tone} role="alert"><Icon name="info" size={18}/>
        <div><strong>{failed.title}</strong>{failed.hint}</div></div></div> :
      pending ? <>
        <div className="api-progress" aria-hidden="true"/>
        <p className="api-hint" role="status">{waiting ? "Waiting for " + waiting : "Sending request…"}</p></> :
      result ? <>
        <div className="text-tabs api-tabset">
          {["Body","Headers","Checks","Compare"].map(t => <button key={t} aria-pressed={t === tab} onClick={() => { select(t); jump(0); }}>
            {t}{t === "Headers" ? <small>{result.headers.length}</small> : t === "Checks" ? outcomes.length > 0 &&
              <small data-tone={outcomes.every(o => o.passed) ? "mint" : "danger"}>{outcomes.filter(o => o.passed).length}/{outcomes.length}</small>
              : t==="Body" && json && <small>JSON</small>}
          </button>)}
          <div className="api-tools" hidden={tab === "Checks" || tab === "Compare"}>
            {schema && importSchema && <button className="btn ghost small" onClick={() => importSchema(result)}>Import</button>}
            {tab === "Body" && json && <button className="btn ghost small" onClick={() => format(!pretty)}>{pretty ? "Raw" : "Pretty"}</button>}
            {!binary && text && <button className="icon-btn" aria-label="Find in response" title="Find in response"
              aria-pressed={finding} onClick={() => showFind(!finding)}><Icon name="search" size={16}/></button>}
            {!binary && text && <button className="icon-btn" aria-label="Copy response" title={copied || "Copy response"} onClick={copy}>
              <Icon name={copied === "Copied" ? "check" : "copy"} size={16}/></button>}
            <span className="sr-only" role="status">{copied}</span>
          </div>
        </div>
        {tab === "Compare" ? prior ?
          <ResponseComparison previous={baseline??prior} current={result} pinned={!!baseline}
            toggle={()=>pin(baseline?undefined:prior)}/> :
          <div className="response-diff"><p>Send again in this tab to compare responses.</p>
            <button className="btn small" onClick={()=>pin(baseline?undefined:result)}>{baseline?"Unpin":"Pin this response"}</button></div>
        : tab === "Checks" ? <div className="response-checks">
          <p>Checks run on each response in this tab. Leave unused fields blank. Save the request to keep checks. Expected values are stored in plain text.</p>
          {(["status","milliseconds","header","pointer","expected"] as const).map((key,i) =>
            <label className="field" key={key}>{["Expected status","Maximum time (ms)","Required header","JSON pointer","Expected JSON scalar"][i]}
              <input autoComplete="off" maxLength={512} spellCheck={false} value={checks[key]}
                placeholder={["200","500","Content-Type","/orders/0/status",'"ready"'][i]}
                onChange={e => setChecks?.({...checks,[key]:e.target.value})}/>
            </label>)}
          {problem && <p role="alert" data-tone="danger">{problem}</p>}
          <div role="status">{changed ? "Send the edited request to run checks." : outcomes.map(o =>
            <p key={o.label} data-tone={o.passed ? "mint" : "danger"}>{o.passed ? "Pass" : "Fail"} · {o.label}</p>)}</div>
          <button className="btn small" onClick={() => setChecks?.(emptyChecks)}>Clear checks</button>
        </div> : <>
        {finding && !binary && <div className="api-find">
          <input autoFocus type="search" aria-label="Search response" placeholder="Find in response" maxLength={128}
            value={query} onChange={e => { search(e.target.value); jump(0); }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === "Enter") { e.preventDefault(); move(e.shiftKey ? -1 : 1); }
              if (e.key === "Escape") showFind(false);
            }}/>
          <small role="status">{query && ((count ? index+1 : 0) + "/" + count + (matches.length > count ? "+" : ""))}</small>
          <button className="icon-btn" disabled={!count} aria-label="Previous match" onClick={() => move(-1)}><Icon name="chevron" className="-rotate-90"/></button>
          <button className="icon-btn" disabled={!count} aria-label="Next match" onClick={() => move(1)}><Icon name="chevron" className="rotate-90"/></button>
          <button className="icon-btn" aria-label="Close search" onClick={() => showFind(false)}><Icon name="close"/></button>
        </div>}
        {note && <div className="api-notes"><div className="banner banner-amber" role="status"><Icon name="info" size={18}/>
          <div><strong>{note[0]}</strong>{note[1]}</div></div></div>}
        <pre tabIndex={0} title={result.url}>{text && count ? <>{text.slice(0,offset)}<mark ref={highlight}>{text.slice(offset,offset+query.length)}</mark>{text.slice(offset+query.length)}</> : binary ? "Binary response, preview unavailable" : tab === "Body" && pretty && json ? jsonLines(json) : text || "(empty response)"}</pre>
        </>}
      </> : <p className="api-hint">{hint ?? "Send a request to see the response"}</p>}
  </section>;
}

/** Keeps the last reply of this tab available beside the current one. */
export function PreviousResponse({reply}: {reply: Reply}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="link" onClick={() => dialog.current?.showModal()}>Previous, {statusText(reply.status)}</button>
    <dialog ref={dialog} className="sheet" data-wide="true" aria-label="Previous response"
      onKeyDown={event => event.stopPropagation()}>
      <div className="sheet-body">
        <h2>Previous response</h2>
        <p>{reply.url}</p>
        <Facts items={[["Status",statusText(reply.status)],["Time",reply.ms + " ms"],
          ["Size",reply.bytes.toLocaleString() + " B" + (reply.truncated ? ", Truncated" : "")],["Kept in","This tab only"]]}/>
        <details className="fold">
          <summary>Headers ({reply.headers.length})<Icon name="chevron" size={14}/></summary>
          {reply.headers.map(([key,value],i) => <div key={i} className="mono">{key}: {value}</div>)}
        </details>
        <pre className="api-previous" tabIndex={0}>{reply.binary ?
          "Binary response, preview unavailable" : reply.body || "(empty response)"}</pre>
      </div>
      <div className="sheet-actions"><button autoFocus className="btn" onClick={() => dialog.current?.close()}>Close</button></div>
    </dialog>
  </>;
}
