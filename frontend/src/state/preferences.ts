import { useMemo, useSyncExternalStore } from "react";
import type { Page } from "../domain/resources";

const compactKey = "stacklab.compactRows", engineKey = "stacklab.startEngine", pageKey = "stacklab.firstPage", closedKey = "stacklab.closedProjects",
  redirectKey = "stacklab.followRedirects", restKey = "stacklab.restEngine", trayKey = "stacklab.keepInTray",
  watchKey = "stacklab.containerAlerts", desktopKey = "stacklab.desktopAlerts";
const changed = "stacklab:preferences";

function read(key: string) {
  try { return window.localStorage?.getItem(key) ?? null; } catch { return null; }
}
function write(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* The choice cannot be kept without storage. */ }
  window.dispatchEvent(new Event(changed));
}
function follow(listener: () => void) {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}
const useStored = (key: string) => useSyncExternalStore(follow, () => read(key), () => read(key));

export const firstPages = ["Overview", "Monitoring", "Logs", "Containers", "Images", "Volumes", "Networks", "API client"] as const satisfies readonly Page[];
export type FirstPage = typeof firstPages[number];

export function firstPage(): FirstPage {
  const saved = read(pageKey);
  return firstPages.find(page => page === saved) ?? "Containers";
}
export const startsEngine = () => read(engineKey) === "yes";

export const followsRedirects = () => read(redirectKey) !== "no";
export const useFollowsRedirects = () => useStored(redirectKey) !== "no";
export const setFollowsRedirects = (on: boolean) => write(redirectKey, on ? "yes" : "no");
/** Both alerts are on until the user turns them off. */
export const useWatchesContainers = () => useStored(watchKey) !== "no";
export const setWatchesContainers = (on: boolean) => write(watchKey, on ? "yes" : "no");
export const notifiesDesktop = () => read(desktopKey) !== "no";
export const useNotifiesDesktop = () => useStored(desktopKey) !== "no";
export const setNotifiesDesktop = (on: boolean) => write(desktopKey, on ? "yes" : "no");
export const keepsInTray = () => read(trayKey) === "yes";
export const useKeepsInTray = () => useStored(trayKey) === "yes";
export const setKeepsInTray = (on: boolean) => write(trayKey, on ? "yes" : "no");
/** Minutes without a running container before StackLab Engine stops. 0 keeps it running. */
export const restChoices = [0, 5, 15, 30, 60];
const restMinutes = (saved: string | null) => restChoices.find(minutes => String(minutes) === saved) ?? 0;
export const useRestMinutes = () => restMinutes(useStored(restKey));
export const setRestMinutes = (minutes: number) => write(restKey, String(minutes));

export const useCompactRows = () => useStored(compactKey) === "true";
export const useStartsEngine = () => useStored(engineKey) === "yes";
export const useFirstPage = () => { useStored(pageKey); return firstPage(); };
export const setCompactRows = (on: boolean) => write(compactKey, String(on));
export const setStartsEngine = (on: boolean) => write(engineKey, on ? "yes" : "no");
export const setFirstPage = (page: FirstPage) => write(pageKey, page);

/** Compose projects whose containers are folded away. Damaged data opens every project. */
export function readClosedProjects(text: string | null): string[] {
  try {
    const saved: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter(key => typeof key === "string") : [];
  } catch { return []; }
}
export function useClosedProjects() {
  const text = useStored(closedKey);
  return useMemo(() => new Set(readClosedProjects(text)), [text]);
}
/** Keeps the 200 most recent, so deleted projects do not pile up. */
export function closeProject(key: string, closed: boolean) {
  const others = readClosedProjects(read(closedKey)).filter(other => other !== key);
  write(closedKey, JSON.stringify(closed ? [...others, key].slice(-200) : others));
}
