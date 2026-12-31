import { useEffect, useRef, useState } from "react";
import { readCurl, type Pasted } from "../domain/curl";
import { Icon } from "./Icon";

export function PasteCurl({ start = "", resolve, open, close }: { start?: string; resolve: (url: string) => string; open: (pasted: Pasted) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, edit] = useState(start);
  useEffect(() => { dialog.current?.showModal(); }, []);
  let pasted: Pasted | undefined, error = "";
  if (text.trim()) try { pasted = readCurl(text, resolve); } catch (reason) { error = (reason as Error).message; }
  const { template, auth } = pasted ?? {};
  return <dialog ref={dialog} className="sheet" data-wide="true" aria-label="Paste cURL" onKeyDown={e => e.stopPropagation()} onClose={close}>
    <form onSubmit={e => { e.preventDefault(); if (pasted) { open(pasted); dialog.current?.close(); } }}>
      <div className="sheet-body library-form"><h2>Paste a cURL command</h2>
        <label className="field">Command<textarea className="mono" autoFocus rows={7} spellCheck={false} autoComplete="off" value={text} onChange={e => edit(e.target.value)}
          placeholder={"curl http://127.0.0.1:18080/orders \\\n  -H 'Accept: application/json'"}/></label>
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
        {template && <dl className="sheet-facts"><div><dt>Request</dt><dd>{template.method} {template.url}</dd></div>
          <div><dt>Headers</dt><dd>{template.headers.length}</dd></div>
          <div><dt>Body</dt><dd>{{ none: "None", json: "JSON", raw: "Text", form: "Form", multipart: "Upload" }[template.format]}</dd></div>
          {auth && <div><dt>Credential</dt><dd>Moved to Auth. It is not saved</dd></div>}</dl>}
        {pasted?.notes.map(note => <small key={note}>{note}</small>)}
        <small>Nothing is sent until you press Send.</small></div>
      <div className="sheet-actions"><div className="spacer"/><button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="btn primary" disabled={!pasted}>Open request</button></div>
    </form>
  </dialog>;
}
