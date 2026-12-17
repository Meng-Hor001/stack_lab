import { useState } from "react";
import { demo, engine, type Container } from "../inventory";
import { pinnedIds } from "../domain/workspaces";
import { useWorkspaces } from "../state/Workspaces";
import { ContainerTable } from "../components/ContainerTable";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import type { Page } from "../domain/resources";

type Props = {
  snapshotServer: string;
  rows: Container[];
  time: string;
  error: string;
  header: React.ComponentProps<typeof Header>;
  navigate: (page: Page) => void;
  inspect: (id: string) => void;
};

export function Overview({ snapshotServer, rows, time, error, header, navigate, inspect }: Props) {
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
  const stale = offline && Boolean(snapshotServer);
  return <>
    <Header {...header} />
    <Sidebar page="Overview" navigate={navigate} />
    <main className="flex min-h-0 min-w-0 flex-col">
      <div className="panel-bar flex-wrap h-auto! py-3 border-b border-line">
        <h1>Overview</h1>
        <span className="max-w-64 truncate block! text-soft" title={current?.name}>
          {current ? current.name + " workspace" : "All containers"}
        </span>
        <select className="ml-auto" aria-label="Container scope" value={filtered ? "workspace" : "all"}
          disabled={!current || (offline && !stale)} onChange={e => filter(e.target.value === "workspace")}>
          <option value="all">All containers</option>
          <option value="workspace">This workspace</option>
        </select>
      </div>
      {storeError && <p role="alert" className="text-danger">{storeError}</p>}
      {error && <p role="alert" className="text-danger">{error} Use Refresh to retry.</p>}
      {header.busy && <p role="status">Refreshing inventory…</p>}
      {offline && !stale && !header.busy && !error && <p>Connect an engine or open the demo to see containers.</p>}
      {stale && <p role="status">Last successful snapshot · disconnected. Reconnect to inspect containers or edit references.</p>}
      {(!offline || stale) && <>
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
      </>}
    </main>
  </>;
}
