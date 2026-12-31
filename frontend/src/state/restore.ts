import { useSyncExternalStore } from "react";
import type { OpenedBackup } from "../domain/restore";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";

type Opened = { backup?: OpenedBackup; error?: string };
let opened: Opened | undefined;
let choosing = false;
const listeners = new Set<() => void>();
const read = () => opened;
function change(next: Opened | undefined) {
  opened = next;
  listeners.forEach(listener => listener());
}

/** Asks for a backup file, or takes the newest copy of a schedule, and shows what is in it. */
export async function openBackup(schedule: string | null = null) {
  if (choosing) return;
  choosing = true;
  try { change({ backup: await runtimeClient("native").openBackup(schedule) }); }
  catch (reason) {
    const failure = commandError(reason);
    if (failure.code !== "cancelled") change({ error: failure.message });
  } finally { choosing = false; }
}
export const closeBackup = () => change(undefined);
export function useOpenedBackup() {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, read, read);
}
