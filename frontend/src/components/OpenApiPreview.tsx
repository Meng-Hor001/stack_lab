import { useRef, useState } from "react";
import { operationDraft, previewSchema, type OperationDraft } from "../domain/openapi";
import type { Reply } from "../domain/requests";

export type SaveOperation = (origin:string,op:import("../domain/openapi").Operation,digest:string)=>Promise<boolean>;
export function OpenApiPreview({ reply, open, save }: { save?:SaveOperation; reply: Reply; open: (draft: OperationDraft) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [schema, setSchema] = useState<ReturnType<typeof previewSchema>>();
  const [error, fail] = useState("");
  const [index, select] = useState(0);
  const [values, edit] = useState<string[]>([]);
  const [saved,mark] = useState(false);
  const op = schema?.operations[index];
  function reset(i: number) {
    mark(false);
    select(i);
    edit([]);
    fail("");
  }
  return <>
    <button onClick={() => {
      reset(0);
      setSchema(undefined);
      try { setSchema(previewSchema(reply)); }
      catch (e) { fail((e as Error).message); }
      dialog.current?.showModal();
    }}>OpenAPI</button>
    <dialog ref={dialog} className="api-history" aria-label="OpenAPI preview" onKeyDown={e => e.stopPropagation()}>
      <form className="flex flex-col gap-4 p-5 whitespace-normal" onSubmit={e => {
        e.preventDefault();
        if (!schema || !op) return;
        try {
          open(operationDraft(schema.origin, op, values));
          dialog.current?.close();
        } catch (err) { fail((err as Error).message); }
      }}>
        <h2>OpenAPI preview</h2>
        <code className="break-all">{reply.url.split("?")[0]}</code>
        {schema && <>
          <span>{schema.operations.length} operations · {schema.skipped} unsupported paths or methods</span>
          <span>Uses {schema.origin}. Server overrides, credentials, examples, query parameters and bodies are ignored. External references are never fetched.</span>
          {op && <select aria-label="Operation" value={index} onChange={e => reset(Number(e.target.value))}>
            {schema.operations.map((o,i) => <option key={i} value={i}>{o.method} {o.path}</option>)}
          </select>}
          {op?.names.map((name,i) => <label key={name} className="flex flex-col gap-1">{name}
            <input required maxLength={128} autoComplete="off" value={values[i] ?? ""}
              onChange={e => { const next = [...values]; next[i] = e.target.value; edit(next); fail(""); }}/>
          </label>)}
        </>}
        {error && <span role="alert" className="text-danger">{error}</span>}
        <div className="flex justify-end gap-2">
          {op && schema && save && <button type="button" disabled={saved} onClick={async()=>{
            try {
              const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(reply.body));
              const digest=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
              if (await save(schema.origin,op,digest)) mark(true);
              else fail("Could not save the operation. Check workspace storage.");
            } catch { fail("Could not save the operation."); }
          }}>{saved ? "Saved" : "Save operation"}</button>}
          <button type="button" onClick={() => dialog.current?.close()}>Close</button>
          {op && <button className="primary">Open in new tab</button>}
        </div>
      </form>
    </dialog>
  </>;
}
