import { useEffect, useRef, useState } from "react";
import { languages, readCurl, writeCode, type Language, type Pasted } from "../domain/curl";
import type { Draft } from "../domain/requests";
import { Icon } from "./Icon";

/** Shows the request as code. The caller resolves variables, so what is copied is what would be sent. */
export function CopyCode({ draft, withheld, close }: {
  draft: Draft; close: () => void;
  /** A saved credential is used, which only the desktop backend can read. */
  withheld?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [language, choose] = useState<Language>("cURL");
  const [copied, report] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const code = writeCode(language, draft);
  return <dialog ref={dialog} className="sheet" data-wide="true" aria-label="Copy as code" onKeyDown={e => e.stopPropagation()} onClose={close}>
    <div className="sheet-body"><h2>Copy as code</h2>
      <div className="segmented code-languages" role="group" aria-label="Language">{languages.map(name =>
        <button key={name} aria-pressed={language === name} onClick={() => { choose(name); report(""); }}>{name}</button>)}</div>
      <pre className="api-previous" tabIndex={0}>{code}</pre>
      {draft.auth && <p>Your credential is replaced with a placeholder.</p>}
      {withheld && <p>Your saved credential is not included. Add it to the code yourself.</p>}</div>
    <div className="sheet-actions"><span role="status">{copied}</span><div className="spacer"/>
      <button className="btn" onClick={() => dialog.current?.close()}>Close</button>
      <button autoFocus className="btn primary" onClick={async () => {
        try { await navigator.clipboard.writeText(code); report("Copied"); } catch { report("Copy failed. Select the code instead."); }
      }}>Copy</button></div>
  </dialog>;
}

export function PasteCurl({ resolve, open, close }: { resolve: (url: string) => string; open: (pasted: Pasted) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, edit] = useState("");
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
