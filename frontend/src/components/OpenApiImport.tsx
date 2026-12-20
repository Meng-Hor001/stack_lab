import { useEffect, useRef, useState } from "react";
import { loopback, previewSchema, type Operation } from "../domain/openapi";
import type { Reply } from "../domain/requests";
import { commandError } from "../ipc/errors";
import { Icon } from "./Icon";

type Schema = ReturnType<typeof previewSchema>;

/** Full page: fetch a schema from this machine, review it, then copy its endpoints into a collection. */
export function OpenApiImport({ address, source, reply, busy, fetchSchema, importSchema, open, close }: {
  address:string; source:string; reply?:Reply; busy:boolean;
  fetchSchema:(url:string)=>Promise<Reply>;
  /** Saves the endpoints and returns the new request ids in order, or nothing if saving failed. */
  importSchema:(schema:Schema)=>Promise<string[]|undefined>;
  open:(id:string)=>void; close:()=>void;
}) {
  const [url,edit] = useState(reply?.url ?? address);
  const [schema,show] = useState<Schema>();
  const [imported,mark] = useState<string[]>();
  const [error,fail] = useState("");
  const [pending,wait] = useState(false);
  const live = useRef(true);
  function read(next:Reply) {
    if (next.status >= 400) throw Error("The server returned " + next.status + ". Check the schema address.");
    show(previewSchema(next));
    mark(undefined);
  }
  useEffect(() => {
    live.current = true;
    if (reply) try { read(reply); } catch (e) { fail(commandError(e).message); }
    return () => { live.current = false; };
  },[]);
  async function load() {
    if (pending) return;
    if (!loopback(url)) return fail("Use an HTTP address on this machine, such as http://127.0.0.1:18080/openapi.json.");
    wait(true);
    fail("");
    try {
      const next = await fetchSchema(url);
      if (live.current) read(next);
    } catch (e) { if (live.current) { show(undefined); fail(commandError(e).message); } }
    finally { if (live.current) wait(false); }
  }
  const count = schema?.operations.length ?? 0;
  const noun = count === 1 ? " endpoint" : " endpoints";
  function row(op:Operation, i:number) {
    const cells = <><b data-method={op.method}>{op.method}</b><code>{op.path}</code><span>{op.summary ?? "No summary"}</span>
      <span>{[...op.names.map(name=>name+" (path)"),...(op.query ?? []).map(name=>name+" (query)"),...(op.headers ?? []).map(name=>name+" (header)"),...(op.json?["JSON body"]:[])].join(", ") || "None"}</span></>;
    return imported ? <button key={i} className="schema-row" onClick={() => open(imported[i])}>{cells}<Icon name="chevron" size={14}/></button> :
      <div key={i} className="schema-row">{cells}</div>;
  }
  return <>
    <div className="page-head"><h1>Import OpenAPI</h1><small>{source}</small><div className="spacer"/>
      <button className="btn ghost" onClick={close}>{imported ? "Back to API client" : "Cancel"}</button></div>
    <form className="schema-source" onSubmit={e => { e.preventDefault(); void load(); }}>
      <label className="field">Source URL<input className="mono" aria-label="Source URL" value={url} spellCheck={false} autoComplete="off" disabled={pending}
        placeholder="http://127.0.0.1:8080/openapi.json" onChange={e => { edit(e.target.value); fail(""); }}/></label>
      <button className={schema ? "btn" : "btn primary"} disabled={pending || !url}>{pending ? "Fetching…" : schema ? "Refresh preview" : "Fetch preview"}</button>
    </form>
    <div className="schema-page">
      {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/><div><strong>Preview unavailable</strong>{error}</div></div>}
      {!schema ? <>
        <h2>Review the source URL before fetching</h2>
        <p>Fetching reads the schema from this loopback origin. Importing requires separate approval.</p>
        <div className="banner banner-amber"><Icon name="info" size={18}/><div><strong>Review required</strong>Review the source and operations before saving</div></div>
      </> : <>
        <div className="schema-title"><div><h2>{schema.title}</h2><p>{count} {count === 1 ? "operation" : "operations"}, OpenAPI {schema.version}</p></div>
          <button className="btn primary" disabled={!count || !!imported || busy} onClick={async () => {
            fail("");
            const ids = await importSchema(schema);
            if (ids) mark(ids); else fail("The endpoints could not be saved. Nothing was imported.");
          }}>{imported ? "Imported" : "Import " + count + noun}</button></div>
        <div className="schema-table">
          <div className="schema-row"><span>Method</span><span>Path</span><span>Summary</span><span>Parameters</span></div>
          {schema.operations.map(row)}
        </div>
        <div className="banner banner-amber"><Icon name="info" size={18}/><div><strong>Schema limits</strong>
          Query fields and supported headers start disabled. Replace null values in JSON bodies before sending. Examples, authentication, callbacks and server overrides are skipped.
          {schema.skipped > 0 && " " + schema.skipped + " unsupported " + (schema.skipped === 1 ? "path was" : "paths were") + " skipped."}
          {!loopback(schema.origin) && " Requests will go to " + schema.origin + "."}</div></div>
      </>}
    </div>
    <footer>{schema?.origin ?? "Loopback fetch only"}</footer>
  </>;
}
