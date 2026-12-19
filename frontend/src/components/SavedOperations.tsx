import {useRef,useState} from "react";
import type {ApiStore} from "../state/useApiLibrary";
import type {SavedOperation} from "../domain/apiLibrary";
import {operationDraft,type OperationDraft} from "../domain/openapi";

export function SavedOperations({store,open}:{store:ApiStore;open:(draft:OperationDraft,source:SavedOperation)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [index,select]=useState(0);
  const [values,set]=useState<string[]>([]);
  const [error,fail]=useState("");
  const specs=store.lib.specs ?? [];
  const spec=specs[index];
  function reset(index:number) {select(index);set([]);fail("");}
  if (!specs.length) return null;
  return <>
    <button className="plain" onClick={()=>{reset(0);dialog.current?.showModal();}}>Operations ({specs.length})</button>
    <dialog ref={dialog} className="api-history" aria-label="Saved OpenAPI operations">
      {spec && <form className="flex flex-col gap-4 p-5" onSubmit={e=>{
        e.preventDefault();
        try { open(operationDraft(spec.origin,spec.operation,values),spec); dialog.current?.close(); }
        catch(e){ fail((e as Error).message); }
      }}>
        <h2>Saved OpenAPI operations</h2>
        <select aria-label="Saved operation" value={index} onChange={e=>reset(Number(e.target.value))}>
          {specs.map((s,i)=><option key={i} value={i}>{s.operation.method} {s.origin}{s.operation.path}</option>)}
        </select>
        <span>{spec.target ? "Container "+spec.target.container.slice(0,12) : "Manual URL"} · {new Date(spec.imported).toLocaleString()}</span>
        {spec.operation.names.map((name,i)=><label key={name}>{name}
          <input required maxLength={128} value={values[i] ?? ""} onChange={e=>{const next=[...values];next[i]=e.target.value;set(next);}}/>
        </label>)}
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={store.busy} onClick={async()=>{
            if (await store.save({...store.lib,specs:specs.filter(s=>s!==spec)})) reset(0);
          }}>Remove operation</button>
          <button type="button" onClick={()=>dialog.current?.close()}>Close</button>
          <button className="primary">Open in new tab</button>
        </div>
      </form>}
    </dialog>
  </>;
}
