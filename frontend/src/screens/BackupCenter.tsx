import { useState, useSyncExternalStore } from "react";
import { ComposeProject } from "../components/ComposeProject";
import { ContainerArchive } from "../components/ContainerArchive";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { VolumeArchive } from "../components/VolumeArchive";
import { ScheduleEntry } from "../components/VolumeSchedules";
import { openBackup } from "../state/restore";
import { useSchedules } from "../state/volumeSchedules";
import { WorkspacePicker } from "../components/WorkspacePicker";
import { resourceRows, volumeBackupBlock, type Page } from "../domain/resources";
import { isRemote, rowKey } from "../domain/runtimes";
import { backupHistory, subscribeBackups, volumeBackupTime } from "../state/backupHistory";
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
  const schedules = useSchedules();
  const history = useSyncExternalStore(subscribeBackups, backupHistory)
    .filter(entry => !restores || entry.action === "Restore");
  const volumes = resourceRows(inventory?.groups ?? [], "Volumes")
    .filter(row => row.target?.kind === "delete_volume");
  const active = volumes.find(row => row.key === volume);
  const saved = active?.target?.kind === "delete_volume" ? volumeBackupTime(active.server, active.target) : undefined;
  const containers = state.rows.filter(row => row.runtime && !isRemote(row.runtime));
  const selected = containers.find(row => rowKey(row) === container);
  const stopped = selected && ["created","exited"].includes(selected.state);
  const busy = state.busy || state.stale;
  return <section className="settings-tool backup-center" aria-label="Backup Center">
    <div className="page-head">
      <h2>Backup Center</h2>
      <div className="spacer"/>
      <button className="icon-btn" aria-label="Refresh backups" title="Refresh" disabled={state.busy} onClick={header.onRefresh}><Icon name="refresh" size={18}/></button>
      <button className="btn primary" disabled={!state.sources.length} onClick={() => void openBackup()}>Restore a backup</button>
    </div>
    <div className="backup-scroll">
      {!state.sources.length && <p role="status">Connect an engine for Docker backups. Workspace backups are available offline.</p>}
      {!!inventory?.failed.length && <p role="alert">Some volume inventories are unavailable. Refresh to retry.</p>}
      <section>
        <h2>Volumes</h2>
        <p>Save the data of a volume now or on a schedule.</p>
        <div className="backup-controls">
          <Select aria-label="Source volume" value={active?.key ?? ""} onChange={e=>pickVolume(e.target.value)}>
            <option value="">Choose a volume</option>
            {volumes.map(row=><option key={row.key} value={row.key}>{row.runtime} · {row.title}</option>)}
          </Select>
          <VolumeArchive header={header} active={active} busy={busy || !!inventory?.refreshing}/>
        </div>
        {active && <small>{volumeBackupBlock(active,true) || "Last backup: "+(saved ? new Date(saved).toLocaleString() : "none yet")}</small>}
        {!!schedules.list.length && <div className="schedule-list"><h3>Scheduled volume backups</h3>
          {schedules.list.map(item=><div key={item.id}><small>{item.place} · {item.name} · Last backup: {new Date(item.saved*1000).toLocaleString()}</small><ScheduleEntry item={item} state={schedules}/></div>)}</div>}
        {schedules.error && <p className="text-danger" role="alert">{schedules.error}</p>}
      </section>
      <section>
        <h2>Containers</h2>
        <p>Save a stopped container to a file. The file is not encrypted. Back up its volumes separately.</p>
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
      <section className="backup-row">
        <div><h2>Compose projects</h2>
          <p>Open a project, then choose Backups to save it with a password, set a schedule or restore it.</p></div>
        <ComposeProject state={state}/>
      </section>
      <section className="backup-row">
        <div><h2>Workspaces</h2>
          <p>Back up or recover your API collections from the workspace menu.</p></div>
        <WorkspacePicker/>
      </section>
      <section>
        <div className="backup-controls">
          <h2>Done since StackLab opened</h2>
          {(!!history.length || restores) && <label className="backup-filter"><input type="checkbox" className="sl-check" checked={restores} onChange={e=>filter(e.target.checked)}/>Restores only</label>}
        </div>
        {history.length === 0 && <p>No {restores ? "restores" : "backups or restores"} yet.</p>}
        {history.map((entry,i)=><div className="backup-entry" key={i}>
          <time>{new Date(entry.time).toLocaleTimeString()}</time>
          <strong>{entry.kind} · {entry.action}</strong><span>{entry.target}</span>
        </div>)}
      </section>
    </div>
  </section>;
}
