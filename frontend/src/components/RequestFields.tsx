import type { Pair } from "../domain/requests";

export function RequestFields({ headers, rows, update }: {
  headers: boolean; rows: Pair[]; update: (pairs: Pair[]) => void;
}) {
  const noun = headers ? "header" : "parameter";
  function edit(index: number, field: 0 | 1, value: string) {
    update(rows.map((row, i): Pair => i !== index ? row :
      field === 0 ? [value, row[1]] : [row[0], value]));
  }
  return <>
    <h2 className="mb-2">{headers ? "Request headers" : "Query parameters"}</h2>
    {rows.map(([name, value], i) => <div className="mb-2 flex items-end gap-3" key={i}>
      <label className="w-52 text-soft">{i === 0 && "Name"}
        <input className="mt-1 block w-full text-ink" aria-label={noun + " name " + (i + 1)}
          placeholder={headers ? "Header name" : "Parameter name"} value={name} onChange={e => edit(i, 0, e.target.value)} />
      </label>
      <label className="w-64 text-soft">{i === 0 && "Value"}
        <input className="mt-1 block w-full text-ink" aria-label={noun + " value " + (i + 1)}
          placeholder={headers ? "Header value" : "Parameter value"} value={value} onChange={e => edit(i, 1, e.target.value)} />
      </label>
      {rows.length > 1 && <button aria-label={"Remove " + noun + " " + (i + 1)}
        onClick={() => update(rows.filter((_, index) => i !== index))}>−</button>}
      {i === rows.length - 1 && <button disabled={rows.length >= (headers ? 64 : 100)}
        onClick={() => update([...rows, ["", ""]])}>Add {noun}</button>}
    </div>)}
    {headers && <small className="text-muted">Use Auth for credentials. Transport headers are managed by StackLab.</small>}
  </>;
}
