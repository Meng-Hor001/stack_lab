import { Icon } from "./Icon";
import { useState, type ClipboardEvent } from "react";
import { pastedRows, readRows, writeRows, type Pair } from "../domain/requests";

export function RequestFields({ headers, rows, update, disabled, setDisabled, form }: {
  disabled:number[]; setDisabled:(next:number[]) => void;
  form?:boolean; headers: boolean; rows: Pair[]; update: (pairs: Pair[]) => void;
}) {
  const noun = headers ? "header" : form ? "field" : "parameter";
  const most = headers ? 64 : 100;
  const [bulk, showBulk] = useState<string>();
  // Names with a colon and values with a line break do not fit on one line.
  const plain = rows.every(([key, value]) => !key.includes(":") && !key.startsWith("//") && !/[\r\n]/.test(key + value));
  const title = headers ? "Headers" : form ? "Form fields" : "Query parameters";
  if (bulk !== undefined) return <div className="api-table">
    <div className="api-table-head"><h3>{title}</h3><button type="button" className="link" onClick={() => showBulk(undefined)}>Back to table</button></div>
    <textarea className="mono api-bulk" autoFocus spellCheck={false} aria-label={"Edit all " + noun + "s"} value={bulk}
      placeholder={headers ? "Accept: application/json\n// X-Debug: 1" : "page: 1\n// sort: name"} onChange={e => {
        const next = readRows(e.target.value, most);
        showBulk(e.target.value); update(next.rows); setDisabled(next.disabled);
      }}/>
    <p className="api-note">One per line, as name: value. Start a line with // to turn it off.</p>
  </div>;
  // An empty row always waits at the end. It joins the list when something is typed in it.
  const last = rows.at(-1);
  const shown: Pair[] = (!last || last[0] || last[1]) && rows.length < most ? [...rows, ["",""]] : rows;
  function edit(index: number, field: 0 | 1, value: string) {
    update(shown.slice(0, Math.max(rows.length, index + 1)).map((row, i): Pair => i !== index ? row :
      field === 0 ? [value, row[1]] : [row[0], value]));
  }
  function paste(e: ClipboardEvent<HTMLInputElement>, index: number) {
    if (shown[index][0] || shown[index][1]) return;
    const found = pastedRows(e.clipboardData.getData("text/plain"), headers, most - rows.length + (index < rows.length ? 1 : 0));
    if (!found) return;
    e.preventDefault();
    const extra = found.rows.length - 1;
    setDisabled([...disabled.filter(n => n !== index).map(n => n > index ? n + extra : n), ...found.disabled.map(n => n + index)]);
    update([...rows.slice(0, index), ...found.rows, ...rows.slice(index + 1)]);
  }
  function remove(i:number) {
    setDisabled(disabled.filter(n => n !== i).map(n => n > i ? n-1 : n));
    update(rows.length === 1 ? [["",""]] : rows.filter((_,index) => index !== i));
  }
  return <div className="api-table">
    <div className="api-table-head"><h3>{title}</h3>
      <button type="button" className="link" disabled={!plain} title={plain ? "Edit all rows as text" : "A row has a colon or line break that does not fit"}
        onClick={() => showBulk(writeRows(rows, disabled))}>Bulk edit</button></div>
    <div className="api-fields" data-kind={noun}>
      <div className="api-fields-head" aria-hidden="true"><span/><span>Name</span><span>Value</span><span/></div>
      {shown.map(([name,value],i) => { const empty = !name && !value; return <div key={i} data-off={!empty && disabled.includes(i)} data-empty={empty}>
        <input className="sl-check" type="checkbox" disabled={empty} aria-label={"Enable " + noun + " " + (i+1)}
          checked={!disabled.includes(i)} onChange={e => setDisabled(e.target.checked ? disabled.filter(n => n !== i) : [...disabled,i])}/>
        <input aria-label={noun + " name " + (i+1)} autoComplete="off" spellCheck={false} onPaste={e => paste(e,i)}
          placeholder={i === shown.length-1 ? "Add " + noun : "Name"} value={name} onChange={e => edit(i,0,e.target.value)}/>
        <input aria-label={noun + " value " + (i+1)} autoComplete="off" spellCheck={false}
          placeholder="Value" value={value} onChange={e => edit(i,1,e.target.value)}/>
        <button className="icon-btn" type="button" disabled={empty && i === shown.length-1} title="Remove"
          aria-label={"Remove " + noun + " " + (i+1)} onClick={() => remove(i)}><Icon name="close" size={14}/></button>
      </div>; })}
    </div>
  </div>;
}
