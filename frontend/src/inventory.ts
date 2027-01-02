// Choose one session per page load. A desktop failure never selects demo data.
import { demoInventory } from "./demo/containers.ts";
import { demoEngine } from "./demo/engine.ts";
import { matches as matchesContainer, type Container } from "./domain/containers.ts";
import { desktopBridge, desktopClient } from "./ipc/client.ts";
import { engineSession } from "./state/engine.ts";

export * from "./domain/containers.ts";
export { engines, engineState, type Engine } from "./state/engine.ts";

const bridge = desktopBridge(window);
export const { engine, desktop, demo, firstLaunch, dockerDesktop, platform, profiles, engineLabel, unified, selectEngine, pickEngine, prefersDocker, rememberEngine, disconnect } =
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
export const { inventory, resourceInventory, create, edit, change, configure } = preview ?? live;
export const { localHttps, sshImport, sshKeys, sshIdentities, apiLibrary, exportCollection, aboutSystem, openProject, openLocalPort, startWithComputer, checkUpdate, installUpdate, answerUpdate, hostMetrics, apiCredentials, requestHistory, requestLogs, protoMethods, grpcCall, streamOpen, streamControl, sendRequest, cancelRequest, recentLogs, health, containerStats, installRuntime, workspace, restEngine, pickFiles, keepInTray, showAlert, releaseNotes, imageSearch, pickBuildFolder, mockServer } = live;
export const { inspectEngine, manageStacklab, engineResources, setEngineResources } = demo ? demoEngine() : live;

export function resetDemo() {
  if (!preview) throw Error("Only the demo workspace can be reset.");
  preview.resetDemo();
}

export function matches(row: Container, query: string, status: string, server: string) {
  return matchesContainer(row, query, status, row.runtime?.server ?? server, row.runtime?.label ?? engineLabel);
}

import { collect, mainRuntime, type Fleet, type Runtime } from "./domain/runtimes.ts";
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

/** The desktop app lists the containers of every engine on this computer, so nobody has to switch. */
export const multiRuntime = desktop;
const local: Engine[] = unified ? ["native", "local", "desktop", "rootless", "stacklab", "podman"] : ["native", "local"];

/** A Docker that the user installed, in the order in which StackLab uses it. */
const existing: Engine[] = ["local", "desktop", "rootless"];

/** Where new containers, images, volumes and Compose projects go. */
export function homeRuntime(sources: Runtime[]) {
  const docker = prefersDocker ? existing.find(target => sources.some(source => source.engine === target)) : undefined;
  return mainRuntime(sources, docker ?? engine);
}

/** `resume` reopens a saved SSH host. Background polling never starts a connection. */
export async function allContainers(resume = false): Promise<Fleet> {
  if (!desktop) {
    const snapshot = await inventory();
    return { rows: snapshot.rows, failures: [], sources: [{ ...snapshot, label: engineLabel, engine }] };
  }
  const hosted = engine === "remote" || platform !== "windows" && remote.available();
  const targets: Engine[] = hosted ? [...local, "remote"] : local;
  // Only the chosen engine and a saved host are reported when they fail. The others may not be installed or running.
  const fleet = await collect(targets, engines, local.filter(target => target !== engine), async target => {
    if (target === "remote" && resume) await remote.resume();
    return runtimeClient(target).inventory();
  });
  // Docker does the work here, so a stopped StackLab Engine is not a problem.
  if (unified && prefersDocker && fleet.sources.some(source => existing.includes(source.engine)))
    fleet.failures = fleet.failures.filter(name => name !== engines.native);
  return fleet;
}
