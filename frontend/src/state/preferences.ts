import { useSyncExternalStore } from "react";
import type { Page } from "../domain/resources";

const compactKey = "stacklab.compactRows", engineKey = "stacklab.startEngine", pageKey = "stacklab.firstPage";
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

export const firstPages = ["Overview", "Monitoring", "Containers", "Images", "Volumes", "Networks", "API client"] as const satisfies readonly Page[];
export type FirstPage = typeof firstPages[number];

export function firstPage(): FirstPage {
  const saved = read(pageKey);
  return firstPages.find(page => page === saved) ?? "Containers";
}
export const startsEngine = () => read(engineKey) === "yes";

export const useCompactRows = () => useStored(compactKey) === "true";
export const useStartsEngine = () => useStored(engineKey) === "yes";
export const useFirstPage = () => { useStored(pageKey); return firstPage(); };
export const setCompactRows = (on: boolean) => write(compactKey, String(on));
export const setStartsEngine = (on: boolean) => write(engineKey, on ? "yes" : "no");
export const setFirstPage = (page: FirstPage) => write(pageKey, page);
