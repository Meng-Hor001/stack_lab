import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { helperImage, needsHelper, type ResourceRow } from "../domain/resources";
import type { Runtime } from "../domain/runtimes";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { backupHistory, subscribeBackups, volumeBackupTime } from "../state/backupHistory";
import { scheduleOf } from "../domain/schedules";
import { useSchedules } from "../state/volumeSchedules";
import { ScheduleEntry } from "./VolumeSchedules";
import { FileBrowser } from "./ContainerFiles";
import "../screens/Containers.css";
import "./ImageReview.css";

/** The date of the last backup and a read-only look inside a volume. */
export function VolumeFiles({ row, source, refresh }: { row: ResourceRow; source?: Runtime; refresh: () => void }) {
  const [open, show] = useState(false);
  const [ready, prepare] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const schedules = useSchedules();
  const schedule = scheduleOf(schedules.list, row);
  const dialog = useRef<HTMLDialogElement>(null);
  useSyncExternalStore(subscribeBackups, backupHistory, backupHistory);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  const volume = row.target?.kind === "delete_volume" ? row.target : undefined;
  if (!volume) return null;
  const saved = volumeBackupTime(row.server, volume);
  const missing = needsHelper(source) && !ready;
  async function download() {
    if (!source || busy) return;
    wait(true); fail("");
    try {
      await runtimeClient(source.engine).resourceAction(source.server, { kind: "pull_image", reference: helperImage });
      prepare(true);
      refresh();
    } catch (reason) { const failure = commandError(reason); if (failure.code !== "cancelled") fail(failure.message); }
    finally { wait(false); }
  }
  return <section className="image-review">
    <h3>Files and backup</h3>
    <p>Last backup: {saved ? new Date(saved).toLocaleString() : "none yet"}</p>
    {schedule && <ScheduleEntry item={schedule} state={schedules}/>}
    {schedules.error && <p className="text-danger" role="alert">{schedules.error}</p>}
    <div className="res-actions"><button disabled={!source} onClick={() => show(true)}>Browse files</button></div>
    <dialog ref={dialog} className="sheet" data-wide="true" aria-label={"Files in " + row.title}
      onCancel={event => { event.preventDefault(); if (!busy) show(false); }}>
      {open && source && <>
        <div className="sheet-body">
          <h2>Files in {row.title}</h2>
          <p>You can look at files here, but not change them.</p>
          {missing ? <>
            <p>StackLab needs the small image alpine:3.21 to read volumes. It is not on {source.label} yet.</p>
            <button className="btn primary" disabled={busy} onClick={() => void download()}>{busy ? "Downloading…" : "Download alpine:3.21"}</button>
            {error && <p className="text-danger" role="alert">{error}</p>}
          </> : <FileBrowser disabled={false} note="" engine={source.engine}
            read={(operation, path) => runtimeClient(source.engine).volumeFiles(source.server, volume.name, operation, path)}/>}
        </div>
        <div className="sheet-actions"><button className="btn" disabled={busy} onClick={() => show(false)}>Close</button></div>
      </>}
    </dialog>
  </section>;
}
