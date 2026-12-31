import { often, type VolumeSchedule } from "../domain/schedules";
import { openBackup } from "../state/restore";
import type { useSchedules } from "../state/volumeSchedules";

export function ScheduleEntry({ item, state }: { item: VolumeSchedule; state: ReturnType<typeof useSchedules> }) {
  return <div className="schedule-entry">
    <div>
      <strong>{often[item.hours]}</strong>
      <span>Keeps the newest {item.keep} in {item.folder}{item.locked ? " · Password protected" : " · No password"}</span>
      {item.message && <span className="text-danger" role="alert">Last try failed: {item.message}</span>}
    </div>
    {!!item.saved && <button className="btn small" onClick={() => void openBackup(item.id)}>Restore latest</button>}
    <button className="btn small" disabled={state.busy} onClick={() => void state.stop(item.id)}>Stop schedule…</button>
  </div>;
}
