import { jsonSyntax } from "./JsonSyntax";
import { OpenApiPreview } from "./OpenApiPreview";
import type { OperationDraft } from "../domain/openapi";
import { useEffect, useMemo, useRef, useState } from "react";
import { findOffsets, type Reply } from "../domain/requests";
import { Icon } from "./Icon";

import { prettyJson } from "../domain/json";

function jsonLines(value: string) {
  if (value.length > 32_000) return value;
  return value.split("\n").map((line,index) =>
    <span className="api-line" key={index}>{jsonSyntax(line)}</span>);

}

export function HttpResponse({ result, pending, error, openOperation, demoOrigin, save }: { save?:import("./OpenApiPreview").SaveOperation; demoOrigin?:string; openOperation:(draft:OperationDraft)=>void; result?: Reply; pending: boolean; error: string }) {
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
  return <section className="api-response">
    <div className="api-bar">
      <h2>Response</h2>
      {result && <span className="ml-auto font-mono text-sm text-soft" role="status">
        <strong className={result.status >= 400 ? "text-danger" : "text-mint"}>{result.status}</strong>
        {result.ms} ms · {result.bytes.toLocaleString()} B
        {result.truncated && <b className="text-danger">Truncated</b>}
      </span>}
    </div>
    {error ? <p role="alert" className="text-danger break-words">{error}</p> :
      pending ? <div className="api-empty" role="status"><Icon name="refresh" className="animate-spin"/>Sending request…</div> :
      result ? <>
        <div className="api-options">
          {["Body","Headers"].map(t => <button key={t} aria-pressed={t === tab} onClick={() => { select(t); jump(0); }}>
            {t}{t === "Headers" && <small>{result.headers.length}</small>}
          </button>)}
          {!result.binary && <OpenApiPreview save={save} reply={result} open={openOperation}/>}
          <div className="ml-auto flex items-center">
            {tab === "Body" && json && <button className="plain" onClick={() => format(!pretty)}>{pretty ? "Raw" : "Pretty"}</button>}
            {!binary && text && <button className="plain" aria-label="Find in response" title="Find in response"
              aria-pressed={finding} onClick={() => showFind(!finding)}><Icon name="search"/></button>}
            {!binary && text && <button className="plain" aria-label="Copy response" title="Copy response" onClick={copy}>
              <Icon name="copy" size={15}/><small role="status">{copied}</small>
            </button>}
          </div>
        </div>
        {finding && !binary && <div className="api-find">
          <input autoFocus type="search" aria-label="Search response" placeholder="Find in response" maxLength={128}
            value={query} onChange={e => { search(e.target.value); jump(0); }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === "Enter") { e.preventDefault(); move(e.shiftKey ? -1 : 1); }
              if (e.key === "Escape") showFind(false);
            }}/>
          <small role="status">{query && ((count ? index+1 : 0) + "/" + count + (matches.length > count ? "+" : ""))}</small>
          <button className="plain" disabled={!count} aria-label="Previous match" onClick={() => move(-1)}><Icon name="chevron" className="-rotate-90"/></button>
          <button className="plain" disabled={!count} aria-label="Next match" onClick={() => move(1)}><Icon name="chevron" className="rotate-90"/></button>
          <button className="plain" aria-label="Close search" onClick={() => showFind(false)}><Icon name="close"/></button>
        </div>}
        <pre tabIndex={0}>{text && count ? <>{text.slice(0,offset)}<mark ref={highlight}>{text.slice(offset,offset+query.length)}</mark>{text.slice(offset+query.length)}</> : binary ? "Binary response · preview unavailable" : tab === "Body" && pretty && json ? jsonLines(json) : text || "(empty response)"}</pre>
        <code className="truncate" title={result.url}>{result.url}</code>
      </> : <div className="api-empty">
        <Icon name="api" size={34}/>
        <h2>No response yet</h2>
        {demoOrigin && <div className="flex flex-wrap justify-center gap-2">
          {["/health","/orders/1","/openapi.json"].map(path =>
            <button key={path} title="Open demo request in new tab"
              onClick={() => openOperation({method:"GET",url:demoOrigin+path})}>
              <b data-method="GET">GET</b>{path}
            </button>)}
        </div>}
        <span>Send a request with <kbd>Ctrl / ⌘</kbd> + <kbd>Enter</kbd></span>
      </div>}
  </section>;
}
