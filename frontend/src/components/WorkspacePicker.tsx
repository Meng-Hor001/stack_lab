import { recordBackup } from "../state/backupHistory";
import { Icon } from "./Icon";
import { Select } from "./Select";
import { useRef, useState, type ReactNode } from "react";
import { desktop } from "../inventory";
import { useWorkspaces } from "../state/Workspaces";

type Mode = "manage" | "create" | "rename" | "delete";
/** `trigger` replaces the button and can open one of the dialogs directly. */
export function WorkspacePicker({ trigger }: { trigger?: (show: (mode: Mode) => void) => ReactNode } = {}) {
  const { current, data, run, pending, error, clear } = useWorkspaces();
  const [notice, notify] = useState("");
  async function maintain(kind: "restore" | "backup") {
    notify("");
    if (await run({ kind })) {
      recordBackup("Workspace", kind==="restore", "This computer");
      notify(kind === "restore" ?
        "Recovery finished. Existing IDs and names were kept." : "Local backup verified.");
    }
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>("manage");
  const noun = trigger ? "API project" : "workspace";
  const title = mode === "manage" ? (trigger ? "API projects" : "Workspaces") : { create: "Create ", rename: "Rename ", delete: "Delete " }[mode] + noun;
  function show(mode: Mode) {
    setMode(mode);
    notify("");
    if (current) clear();
    dialog.current?.showModal();
  }
  return <>
    {trigger ? trigger(show) : <button className="btn max-w-80" aria-label="Manage workspaces" title={current?.name}
      onClick={() => show("manage")}>
      <b className="truncate">{current?.name ?? "Workspaces"}</b><Icon name="chevronDown" size={14}/>
    </button>}
    <dialog ref={dialog} aria-label={title} onCancel={e => { if (pending) e.preventDefault(); }}
      className="m-auto w-[480px] rounded-2xl border border-edge bg-surface p-7 text-ink whitespace-normal backdrop:bg-black/60">
      <h1>{title}</h1>
      {!desktop && <p className="mx-0">Preview changes last until you reload.</p>}
      {error && <p className="mx-0 text-danger" role="alert">{error}</p>}
      {mode === "manage" ? <>
        {current && data ? <>
          <label className="mt-5 block text-soft">Active {noun}
            <Select className="mt-2 block w-full text-ink" value={current.id} disabled={pending}
              onChange={e => void run({ kind: "select", id: e.target.value })}>
              {data.items.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </label>
          <p className="mx-0">Switching {noun}s keeps the same engine connected.</p>
          <div className="actions">
            <button disabled={pending} onClick={() => setMode("create")}>New {noun}</button>
            <button disabled={pending} onClick={() => setMode("rename")}>Rename</button>
            <button className="text-danger" disabled={pending || data.items.length === 1}
              onClick={() => setMode("delete")}>Delete</button>
          </div>
          {desktop && <div className="mt-5 border-t border-edge pt-3">
            <h2>Local backup</h2>
            <p className="mx-0 text-sm">Save workspace names, API libraries and references on this computer. Recovery adds missing workspaces only.</p>
            <div className="flex gap-2">
              <button disabled={pending} onClick={() => void maintain("backup")}>Back up</button>
              <button disabled={pending} onClick={() => void maintain("restore")}>Recover missing</button>
            </div>
            {notice && !error && <p role="status" className="mx-0 text-mint">{notice}</p>}
          </div>}
        </> : <button disabled={pending} onClick={() => void run({ kind: "list" })}>{pending ? "Loading…" : "Retry"}</button>}
        <button disabled={pending} className="primary mt-6 ml-auto" onClick={() => dialog.current?.close()}>Done</button>
      </> : current && <form key={mode} onSubmit={async e => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name") ?? "");
        const ok = await run(mode === "create" ? { kind: mode, name } :
          mode === "rename" ? { kind: mode, id: current.id, name } : { kind: mode, id: current.id });
        if (ok) setMode("manage");
      }}>
        {mode === "delete" ? <p className="mx-0 break-all">Delete “{current.name}” including its API library, history, credentials and saved references? Docker resources will stay unchanged.</p> :
          <label className="mt-5 block">{trigger ? "API project" : "Workspace"} name
            <input autoFocus required name="name" maxLength={64} disabled={pending}
              defaultValue={mode === "rename" ? current.name : ""} className="mt-2 block w-full" />
          </label>}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" disabled={pending} onClick={() => { clear(); setMode("manage"); }}>Cancel</button>
          <button disabled={pending} className={mode === "delete" ? "text-danger" : "primary"}>{title}</button>
        </div>
      </form>}
    </dialog>
  </>;
}
