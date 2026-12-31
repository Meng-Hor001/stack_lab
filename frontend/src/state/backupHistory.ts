// Keep only successful operations in memory. Never store paths or credentials.
type Entry = {
  kind: "Volume" | "Container" | "Project" | "Workspace";
  action: "Backup" | "Restore";
  target: string;
  time: number;
};
let entries: readonly Entry[] = [];
const listeners = new Set<() => void>();

const datesKey = "stacklab.volumeBackups";
type Volume = { name: string; created: string };
// The creation time keeps a replacement volume from inheriting the date of the old one.
const volumeKey = (server: string, volume: Volume) => JSON.stringify([server, volume.name, volume.created]);
function dates(): Record<string, number> {
  try { return JSON.parse(globalThis.window?.localStorage.getItem(datesKey) ?? "{}") ?? {}; } catch { return {}; }
}
/** When StackLab last saved this volume to a file, as far as this computer knows. */
export function volumeBackupTime(server: string, volume: Volume): number | undefined {
  const time = dates()[volumeKey(server, volume)];
  return typeof time === "number" ? time : undefined;
}
export function recordVolumeBackup(server: string, volume: Volume, time = Date.now()) {
  if ((volumeBackupTime(server, volume) ?? 0) >= time) return;
  const newest = Object.entries({ ...dates(), [volumeKey(server, volume)]: time }).sort((a, b) => b[1] - a[1]).slice(0, 500);
  try { window.localStorage.setItem(datesKey, JSON.stringify(Object.fromEntries(newest))); } catch { /* The date cannot be kept without storage. */ }
  listeners.forEach(listener => listener());
}

export const backupHistory = () => entries;
export function subscribeBackups(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function recordBackup(kind: Entry["kind"], restoring: boolean, target: string) {
  const entry: Entry = {kind, action: restoring ? "Restore" : "Backup", target, time: Date.now()};
  entries = [entry, ...entries.slice(0, 49)];
  listeners.forEach(listener => listener());
}
