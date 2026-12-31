import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { arrangeJson, checkJson, jsonNewline, minifyJson, prettyJson, repairJson, shiftLines } from "../domain/json";
import { bytes as sized } from "../domain/monitoring";
import { Icon } from "./Icon";
import "./JsonEditor.css";

import { jsonSyntax } from "./JsonSyntax";

export function JsonEditor({value, change}: {value:string; change:(text:string)=>void}) {
  const statusId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const paint = useRef<HTMLPreElement>(null);
  const [error, fail] = useState("");
  const [replacement, offer] = useState<string>();
  const check = useMemo(() => checkJson(value), [value]);
  const leaving = useRef(false);
  const bytes = useMemo(() => new TextEncoder().encode(value).length, [value]);
  const lines = useMemo(() => value.split("\n").length, [value]);
  const rich = value.length <= 64000 && lines <= 4000 && !value.includes("\r");
  const colored = useMemo(() => rich ? jsonSyntax(value,true) : null, [rich,value]);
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
  /** Edits through the browser, so Ctrl+Z can undo it. */
  function write(start:number, end:number, text:string, from?:number, to = from) {
    const area = field.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(start,end);
    let done = false;
    if (text.length < 100_000) try { done = document.execCommand(text ? "insertText" : "delete",false,text); } catch { /* Written below. */ }
    if (!done) { area.setRangeText(text,start,end,"end"); update(area.value); }
    if (from !== undefined) area.setSelectionRange(from,to!);
  }
  function replaceAll(next:string) {
    if (next !== value) write(0,field.current!.value.length,next,0);
    field.current?.focus();
  }
  function show(offset:number) {
    const area = field.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(offset,offset);
    area.scrollTop = Math.max(0,area.value.slice(0,offset).split("\n").length - 4) * 22;
    area.scrollLeft = 0;
  }
  function repair() {
    const next = repairJson(value);
    replaceAll(next);
    const left = checkJson(next).problem;
    if (left) show(left.offset);
  }
  function transform(pretty:boolean) {
    const next = arrangeJson(value,pretty ? prettyJson : minifyJson);
    if (next === undefined) {
      if (check.problem) return show(check.problem.offset);
      fail(pretty ? "Format works with valid JSON up to 256,000 characters and 40 levels." : "Minify works with valid JSON.");
      return;
    }
    fail("");
    replaceAll(next);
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
      const next = text.replace(/\r\n?/g,"\n");
      if (field.current?.value.trim()) offer(next); else replaceAll(next);
    } catch { fail("Choose a valid UTF-8 JSON file. Your draft is unchanged."); }
  }
  return <div className="json-editor">
    <div className="json-tools">
      <button type="button" disabled={!value.trim()} title="Put each value on its own line" onClick={() => transform(true)}>Format</button>
      <button type="button" disabled={!value.trim()} title="Remove the spaces and line breaks" onClick={() => transform(false)}>Minify</button>
      <button type="button" className="ml-auto" title="Use a JSON file as the body" onClick={() => file.current?.click()}><Icon name="importFile" size={16}/>Open file</button>
      <input type="file" hidden ref={file} accept=".json,application/json" aria-label="Import JSON file"
        onChange={e => void load(e.currentTarget)}/>
    </div>
    {replacement !== undefined && <div className="json-tools json-ask" role="alert">
      <span>Replace the text below with this file?</span>
      <button type="button" onClick={() => { const next = replacement; offer(undefined); replaceAll(next); }}>Replace</button>
      <button type="button" onClick={() => offer(undefined)}>Keep mine</button>
    </div>}
    {error && <div role="alert" className="text-danger px-3 py-1">{error}</div>}
    <div className="json-code">
      {rich && <pre ref={gutter} aria-hidden="true">{gutterLines(lines,check.line)}</pre>}
      <div>
        {rich && <pre ref={paint} aria-hidden="true">{colored}{"\n"}</pre>}
        <textarea ref={field} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-label="Request body" aria-invalid={check.state === "invalid"} aria-describedby={statusId} data-rich={rich}
          placeholder="Type or paste JSON" value={value} onChange={e => update(e.target.value)}
          onScroll={syncScroll} onBlur={() => { leaving.current = false; }}
          onKeyDown={e => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
            const area = e.currentTarget;
            const pos = area.selectionStart;
            const text = area.value;
            // Escape, then Tab, leaves the editor for people who use only the keyboard.
            if (e.key === "Escape") { leaving.current = true; return; }
            if (e.key === "Tab" && !leaving.current) {
              e.preventDefault();
              if (pos === area.selectionEnd && !e.shiftKey) return write(pos,pos,"  ");
              const {from,to,insert} = shiftLines(text,pos,area.selectionEnd,e.shiftKey);
              if (insert === text.slice(from,to)) return;
              const moved = Math.max(from,pos + insert.length - (to-from));
              return pos === area.selectionEnd ? write(from,to,insert,moved) : write(from,to,insert,from,from+insert.length);
            }
            if (e.key !== "Shift") leaving.current = false;
            if (pos !== area.selectionEnd) return;
            if (e.key === "Backspace" && pos && ["{}","[]",'""'].includes(text.slice(pos-1,pos+1)) && text[pos-2] !== "\\") {
              e.preventDefault();
              return write(pos-1,pos+1,"");
            }
            if (!["Enter","{","[","]","}",'"'].includes(e.key)) return;
            const line = text.slice(text.lastIndexOf("\n",pos-1)+1,pos);
            const inside = ((line.replace(/\\./g, "").match(/"/g)?.length ?? 0) % 2) === 1;
            if (inside && (e.key !== '"' || line.endsWith("\\"))) return;
            if ((e.key === "}" || e.key === "]" || inside) && text[pos] === e.key) {
              e.preventDefault();
              area.setSelectionRange(pos+1,pos+1);
              return;
            }
            const close = inside ? "" : e.key === "{" ? "}" : e.key === "[" ? "]" : e.key === '"' ? '"' : "";
            if (e.key !== "Enter" && !(close && (!text[pos] || /[\s,}\]]/.test(text[pos])))) return;
            e.preventDefault();
            const edit = close ? {insert:e.key+close,cursor:pos+1} : jsonNewline(text,pos);
            write(pos,pos,edit.insert,edit.cursor);
          }}/>
      </div>
    </div>
    <div className="json-status">
      <span id={statusId} role="status" data-tone={check.state === "invalid" ? "danger" : check.state === "valid" ? "mint" : undefined}>
        {check.state === "valid" && <Icon name="check" size={14}/>}
        {check.problem ? <button type="button" title="Go to this place" onClick={() => show(check.problem!.offset)}>{check.text}</button> : check.text}</span>
      {check.problem?.fix && <button type="button" className="json-fix" title="Repair commas, quotes, comments and brackets" onClick={repair}>Fix</button>}
      {bytes > 0 && <small className={bytes > 1048576 ? "text-danger" : ""}>{sized(bytes).join(" ")}</small>}
    </div>
  </div>;
}
function gutterLines(lines:number, bad?:number) {
  const run = (from:number, to:number) => Array.from({length:Math.max(0,to-from+1)},(_,i) => from+i).join("\n");
  if (!bad || bad > lines) return run(1,lines);
  return <>{run(1,bad-1)}{bad > 1 && "\n"}<b>{bad}</b>{bad < lines && "\n"}{run(bad+1,lines)}</>;
}
