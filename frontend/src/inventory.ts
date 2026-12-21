// Choose one session per page load. A desktop failure never selects demo data.
import { demoInventory } from "./demo/containers.ts";
import { demoEngine } from "./demo/engine.ts";
import { matches as matchesContainer, type Container } from "./domain/containers.ts";
import { desktopBridge, desktopClient } from "./ipc/client.ts";
import { engineSession } from "./state/engine.ts";

export * from "./domain/containers.ts";
export { engines, engineState, type Engine } from "./state/engine.ts";

const bridge = desktopBridge(window);
export const { engine, desktop, demo, firstLaunch, dockerDesktop, platform, profiles, engineLabel, selectEngine, disconnect } =
  engineSession(window, Boolean(bridge));
export const installed = Boolean(bridge);
export function switchDemo(enabled:boolean) {
  if (enabled) window.sessionStorage.setItem("stacklab.simulated","yes");
  else window.sessionStorage.removeItem("stacklab.simulated");
  window.location.reload();
}
export const { windowAction, isMaximized, resizeWindow } = desktopClient(bridge, engine);
const live = desktopClient(demo ? undefined : bridge, engine);
const preview = demo ? demoInventory() : undefined;
export const { inventory, resourceInventory, create, change, configure } = preview ?? live;
export const { localHttps, sshImport, sshKeys, sshIdentities, apiLibrary, exportCollection, aboutSystem, openProject, checkUpdate, installUpdate, answerUpdate, hostMetrics, apiCredentials, requestHistory, requestLogs, protoMethods, grpcCall, streamOpen, streamControl, sendRequest, cancelRequest, recentLogs, health, containerStats, installRuntime, workspace } = live;
export const { inspectEngine, manageStacklab, engineResources, setEngineResources } = demo ? demoEngine() : live;

export function resetDemo() {
  if (!preview) throw Error("Only the demo workspace can be reset.");
  preview.resetDemo();
}

export function matches(row: Container, query: string, status: string, server: string) {
  return matchesContainer(row, query, status, row.runtime?.server ?? server, row.runtime?.label ?? engineLabel);
}

import { collect, type Fleet } from "./domain/runtimes.ts";
import { engines, type Engine } from "./state/engine.ts";
import { remoteSession } from "./state/remote.ts";

export const remote = remoteSession(window, live.remoteDocker);

export function runtimeClient(target: Engine) {
  const client = desktopClient(demo ? undefined : bridge, target);
  if (!preview) return client;
  // Demo actions are simulated. Reading a named runtime still fails, so sample data never stands in for one.
  const { inventory: _, ...actions } = preview;
  return { ...client, ...actions };
}

export const multiRuntime = desktop && !dockerDesktop && window.localStorage?.getItem("stacklab.multiRuntime")==="enabled";
export function setMultiRuntime(enabled:boolean) {
  window.localStorage.setItem("stacklab.multiRuntime",enabled?"enabled":"disabled");
  window.location.reload();
}

/** `resume` reopens a saved SSH host. Background polling never starts a connection. */
export async function allContainers(resume = false): Promise<Fleet> {
  if (!desktop) {
    const snapshot = await inventory();
    return { rows: snapshot.rows, failures: [], sources: [{ ...snapshot, label: engineLabel, engine }] };
  }
  const local: Engine[] = ["native", "local", "rootless", "stacklab", "podman"];
  const targets = multiRuntime ? [...local, ...(engine === "remote" || remote.available() ? ["remote" as const] : [])] : [engine];
  return collect(targets, engines, async target => {
    if (target === "remote" && resume) await remote.resume();
    return runtimeClient(target).inventory();
  });
}
