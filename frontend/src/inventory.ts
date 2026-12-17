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
const live = desktopClient(bridge, engine, dockerDesktop);
const preview = demo ? demoInventory() : undefined;
export const { inventory, resourceInventory, create, change } = preview ?? live;
export const { hostMetrics, sendRequest, cancelRequest, recentLogs, health, containerStats, inspectEngine, installRuntime, manageStacklab, workspace } = live;

export function resetDemo() {
  if (!preview) throw Error("Only the demo workspace can be reset.");
  preview.resetDemo();
}

export function matches(row: Container, query: string, status: string, server: string) {
  return matchesContainer(row, query, status, server, engineLabel);
}
