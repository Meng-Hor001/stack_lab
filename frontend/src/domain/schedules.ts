import type { Runtime } from "./runtimes";
import type { ResourceRow } from "./resources";

/** A repeating volume backup, as the desktop reports it. */
export type VolumeSchedule = {
  id: string; place: string; server: string; name: string; created: string;
  hours: number; keep: number; folder: string; locked: boolean;
  /** Seconds since 1970, or 0. */
  saved: number;
  /** Why the last try failed. */
  message: string;
};
export type ScheduleRequest =
  | { kind: "list" }
  | { kind: "remove"; id: string }
  | { kind: "add"; engine: Exclude<Runtime["engine"], "remote">; server: string; name: string; created: string; hours: number; keep: number; password: string | null; job: string };

export const often: Record<number, string> = { 1: "Every hour", 24: "Every day", 168: "Every week" };

export function scheduleOf(list: readonly VolumeSchedule[], row?: ResourceRow) {
  const volume = row?.target?.kind === "delete_volume" ? row.target : undefined;
  return volume && list.find(item => item.server === row?.server && item.name === volume.name && item.created === volume.created);
}
/** Why a new password cannot be used yet. No password at all is allowed. */
export function passwordProblem(password: string, repeat: string) {
  if (!password && !repeat) return "";
  if (Array.from(password).length < 12) return "Use at least 12 characters.";
  return password === repeat ? "" : "The passwords do not match.";
}
