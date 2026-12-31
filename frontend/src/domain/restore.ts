import type { ResourceGroup } from "./resources";

/** What the desktop found in the chosen file. It never tells the page where the file is. */
export type OpenedBackup = {
  id: string; kind: "volume" | "container"; file: string; size: number; locked: boolean;
  /** The saved volume and when it was saved, in seconds since 1970. Null while the file is locked. */
  source: string | null; saved: number | null;
};

const fits = (name: string) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(name);

/** The name of what was saved. A locked file only has its own name to go by. */
export function originalName(backup: OpenedBackup) {
  const name = backup.source ?? backup.file.replace(/\.(slvolume|slbackup)$/i, "").replace(/-\d{9,}$/, "");
  return fits(name) ? name : "restored";
}
/** The old name when it is free, otherwise the first free name next to it. */
export function freeName(name: string, taken: readonly string[]) {
  if (!taken.includes(name)) return name;
  const base = name.slice(0, 110) + "-restored";
  for (let n = 1; ; n++) {
    const next = n === 1 ? base : base + "-" + n;
    if (!taken.includes(next)) return next;
  }
}
/** Why a name cannot be used yet. */
export function nameProblem(name: string, taken: readonly string[]) {
  if (!fits(name)) return "Use at least 2 letters, numbers, dots, dashes or underscores.";
  return taken.includes(name) ? "This name is already used. Choose another one." : "";
}
/** The container that uses a volume, and the folder where it sees it. */
export function userOf(volume: string, group?: ResourceGroup) {
  for (const row of group?.data.references ?? []) {
    const mount = row.mounts.find(entry => entry.kind === "volume" && entry.name === volume);
    if (mount) return { container: row.name, path: mount.destination };
  }
}
