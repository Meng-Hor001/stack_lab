import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { jsonNewline, jsonStatus, minifyJson, prettyJson } from "../domain/json";
import { Icon } from "./Icon";
import "./JsonEditor.css";

import { jsonSyntax } from "./JsonSyntax";

export function JsonEditor({value, change}: {value:string; change:(text:string)=>void}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const paint = useRef<HTMLPreElement>(null);
  const [error, fail] = useState("");
  const [replacement, offer] = useState<string>();
  const status = useMemo(() => jsonStatus(value), [value]);
  const bytes = useMemo(() => new TextEncoder().encode(value).length, [value]);
  const lines = useMemo(() => value.split("\n").length, [value]);
  const rich = value.length <= 64000 && lines <= 4000 && !value.includes("\r");
  const colored = useMemo(() => rich ? jsonSyntax(value) : null, [rich,value]);
  function syncScroll() {
    const area = field.current;
    if (!area) return;
    if (paint.current) {
      paint.current.style.width = area.clientWidth + "px";
      paint.current.style.height = area.clientHeight + "px";
      paint.current.scrollTop = area.scrollTop;
      paint.current.scrollLeft = area.scrollLeft;
    }
    if (gutter.current) gutter.current.scrollTop = area.scrollTop;
  }
  useLayoutEffect(syncScroll, [value, error, replacement]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(syncScroll);
    observer.observe(field.current!);
    return () => observer.disconnect();
  }, []);
  function update(next:string) {
    offer(undefined);
    fail("");
    change(next);
  }
  function transform(pretty:boolean) {
    const next = pretty ? prettyJson(value) : minifyJson(value);
    if (next === undefined) {
      fail(pretty ? "Format needs valid JSON up to 256,000 characters and 40 levels." : "Minify needs valid JSON.");
      return;
    }
    update(next);
    field.current?.focus();
  }
  async function load(input:HTMLInputElement) {
    const selected = input.files?.[0];
    input.value = "";
    if (!selected) return;
    offer(undefined);
    fail("");
    if (selected.size > 1048576) return fail("Choose a JSON file up to 1 MiB.");
    try {
      const text = new TextDecoder("utf-8", {fatal:true}).decode(await selected.arrayBuffer());
      JSON.parse(text);
      offer(text.replace(/\r\n?/g,"\n"));
    } catch { fail("Choose a valid UTF-8 JSON file. Your draft is unchanged."); }
  }
  return <div className="json-editor">
    <div className="json-tools">
      <button type="button" disabled={!value} onClick={() => transform(true)}>Format</button>
      <button type="button" disabled={!value} onClick={() => transform(false)}>Minify</button>
      <button type="button" className="ml-auto" onClick={() => file.current?.click()}><Icon name="importFile"/>Import</button>
      <input type="file" hidden ref={file} accept=".json,application/json" aria-label="Import JSON file"
        onChange={e => void load(e.currentTarget)}/>
    </div>
    {replacement !== undefined && <div className="json-tools">
      Replace body with imported JSON?
      <button onClick={() => update(replacement)}>Replace</button>
      <button onClick={() => offer(undefined)}>Cancel</button>
    </div>}
    {error && <div role="alert" className="text-danger px-3 py-1">{error}</div>}
    <div className="json-code">
      {rich && <pre ref={gutter} aria-hidden="true">{Array.from({length:lines},(_,i)=>i+1).join("\n")}</pre>}
      <div>
        {rich && <pre ref={paint} aria-hidden="true">{colored}{"\n"}</pre>}
        <textarea ref={field} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-label="Request body" aria-invalid={status.startsWith("Invalid")} data-rich={rich}
          placeholder={'{\n  "id": 1\n}'} value={value} onChange={e => update(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={e => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
            const area = e.currentTarget;
            const pos = area.selectionStart;
            if (pos !== area.selectionEnd || value.includes("\r")) return;
            if (!["Enter","{","[","]","}"].includes(e.key)) return;
            const line = value.slice(value.lastIndexOf("\n",pos-1)+1,pos);
            if (((line.replace(/\\./g, "").match(/"/g)?.length ?? 0) % 2) === 1) return;
            if ((e.key === "}" || e.key === "]") && value[pos] === e.key) {
              e.preventDefault();
              area.setSelectionRange(pos+1,pos+1);
              return;
            }
            const close = e.key === "{" ? "}" : e.key === "[" ? "]" : "";
            if (e.key !== "Enter" && !(close && (!value[pos] || /[\s,}\]]/.test(value[pos])))) return;
            e.preventDefault();
            const edit = close ? {insert:e.key+close,cursor:pos+1} : jsonNewline(value,pos);
            area.setRangeText(edit.insert,pos,pos,"end");
            area.setSelectionRange(edit.cursor,edit.cursor);
            update(area.value);
          }}/>
      </div>
    </div>
    <div className="json-status">
      <strong role="status" className={status.startsWith("Invalid") ? "text-danger" : status === "Valid JSON" ? "text-mint" : ""}>{status}</strong>
      <small className={bytes > 1048576 ? "text-danger" : ""}>{bytes.toLocaleString()} B</small>
    </div>
  </div>;
}
