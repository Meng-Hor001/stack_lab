// Choose one session per page load. A desktop failure never selects demo data.
import { demoInventory } from "./demo/containers.ts";
import { matches as matchesContainer, type Container } from "./domain/containers.ts";
import { desktopBridge, desktopClient } from "./ipc/client.ts";
import { engineSession } from "./state/engine.ts";

export * from "./domain/containers.ts";
export { engines, engineState, type Engine } from "./state/engine.ts";

const bridge = desktopBridge(window);
export const { engine, desktop, demo, firstLaunch, dockerDesktop, engineLabel, selectEngine } =
  engineSession(window, Boolean(bridge));
export const installed = Boolean(bridge);
export function switchDemo(enabled:boolean) {
  if (enabled) window.sessionStorage.setItem("stacklab.simulated","yes");
  else window.sessionStorage.removeItem("stacklab.simulated");
  window.location.reload();
}
export const { windowAction, isMaximized, resizeWindow } = desktopClient(bridge, engine, dockerDesktop);
const live = desktopClient(demo ? undefined : bridge, engine, dockerDesktop);
const preview = demo ? demoInventory() : undefined;
export const { inventory, resourceInventory, create, change, configure } = preview ?? live;
export const { sshImport, sshKeys, sshIdentities, apiLibrary, exportCollection, aboutSystem, openProject, checkUpdate, hostMetrics, apiCredentials, requestHistory, requestLogs, sendRequest, cancelRequest, recentLogs, health, containerStats, inspectEngine, installRuntime, manageStacklab, workspace } = live;

export function resetDemo() {
  if (!preview) throw Error("Only the demo workspace can be reset.");
  preview.resetDemo();
}

export function matches(row: Container, query: string, status: string, server: string) {
  return matchesContainer(row, query, status, row.runtime?.server ?? server, row.runtime?.label ?? engineLabel);
}

import { collect, type Fleet } from "./domain/runtimes.ts";
import { engines, type Engine } from "./state/engine.ts";

export function runtimeClient(target: Engine) {
  return desktopClient(demo ? undefined : bridge, target, dockerDesktop);
}

export async function allContainers(): Promise<Fleet> {
  if (!desktop) {
    const snapshot = await inventory();
    return { rows: snapshot.rows, failures: [], sources: [{ ...snapshot, label: engineLabel, engine }] };
  }
  return collect(dockerDesktop ? ["local"] : ["native", "local", "rootless", "stacklab"],
    engines, target => runtimeClient(target).inventory());
}
