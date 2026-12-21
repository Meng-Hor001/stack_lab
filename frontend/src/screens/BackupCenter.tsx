import { useState, useSyncExternalStore } from "react";
import { ComposeProject } from "../components/ComposeProject";
import { ContainerArchive } from "../components/ContainerArchive";
import { Select } from "../components/Select";
import { VolumeArchive } from "../components/VolumeArchive";
import { WorkspacePicker } from "../components/WorkspacePicker";
import { resourceRows, volumeBackupBlock, type Page } from "../domain/resources";
import { isRemote, rowKey } from "../domain/runtimes";
import { backupHistory, subscribeBackups } from "../state/backupHistory";
import type { Session } from "../state/session";
import type { useInventory } from "../state/useInventory";
import type { ResourceSnapshot } from "../state/useOverview";
import "./BackupCenter.css";

type Props = {
  state: ReturnType<typeof useInventory>;
  inventory?: ResourceSnapshot;
  header: Session;
  navigate: (page: Page) => void;
};

export function BackupCenter({state, inventory, header, navigate}: Props) {
  const [volume, pickVolume] = useState("");
  const [container, pickContainer] = useState("");
  const [saving, save] = useState<typeof state.rows[number]>();
  const [restores, filter] = useState(false);
  const history = useSyncExternalStore(subscribeBackups, backupHistory)
    .filter(entry => !restores || entry.action === "Restore");
  const volumes = resourceRows(inventory?.groups ?? [], "Volumes")
    .filter(row => row.target?.kind === "delete_volume");
  const active = volumes.find(row => row.key === volume);
  const containers = state.rows.filter(row => row.runtime && !isRemote(row.runtime));
  const selected = containers.find(row => rowKey(row) === container);
  const stopped = selected && ["created","exited"].includes(selected.state);
  const busy = state.busy || state.stale;
  return <main className="screen backup-center">
    <div className="page-head">
      <h1>Backup Center</h1>
      <div className="spacer"/>
      <button className="btn" onClick={header.openCenter}>Engine Center</button>
      <button className="btn" disabled={state.busy} onClick={header.onRefresh}>Refresh</button>
    </div>
    <div className="backup-scroll">
      {!state.sources.length && <p role="status">Connect an engine for Docker backups. Workspace backups are available offline.</p>}
      {!!inventory?.failed.length && <p role="alert">Some volume inventories are unavailable. Refresh to retry.</p>}
      <section>
        <h2>Named volumes</h2>
        <p>Save an unencrypted .slvolume file on this computer or restore to a new volume. Connect Remote Docker in Engine Center to transfer over SSH.</p>
        <div className="backup-controls">
          <Select aria-label="Source volume" value={active?.key ?? ""} onChange={e=>pickVolume(e.target.value)}>
            <option value="">Choose a volume</option>
            {volumes.map(row=><option key={row.key} value={row.key}>{row.runtime} · {row.title}</option>)}
          </Select>
          <VolumeArchive header={header} active={active} busy={busy || !!inventory?.refreshing}/>
        </div>
        {active && <small>{volumeBackupBlock(active) || "Keep attached containers stopped during backup."}</small>}
      </section>
      <section>
        <h2>Local containers</h2>
        <p>Save a stopped container to an unencrypted .slbackup file. Back up mounted data separately.</p>
        <div className="backup-controls">
          <Select aria-label="Source container" value={selected ? container : ""} onChange={e=>pickContainer(e.target.value)}>
            <option value="">Choose a container</option>
            {containers.map(row=><option key={rowKey(row)} value={rowKey(row)}>{row.runtime?.label} · {row.name} · {row.state}</option>)}
          </Select>
          <button className="btn" disabled={busy || !stopped} onClick={()=>save(selected)}>Back up</button>
          <ContainerArchive state={state} backup={saving} close={()=>save(undefined)} volumes={()=>navigate("Volumes")}/>
        </div>
        {selected && !stopped && <small>Stop the container before backing it up.</small>}
        {state.notice && <p role="status">{state.notice}</p>}
      </section>
      <section>
        <h2>Compose projects and schedules</h2>
        <p>Open a local project and choose Backups to create a password-protected archive or schedule. Choose Backups without opening YAML to review history and restore.</p>
        <ComposeProject state={state}/>
      </section>
      <section>
        <h2>Workspaces</h2>
        <p>Open your workspace menu to back up API libraries and workspace names or recover missing workspaces.</p>
        <WorkspacePicker/>
      </section>
      <section>
        <div className="backup-controls">
          <h2>Completed this session</h2>
          <label><input type="checkbox" checked={restores} onChange={e=>filter(e.target.checked)}/> Restores only</label>
        </div>
        {history.length === 0 && <p>No completed {restores ? "restores" : "backups or restores"} yet.</p>}
        {history.map((entry,i)=><div className="backup-entry" key={i}>
          <time>{new Date(entry.time).toLocaleTimeString()}</time>
          <strong>{entry.kind} · {entry.action}</strong><span>{entry.target}</span>
        </div>)}
      </section>
    </div>
  </main>;
}
