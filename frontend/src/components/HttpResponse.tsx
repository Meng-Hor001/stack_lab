import { ResponseComparison } from "./ResponseComparison";
import { jsonSyntax } from "./JsonSyntax";
import { useEffect, useMemo, useRef, useState } from "react";
import { findOffsets, statusText, statusTone, type Pair, type Reply, type Timing } from "../domain/requests";
import { bytes } from "../domain/monitoring";
import { captureOf, equalTest, isGroup, isPrivate, linePlaces, sortRows, tableOf, typeTest, writeCsv, type Place, type Table } from "../domain/responseData";
import type { ResponseTest } from "../domain/responseTests";
import { commandError } from "../ipc/errors";
import { Facts } from "./ConfirmDialog";
import { Icon } from "./Icon";

import { prettyJson } from "../domain/json";

function jsonLines(value: string, places: (Place | undefined)[]) {
  if (value.length > 32_000) return value;
  return value.split("\n").map((line,index) =>
    <span className="api-line" key={index} data-line={places[index] && index}>{jsonSyntax(line)}</span>);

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

export function HttpResponse({ baseline,pin,prior, result, pending, error, waiting, changed, hint, importSchema, mock, test, save, write }: {
  baseline?:Reply; pin:(value?:Reply)=>void;
  prior?:Reply; result?:Reply; pending:boolean; error:string;
  /** Host shown while the request is running. */
  waiting?:string;
  /** The draft no longer matches the response on screen. */
  changed?:boolean; hint?:string; importSchema?:(reply:Reply)=>void;
  /** Adds this reply to the mock server. */
  mock?:(reply:Reply)=>void;
  /** Adds a test, or keeps a value of this reply as a variable. */
  test?:(test:ResponseTest)=>void; save?:(row:Pair)=>void;
  /** Asks where to save a file. Left out in a browser, which downloads it. */
  write?:(document:string)=>Promise<void>;
}) {
  const [tab, select] = useState("Body");
  const [view, show] = useState<"pretty"|"raw"|"table">("pretty");
  const [place, pick] = useState<{ at:Place; left:number; top:number }>();
  const [sort, order] = useState<{ column:number; down:boolean }>();
  const menu = useRef<HTMLDialogElement>(null);
  const [copied, report] = useState("");
  const json = useMemo(() => {
    if (!result?.body || result.binary || result.truncated) return;
    return prettyJson(result.body);
  }, [result]);
  const places = useMemo(() => json && json.length <= 32_000 ? linePlaces(json) : [], [json]);
  const table = useMemo(() => json ? tableOf(json) : undefined, [json]);
  const pretty = view !== "raw", grid = tab === "Body" && view === "table" && table ? table : undefined;
  const rows = useMemo(() => grid && sort && sort.column < grid.columns.length ? sortRows(grid.rows,sort.column,sort.down) : grid?.rows ?? [], [grid,sort]);
  useEffect(() => { if (place) menu.current?.showModal(); }, [place]);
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
  function say(message: string) {
    report(message);
    window.setTimeout(() => report(""), 2500);
  }
  async function store() {
    if (!result || !text) return;
    const kind = grid ? "csv" : tab === "Body" && json ? "json" : "txt";
    const body = grid ? writeCsv(grid,rows) : text;
    try {
      if (write) await write(JSON.stringify({format:"stacklab-response-v1",type:kind,body}));
      else {
        const link = document.createElement("a");
        link.download = "response." + kind;
        link.href = URL.createObjectURL(new Blob([body],{type:"text/plain"}));
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href),1000);
      }
      say("Saved");
    } catch (e) {
      const problem = commandError(e);
      if (problem.code !== "cancelled") say(problem.message);
    }
  }
  async function copy(value = grid ? writeCsv(grid,rows) : text) {
    if (!value) return;
    try { await navigator.clipboard.writeText(value); report("Copied"); }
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
            {tab === "Body" && <small title={result.bytes.toLocaleString() + " bytes"}>{bytes(result.bytes).join(" ")}</small>}
            {schema && importSchema && <button className="btn ghost small" onClick={() => importSchema(result)}>Import</button>}
            {mock && !result.binary && !result.truncated && <button className="btn ghost small" title="Return this reply from the mock server" onClick={() => mock(result)}>Mock</button>}
            {copied && <small role="status">{copied}</small>}
            {tab === "Body" && json && <div className="segmented" role="group" aria-label="Show response as">
              {(table ? ["pretty","table","raw"] as const : ["pretty","raw"] as const).map(name =>
                <button key={name} aria-pressed={(grid ? "table" : view === "raw" ? "raw" : "pretty") === name} onClick={() => { show(name); showFind(false); }}>{{pretty:"Pretty",table:"Table",raw:"Raw"}[name]}</button>)}
            </div>}
            {!binary && text && !grid && <button className="icon-btn" aria-label="Find in response" title="Find in response"
              aria-pressed={finding} onClick={() => showFind(!finding)}><Icon name="search" size={16}/></button>}
            {!binary && text && <button className="icon-btn" aria-label="Copy response" title={grid ? "Copy as CSV" : "Copy response"} onClick={() => void copy()}>
              <Icon name={copied === "Copied" ? "check" : "copy"} size={16}/></button>}
            {!binary && text && <button className="icon-btn" aria-label="Save response to a file" title={grid ? "Save as CSV" : "Save to a file"} onClick={() => void store()}>
              <Icon name="download" size={16}/></button>}
        </div>
        {tab === "Compare" ? prior ?
          <ResponseComparison previous={baseline??prior} current={result} pinned={!!baseline}
            toggle={()=>pin(baseline?undefined:prior)} full={<PreviousResponse reply={baseline??prior}/>}/> :
          <div className="response-diff"><p>Send again in this tab to compare responses.</p>
            <button className="btn small" onClick={()=>pin(baseline?undefined:result)}>{baseline?"Unpin":"Pin this response"}</button></div>
        : tab === "Timing" ? <TimingBars timing={result.timing} total={result.ms}/> : <>
        {finding && !binary && !grid && <div className="api-find">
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
        {grid ? <ResponseTable table={grid} rows={rows} sort={sort} order={order}/> : <pre tabIndex={0} title={places.length && pretty && tab === "Body" ? undefined : result.url} data-pick={!!test && tab === "Body" && pretty && places.length > 0 || undefined} onClick={e => {
          if (!test || window.getSelection()?.toString()) return;
          const line = (e.target as Element).closest<HTMLElement>("[data-line]");
          const at = line && places[Number(line.dataset.line)];
          if (at) pick({at,left:Math.max(8,Math.min(e.clientX,window.innerWidth-328)),top:Math.max(8,Math.min(e.clientY+10,window.innerHeight-250))});
        }}>{text && count ? <>{text.slice(0,offset)}<mark ref={highlight}>{text.slice(offset,offset+query.length)}</mark>{text.slice(offset+query.length)}</> : binary ? "Binary response, preview unavailable" : tab === "Body" && pretty && json ? jsonLines(json,places) : text || "(empty response)"}</pre>}
        </>}
      </> : <p className="api-hint">{hint ?? "Send a request to see the response"}</p>}
    {place && <dialog ref={menu} className="popup value-menu" aria-label="Use this value" style={{left:place.left,top:place.top}} onClose={() => pick(undefined)}
      onClick={e => { if (e.target === e.currentTarget || (e.target as Element).closest("button")) e.currentTarget.close(); }}>
      <h3><code>{place.at.path || "Whole response"}</code></h3>
      {!isGroup(place.at) && !isPrivate(place.at) && place.at.text.length <= 2048 && <button onClick={() => test?.(equalTest(place.at))}><Icon name="check" size={16}/><span>Test that it stays <code>{place.at.text.slice(0,40) || "empty"}</code></span></button>}
      <button onClick={() => test?.(typeTest(place.at))}><Icon name="check" size={16}/><span>Test that it is {({array:"a list",object:"an object",string:"text",number:"a number",boolean:"true or false",null:"null"})[place.at.kind]}</span></button>
      {save && !isGroup(place.at) && place.at.kind !== "null" && <button onClick={() => save(captureOf(place.at))}><Icon name="variable" size={16}/><span>Save as <code>{"{{" + captureOf(place.at)[1] + "}}"}</code></span></button>}
      <hr/>
      {!isGroup(place.at) && <button onClick={() => void copy(place.at.text)}><Icon name="copy" size={16}/><span>Copy value</span></button>}
      <button onClick={() => void copy(place.at.path || "$")}><Icon name="copy" size={16}/><span>Copy path</span></button>
    </dialog>}
  </section>;
}

function ResponseTable({ table, rows, sort, order }: { table:Table; rows:string[][]; sort?:{column:number;down:boolean}; order:(next?:{column:number;down:boolean})=>void }) {
  return <div className="response-table" tabIndex={0}>
    <table><thead><tr>{table.columns.map((name,i) => {
      const on = sort?.column === i;
      return <th key={name} aria-sort={on ? sort.down ? "descending" : "ascending" : undefined}>
        <button title="Sort" onClick={() => order(on && sort.down ? undefined : {column:i,down:on})}>{name}{on && <Icon name="chevronDown" size={12} className={sort.down ? "" : "rotate-180"}/>}</button></th>;
    })}</tr></thead>
    <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,j) => <td key={j} title={cell.length > 40 ? cell.slice(0,1000) : undefined}>{cell.slice(0,300)}</td>)}</tr>)}</tbody></table>
    <p>{table.total === 1 ? "1 row" : table.total + " rows"}{table.name && " in " + table.name}{table.total > rows.length && ", showing the first " + rows.length}</p>
  </div>;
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
