import { Select } from "./Select";
import { useState, type RefObject } from "react";
import { demo, engine, type Container } from "../inventory";
import { pinnedIds } from "../domain/workspaces";
import { useWorkspaces } from "../state/Workspaces";
import { ContainerTable } from "./ContainerTable";

type Props = {
  dialog: RefObject<HTMLDialogElement | null>;
  rows: Container[]; snapshotServer: string; time: string;
  header: { busy: boolean; server: string }; inspect: (id: string) => void;
};
export function WorkspaceReferences({dialog, rows, snapshotServer, time, header, inspect}: Props) {
  const { data, current, pending, run, error: storeError } = useWorkspaces();
  const [filtered, filter] = useState(false);
  const scope = JSON.stringify([demo ? "demo" : engine, snapshotServer]);
  const pins = pinnedIds(data, scope);
  const [status, setStatus] = useState("");
  const grouped = filtered ? rows.filter(r => pins.has(r.id)) : rows;
  const visible = status ? grouped.filter(r => r.state === status) : grouped;
  const running = grouped.filter(r => r.state === "running").length;
  const stopped = grouped.filter(r => r.state === "exited").length;
  const other = grouped.length - running - stopped;
  const offline = !header.server;
  const missing = [...pins].filter(id => !rows.some(r => r.id === id));


  return <dialog ref={dialog} aria-label="Workspace containers"
    className="m-auto w-[1120px] max-w-[95vw] rounded-lg border border-edge bg-panel text-ink backdrop:bg-black/60">
    <div className="flex items-center gap-3 border-b border-line p-4">
      <h2 className="truncate">{current?.name} workspace</h2>
      <Select className="ml-auto" aria-label="Container scope" value={filtered ? "workspace" : "all"}
        disabled={!current} onChange={e => filter(e.target.value === "workspace")}>
        <option value="all">All containers</option><option value="workspace">This workspace</option>
      </Select>
      <button onClick={() => dialog.current?.close()}>Close</button>
    </div>
    {storeError && <p role="alert" className="text-danger">{storeError}</p>}
        <div className="flex flex-wrap items-center gap-5 px-5 py-4 text-soft">
          <button className="plain text-ink aria-pressed:bg-raised!" aria-pressed={!status}
            onClick={() => setStatus("")}>{grouped.length} {grouped.length === 1 ? "container" : "containers"}</button>
          <button className="plain text-mint aria-pressed:bg-raised!" aria-pressed={status === "running"}
            onClick={() => setStatus("running")}>{running} running</button>
          <button className="plain aria-pressed:bg-raised!" aria-pressed={status === "exited"}
            onClick={() => setStatus("exited")}>{stopped} stopped</button>
          {other > 0 && <span>{other} other</span>}
          <code className="ml-auto">Snapshot　{time}</code>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {visible.length ? <ContainerTable visible={visible} row={undefined}
            select={inspect} busy={header.busy || offline}
            workspace={current && { pins, pending, toggle: container => void run({
              kind: "pin", scope, id: current.id, container, enabled: !pins.has(container)
            }) }} /> :
            <p>{status ? "No matching containers. Select the total count to clear the status filter." : filtered ? "No matching containers. Choose All containers and use Add to group services here." : "This engine has no containers."}</p>}
          {missing.length > 0 && current && <details className="m-5 text-soft">
            <summary className="cursor-pointer">{missing.length} workspace references missing from this snapshot</summary>
            {missing.map(container => <div key={container} className="mt-2 flex items-center gap-3">
              <code>{container.slice(0, 12)}</code>
              <button disabled={offline || pending || header.busy} onClick={() => void run({
                kind: "pin", scope, id: current.id, container, enabled: false
              })}>Remove reference</button>
            </div>)}
          </details>}
        </div>
        <footer className="border-t border-line">Select a container to inspect it. Adding or removing a reference leaves Docker unchanged.</footer>
  </dialog>;
}
