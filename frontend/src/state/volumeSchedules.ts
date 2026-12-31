import { useEffect, useState, useSyncExternalStore } from "react";
import type { ScheduleRequest, VolumeSchedule } from "../domain/schedules";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { recordVolumeBackup } from "./backupHistory";

let schedules: readonly VolumeSchedule[] = [];
const listeners = new Set<() => void>();
const read = () => schedules;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function changeSchedules(request: ScheduleRequest) {
  schedules = await runtimeClient("native").volumeSchedule(request);
  for (const item of schedules) if (item.saved) recordVolumeBackup(item.server, item, item.saved * 1000);
  listeners.forEach(listener => listener());
}

/** All schedules, read again every minute while they are on screen. */
export function useSchedules() {
  const list = useSyncExternalStore(subscribe, read, read);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    const load = () => void changeSchedules({ kind: "list" }).then(() => fail(""), reason => fail(commandError(reason).message));
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, []);
  async function stop(id: string) {
    if (busy) return;
    wait(true); fail("");
    try { await changeSchedules({ kind: "remove", id }); }
    catch (reason) { const failure = commandError(reason); if (failure.code !== "cancelled") fail(failure.message); }
    finally { wait(false); }
  }
  return { list, error, busy, stop };
}
