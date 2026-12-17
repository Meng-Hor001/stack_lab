import { useState } from "react";
import type { Reply } from "../domain/requests";

export function HttpResponse({ result, pending, error }: { result?: Reply; pending: boolean; error: string }) {
  const [tab, select] = useState("Body");
  const [pretty, format] = useState(false);
  let text = result?.body ?? "";
  if (pretty && text) {
    try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* Keep raw text. */ }
  }
  return <section className="flex min-h-64 min-w-0 flex-col overflow-hidden rounded-lg border border-edge bg-panel">
    <div className="panel-bar border-b border-line overflow-auto">
      <h2>Response</h2>
      {result && <>
        <strong className={result.status >= 400 ? "text-danger" : "text-mint"}>{result.status}</strong>
        <code className="whitespace-nowrap">{result.ms} ms · {result.bytes} B</code>
        {result.truncated && <b className="text-danger">Truncated</b>}
      </>}
    </div>
    {error ? <p role="alert" className="text-danger">{error}</p> : pending ? <p role="status">Sending request…</p> :
      result ? <>
        <code className="mx-5 mt-3 truncate" title={result.url}>{result.url}</code>
        <div className="flex gap-2 px-4 py-2">
          {["Body", "Headers"].map(t => <button key={t} className="plain aria-pressed:text-mint"
            aria-pressed={t === tab} onClick={() => select(t)}>{t}</button>)}
          {tab === "Body" && !result.binary && !result.truncated && result.body &&
            <button className="plain ml-auto text-soft" onClick={() => format(!pretty)}>{pretty ? "Raw" : "Format JSON"}</button>}
        </div>
        <pre className="min-h-0 flex-1 overflow-auto bg-field p-4 text-sm leading-6">
          {tab === "Headers" ? result.headers.map(([k, v]) => k + ": " + v).join("\n") :
            result.binary ? "Binary response · preview unavailable" : text || "(empty response)"}
        </pre>
      </> : <p className="m-auto! p-5">Send a request to see the response</p>}
  </section>;
}
