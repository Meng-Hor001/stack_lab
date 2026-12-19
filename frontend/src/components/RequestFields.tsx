import { Icon } from "./Icon";
import type { Pair } from "../domain/requests";

export function RequestFields({ headers, rows, update, disabled, setDisabled, form }: {
  disabled:number[]; setDisabled:(next:number[]) => void;
  form?:boolean; headers: boolean; rows: Pair[]; update: (pairs: Pair[]) => void;
}) {
  const noun = headers ? "header" : form ? "field" : "parameter";
  function edit(index: number, field: 0 | 1, value: string) {
    update(rows.map((row, i): Pair => i !== index ? row :
      field === 0 ? [value, row[1]] : [row[0], value]));
  }
  function remove(i:number) {
    setDisabled(disabled.filter(n => n !== i).map(n => n > i ? n-1 : n));
    update(rows.length === 1 ? [["",""]] : rows.filter((_,index) => index !== i));
  }
  return <>
    <div className="api-fields">
      <div><div/><b>Name</b><b>Value</b></div>
      {rows.map(([name,value],i) => <div key={i} data-off={disabled.includes(i)}>
        <input className="sl-check" type="checkbox" aria-label={"Enable " + noun + " " + (i+1)}
          checked={!disabled.includes(i)} onChange={e => setDisabled(e.target.checked ? disabled.filter(n => n !== i) : [...disabled,i])}/>
        <input aria-label={noun + " name " + (i+1)} autoComplete="off" spellCheck={false}
          placeholder={headers ? "Header" : form ? "Field" : "Parameter"} value={name} onChange={e => edit(i,0,e.target.value)}/>
        <input aria-label={noun + " value " + (i+1)} autoComplete="off" spellCheck={false}
          placeholder="Value" value={value} onChange={e => edit(i,1,e.target.value)}/>
        <button className="plain" disabled={rows.length === 1 && !name && !value}
          aria-label={"Remove " + noun + " " + (i+1)}
          onClick={() => remove(i)}>
          <Icon name="close" size={14}/>
        </button>
      </div>)}
    </div>
    <button className="plain mt-2 text-mint" disabled={rows.length >= (headers ? 64 : 100)}
      onClick={() => update([...rows, ["",""]])}><Icon name="plus" size={15}/>Add {noun}</button>
    {headers && <p className="mx-0 text-sm">Use Auth for credentials. StackLab manages transport headers.</p>}
  </>;
}
