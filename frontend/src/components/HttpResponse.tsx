import { ResponseComparison } from "./ResponseComparison";
import { jsonSyntax } from "./JsonSyntax";
import { useEffect, useMemo, useRef, useState } from "react";
import { findOffsets, statusText, statusTone, type Reply, type Timing } from "../domain/requests";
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
  if (/timed out/i.test(message)) return { label:"Timed out 120 s", tone:"danger", title:"Request timed out", hint:"No HTTP response was received within 120 seconds." };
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
  const failures = (data as {errors?:{message?:unknown}[]} | null)?.errors;
  if (reply.status < 400) return Array.isArray(failures) && typeof failures[0]?.message === "string" && !Object.hasOwn(data as object,"status") ?
    ["The response contains errors", failures[0].message.slice(0,160)] : undefined;
  const { detail, error, message } = (data && typeof data === "object" ? data : {}) as Record<string,unknown>;
  const text = [detail, message, error].find(v => typeof v === "string" && v) as string | undefined;
  return [text?.slice(0,160) ?? statusText(reply.status), "The server returned this HTTP response."];
}

export function HttpResponse({ baseline,pin,prior, result, pending, error, waiting, changed, hint, importSchema, mock }: {
  baseline?:Reply; pin:(value?:Reply)=>void;
  prior?:Reply; result?:Reply; pending:boolean; error:string;
  /** Host shown while the request is running. */
  waiting?:string;
  /** The draft no longer matches the response on screen. */
  changed?:boolean; hint?:string; importSchema?:(reply:Reply)=>void;
  /** Adds this reply to the mock server. */
  mock?:(reply:Reply)=>void;
}) {
  const [tab, select] = useState("Body");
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
  const status = failed ? <span className="api-status" role="status"><b data-tone={failed.tone}>{failed.label}</b></span> :
    result && !pending && <span className="api-status" role="status" title={result.bytes.toLocaleString() + " B"}>
      {changed ? <b>Previous, {statusText(result.status)}</b> : <b data-tone={statusTone(result.status)}>{statusText(result.status)}</b>}
      <i>{result.ms} ms</i></span>;
  const tools = tab === "Body" || tab === "Headers";
  return <section className="api-response">
    {(!result || pending || failed) && <div className="api-bar"><h2>Response</h2>{status}</div>}
    {failed ? <div className="api-notes"><div className={"banner banner-" + failed.tone} role="alert"><Icon name="info" size={18}/>
        <div><strong>{failed.title}</strong>{failed.hint}</div></div></div> :
      pending ? <>
        <div className="api-progress" aria-hidden="true"/>
        <p className="api-hint" role="status">{waiting ? "Waiting for " + waiting : "Sending request…"}</p></> :
      result ? <>
        <div className="text-tabs api-tabset">
          {["Body","Headers","Timing","Compare"].map(t => <button key={t} aria-pressed={t === tab} onClick={() => { select(t); jump(0); }}>
            {t}{t === "Headers" && <small>{result.headers.length}</small>}
          </button>)}
          {status}
        </div>
        <div className="api-tools" hidden={!tools}>
            {schema && importSchema && <button className="btn ghost small" onClick={() => importSchema(result)}>Import</button>}
            {mock && !result.binary && !result.truncated && <button className="btn ghost small" title="Return this reply from the mock server" onClick={() => mock(result)}>Mock</button>}
            {tab === "Body" && json && <button className="btn ghost small" onClick={() => format(!pretty)}>{pretty ? "Raw" : "Pretty"}</button>}
            {!binary && text && <button className="icon-btn" aria-label="Find in response" title="Find in response"
              aria-pressed={finding} onClick={() => showFind(!finding)}><Icon name="search" size={16}/></button>}
            {!binary && text && <button className="icon-btn" aria-label="Copy response" title={copied || "Copy response"} onClick={copy}>
              <Icon name={copied === "Copied" ? "check" : "copy"} size={16}/></button>}
            <span className="sr-only" role="status">{copied}</span>
        </div>
        {tab === "Compare" ? prior ?
          <ResponseComparison previous={baseline??prior} current={result} pinned={!!baseline}
            toggle={()=>pin(baseline?undefined:prior)} full={<PreviousResponse reply={baseline??prior}/>}/> :
          <div className="response-diff"><p>Send again in this tab to compare responses.</p>
            <button className="btn small" onClick={()=>pin(baseline?undefined:result)}>{baseline?"Unpin":"Pin this response"}</button></div>
        : tab === "Timing" ? <TimingBars timing={result.timing} total={result.ms}/> : <>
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
        {!!result.redirects?.length && <details className="api-redirects"><summary>Redirected {result.redirects.length === 1 ? "once" : result.redirects.length + " times"} to <code>{result.redirects.at(-1)![1]}</code></summary>
          <ol>{result.redirects.map(([code,url],i) => <li key={i}><b>{code}</b> <code>{url}</code></li>)}</ol></details>}
        {note && <div className="api-notes"><div className="banner banner-amber" role="status"><Icon name="info" size={18}/>
          <div><strong>{note[0]}</strong>{note[1]}</div></div></div>}
        <pre tabIndex={0} title={result.url}>{text && count ? <>{text.slice(0,offset)}<mark ref={highlight}>{text.slice(offset,offset+query.length)}</mark>{text.slice(offset+query.length)}</> : binary ? "Binary response, preview unavailable" : tab === "Body" && pretty && json ? jsonLines(json) : text || "(empty response)"}</pre>
        </>}
      </> : <p className="api-hint">{hint ?? "Send a request to see the response"}</p>}
  </section>;
}

function TimingBars({ timing, total }: { timing?:Timing|null; total:number }) {
  if (!timing) return <p className="api-hint">No timing details for this response. It took {total} ms.</p>;
  const steps = ([["Find address",timing.lookup],["Connect",timing.connect],["Secure connection",timing.tls],["Wait for server",timing.wait],["Download",timing.download]] as const)
    .filter((step):step is readonly [typeof step[0],number] => step[1] !== null);
  const sum = steps.reduce((all,[,ms]) => all + ms,0) || 1;
  let start = 0;
  return <div className="api-timing">{steps.map(([name,ms]) => {
    const left = start;
    start += ms;
    return <div key={name}><span>{name}</span><div aria-hidden="true"><i data-wait={name === "Wait for server"} style={{left:100*left/sum + "%",width:100*ms/sum + "%"}}/></div><b>{+ms.toFixed(1)} ms</b></div>;
  })}<div><span>Total</span><div/><b>{+sum.toFixed(1)} ms</b></div></div>;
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
