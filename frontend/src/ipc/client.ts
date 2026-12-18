import { Channel } from "@tauri-apps/api/core";
import type { HostMetrics } from "../domain/overview";
import type { Draft as HttpDraft, Reply as HttpReply } from "../domain/requests";
import type { Engine } from "../state/engine";
import type { Action, Container, Draft, EngineReport, HealthResponse, Snapshot } from "../domain/containers";
import type { Resources, ResourceAction } from "../domain/resources";
import type { Sample } from "../domain/history";
import type { Action as WorkspaceAction, Snapshot as Workspaces } from "../domain/workspaces";
import { commandError } from "./errors.ts";

type TerminalSize = { cols: number; rows: number };
type TerminalSpec = TerminalSize & { server: string; started: string; shell: "sh" | "bash" };
type TerminalControl = {kind:"input"; data:string} | ({kind:"resize"} & TerminalSize) | {kind:"close" | "ack"};

declare global {
  interface Window {
    __TAURI__?: {
      core: {
        invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
      };
    };
  }
}

export function desktopBridge(win: Window) {
  return win.__TAURI__?.core;
}

export function desktopClient(bridge: ReturnType<typeof desktopBridge>, engine: Engine, dockerDesktop: boolean) {
  async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    if (!bridge) throw Error("Open StackLab desktop with pnpm dev to connect to Docker.");
    try {
      return await (args ? bridge.invoke<T>(name, args) : bridge.invoke<T>(name));
    } catch (error) {
      throw commandError(error);
    }
  }

  return {
    windowAction: (action: "minimize" | "toggle_maximize" | "close" | "start_dragging") => call<void>("plugin:window|" + action, { label: "main" }),
    isMaximized: () => call<boolean>("plugin:window|is_maximized", { label: "main" }),
    resizeWindow: (direction: string) => call<void>("plugin:window|start_resize_dragging", {label: "main", value: direction}),
    aboutSystem: () => call<SystemDetails>("about_system"),
    openProject: (releases: boolean) => call<void>("open_stacklab_project", { releases }),
    checkUpdate: () => call<string | null>("check_update"),
    hostMetrics: () => call<HostMetrics>("host_metrics"),
    sendRequest: (draft: HttpDraft) => call<HttpReply>("send_request", { draft }),
    cancelRequest: (id: string) => call<boolean>("cancel_request", { id }),
    inventory: () => call<Snapshot>("list_containers", { engine }),
    resourceInventory: () => call<Resources>("resource_inventory", { engine }),
    resourceAction: (server: string, action: ResourceAction) =>
      call<void>("resource_action", { engine, server, action }),
    create: (draft: Draft) => call<string>("create_container", { engine, draft }),
    change: ({ id, name }: Pick<Container, "id" | "name">, action: Action) =>
      call<string>("change_container", { engine, id, name, action }),
    terminalOpen: (id: string, spec: TerminalSpec | (TerminalSize & {local:true}), receive: (data: number[] | null) => void) =>
      "local" in spec
        ? call<string>("local_terminal_open", {cols:spec.cols, rows:spec.rows, output:new Channel<number[] | null>(receive)})
        : call<string>("terminal_open", {engine, id, spec, output:new Channel<number[] | null>(receive)}),
    terminalControl: (session: string, action: TerminalControl) =>
      call<void>("terminal_control", {session,action}),
    containerTool: (id: string, server: string, operation: "terminal" | "list" | "preview", path = "/") =>
      call<{ entries?: { name: string; kind: string }[]; text?: string; truncated?: boolean }>("container_tool", { engine, id, server, operation, path }),
    recentLogs: (id: string) => call<string[]>("recent_logs", { engine, id }),
    health: (id: string, url: string) => call<HealthResponse>("health", { engine, id, url }),
    containerStats: (id: string) => call<Sample>("container_stats", { engine, id }),
    workspace: (action: WorkspaceAction) => call<Workspaces>("workspace", { action }),
    async installRuntime() {
      if (!bridge || dockerDesktop) throw Error("Runtime installation requires the Linux desktop app.");
      await call<void>("install_runtime");
    },
    async inspectEngine(target: Engine) {
      if (!bridge) throw Error("Engine checks require the desktop app.");
      return call<EngineReport>("engine_report", { engine: target });
    },
    async manageStacklab(start: boolean, target: Engine = engine) {
      if (!bridge || (target !== "native" && target !== "stacklab")) throw Error("Select StackLab Engine on desktop.");
      await call<void>("manage_stacklab", { engine: target, start });
    },
  };
}

export type SystemDetails = {
  device?: string; os?: string; processor?: string; cores?: number; kernel?: string;
  graphics?: string; desktop?: string; memory?: number; shell?: string;
  disk?: [number,number]; uptime?: number;
};
