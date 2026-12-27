import { useState } from "react";
import type { FileField } from "../domain/requests";
import { desktop, pickFiles } from "../inventory";
import { commandError } from "../ipc/errors";
import { bytes } from "../domain/monitoring";
import { Icon } from "./Icon";

/** Files of a form. The desktop opens the picker and keeps the locations. This page only sees names and sizes. */
export function FileFields({ rows, update }: { rows: FileField[]; update: (rows: FileField[]) => void }) {
  const [error, fail] = useState("");
  async function choose(index: number) {
    fail("");
    try {
      const [first, ...more] = await pickFiles();
      if (!first) return;
      const field = rows[index]?.field || rows.at(-1)?.field || "file";
      const next = [...rows.slice(0, index), { field, ...first }, ...more.map(file => ({ field, ...file })), ...rows.slice(index + 1)];
      if (next.length > 20) { fail("Upload up to 20 files in one request."); return; }
      update(next);
    } catch (reason) {
      const problem = commandError(reason);
      if (problem.code !== "cancelled") fail(problem.message);
    }
  }
  return <div className="api-files">
    <h3>Files</h3>
    {rows.map((row, i) => <div key={i}>
      <input aria-label={"File field name " + (i + 1)} autoComplete="off" spellCheck={false} placeholder="Field" value={row.field}
        onChange={e => update(rows.map((old, n) => n === i ? { ...old, field: e.target.value } : old))}/>
      <button type="button" className="btn small" disabled={!desktop} data-missing={!row.id} title={row.name} aria-label={(row.id ? "Change file " : "Choose file ") + row.name} onClick={() => void choose(i)}>
        <Icon name="files" size={14}/><span>{row.id ? row.name : "Choose " + (row.name || "a file")}</span>{row.id && row.size !== undefined && <small>{bytes(row.size).join(" ").trim()}</small>}</button>
      <button type="button" className="icon-btn" aria-label={"Remove file " + (i + 1)} onClick={() => update(rows.filter((_, n) => n !== i))}><Icon name="close" size={14}/></button>
    </div>)}
    <button type="button" className="link api-add" disabled={!desktop || rows.length >= 20} onClick={() => void choose(rows.length)}><Icon name="plus" size={14}/>Add files</button>
    {error && <p className="api-note" role="alert" data-tone="amber">{error}</p>}
    {!desktop && <p className="api-note">Choosing files needs the desktop app.</p>}
  </div>;
}
