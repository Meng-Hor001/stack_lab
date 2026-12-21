// Keep only successful operations in memory. Never store paths or credentials.
type Entry = {
  kind: "Volume" | "Container" | "Project" | "Workspace";
  action: "Backup" | "Restore";
  target: string;
  time: number;
};
let entries: readonly Entry[] = [];
const listeners = new Set<() => void>();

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
