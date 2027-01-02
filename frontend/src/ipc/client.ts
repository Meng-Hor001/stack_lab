import type {BackupRequest,BackupStatus,ComposeOperation, ComposeResponse} from "../domain/compose";
import { Channel } from "@tauri-apps/api/core";
import type { HostMetrics } from "../domain/overview";
import type { Draft as HttpDraft, Reply as HttpReply } from "../domain/requests";
import type { Engine } from "../state/engine";
import type { Action, Container, Draft, EngineLimits, EngineReport, EngineResources, HealthResponse, Snapshot } from "../domain/containers";
import type { Resources, DeleteResource, ResourceAction } from "../domain/resources";
import type { Sample } from "../domain/history";
import type { FleetUsage } from "../domain/monitoring";
import type { RemoteStatus, RemoteTarget } from "../domain/remote";
import type { Action as WorkspaceAction, Snapshot as Workspaces } from "../domain/workspaces";
import { commandError } from "./errors.ts";

export type FolderView = { entries?: { name: string; kind: string }[]; text?: string; truncated?: boolean };
export type UpdateOffer = {version:string;notes:string|null;installable:boolean};
export type UpdateProgress = [received:number,total:number|null];
export type SshIdentity = {id:string; name:string; user:string; key:string; fingerprint:string};
export type KeyInventory = {agent:boolean; known:string[]; keys:{name:string; public:string; fingerprint:string; loaded:boolean}[]};
export type KeyTask = {kind:"generate";name:string;algorithm:"ed25519"|"rsa"} | {kind:"load"|"unload";name:string;fingerprint:string};
export type SshTarget = {key?:string; fingerprint?:string; host:string; user:string; port:number|null; folder:string};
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

/** A question written by the desktop. `facts` are name and value pairs. */
export type Prompt = {title:string; lines:string[]; facts:[string,string][]; action:string; danger:boolean};
/** Commands of the confirmation window. The desktop refuses them to the main window. */
export function confirmClient(bridge: ReturnType<typeof desktopBridge>) {
  return {
    prompt: async () => await bridge?.invoke<Prompt | null>("confirm_prompt") ?? null,
    answer: async (accept: boolean) => { await bridge?.invoke<void>("confirm_answer",{accept}); },
  };
}

export function desktopClient(bridge: ReturnType<typeof desktopBridge>, engine: Engine) {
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
    openLocalPort: (port: number) => call<void>("open_local_port", { port }),
    /** Reads the setting when `enabled` is null. */
    startWithComputer: (enabled: boolean | null) => call<boolean>("start_with_computer", { enabled }),
    /** What the versions up to this one bring, newest first. Null asks for the installed version. */
    releaseNotes: (version: string | null) => call<import("../domain/releaseNotes").Release[]>("release_notes", { version }),
    checkUpdate: () => call<UpdateOffer | null>("check_update"),
    installUpdate: (version:string, receive:(progress:UpdateProgress)=>void) =>
      call<void>("install_update",{version,output:new Channel<UpdateProgress>(receive)}),
    answerUpdate: (install: boolean) => call<void>("answer_update", { install }),
    remoteDocker: (action: {kind:"status"} | {kind:"disconnect"} | {kind:"connect"; target:RemoteTarget}) =>
      call<RemoteStatus | null>("remote_docker", { action }),
    hostMetrics: () => call<HostMetrics>("host_metrics"),
    volumeArchive:(server:string,generation:string,name:string,created:string,password:string|null,job:string)=>
      call<string>("volume_archive",{engine,server,generation,name,created,password,job}),
    /** Opens the file picker, or takes the newest copy of a schedule. */
    openBackup: (schedule: string | null) => call<import("../domain/restore").OpenedBackup>("open_backup", { schedule }),
    /** Restores the file that was opened last. Read progress and cancel with `volumeControl`. */
    restoreBackup: (server: string, generation: string, backup: string, name: string, password: string | null, job: string) =>
      call<string>("restore_backup", { engine, server, generation, backup, name, password, job }),
    volumeSchedule: (request: import("../domain/schedules").ScheduleRequest) =>
      call<import("../domain/schedules").VolumeSchedule[]>("volume_schedule", { request }),
    volumeControl:(job:string,cancel:boolean)=>call<[number,number,number]>("volume_control",{job,cancel}),
    archive:(server:string,generation:string,container:string,name:string)=>
      call<string>("container_archive",{engine,server,generation,container,name}),
    /** `engine` is the source. Read progress and cancel with `volumeControl`. */
    copyContainers:(items:[id:string,name:string][],server:string,generation:string,job:string)=>
      call<string>("copy_container",{engine,items,server,generation,job}),
    projectArchive:(server:string,generation:string,request:BackupRequest)=>
      call<BackupStatus>("project_archive",{engine,server,generation,request}),
    composeWorkspace:(server:string,generation:string,operation:ComposeOperation,token?:string,yaml?:string,profiles?:string[])=>
      call<ComposeResponse>("compose_workspace",{engine,server,generation,request:{operation,...(profiles?.length?{profiles}:{}),...(token?{token}:{}),...(yaml!==undefined?{yaml}:{})}}),
    composeProject: (server:string,generation:string,up:boolean) => call<string>("compose_project",{engine,server,generation,up}),
    localHttps: (action:"status"|"stop"|"start"|"export_ca"|`remove:${string}`|`container:${string}`,route:{label:string;port:number;link:import("../domain/serviceLink").Link}|null=null)=>call<string[]>("local_https",{action,route}),
    runWorkflow: (id:string,generation:string,document:string) => call<{history:"saved"|"disabled"|"unavailable";passed:boolean;started:boolean;steps:{index:number;expected:number;actual:number;ms:number;passed:boolean}[]}>("run_workflow",{engine,id,generation,document}),
    apiLibrary: (workspace: string, revision: number, document: string | null) =>
      call<[number,string | null]>("api_library", {workspace,revision,document}),
    exportCollection: (document: string) => call<void>("export_collection", {document}),
    apiCredentials: (workspace:string,action:import("../domain/requests").CredentialAction) => call<import("../domain/requests").Credential[]>("api_credentials",{workspace,action}),
    requestHistory: (workspace:string,action:import("../domain/requests").HistoryAction) => call<{timelines:import("../domain/requests").SavedEvents[];workflows:import("../state/useRequestHistory").WorkflowRun[];enabled:boolean;entries:import("../domain/requests").HistoryEntry[]}>("request_history",{workspace,action}),
    requestLogs: (link: import("../domain/serviceLink").Link, start:number, end:number, margin:number) => call<string[]>("request_logs", {link,start,end,margin}),
    protoMethods: (source:string) => call<string[]>("proto_methods",{source}),
    grpcCall: (address:string,method:string,plaintext:boolean,message:string,source:string|null=null) =>
      call<string>("grpc_call",{address,method,plaintext,message,source}),
    streamOpen:(session:string,address:string,receive:(event:[string,string])=>void) =>
      call<void>("stream_open",{session,address,output:new Channel<[string,string]>(receive)}),
    streamControl:(session:string,text:string|null)=>call<void>("stream_control",{session,text}),
    sendRequest: ({ files, ...draft }: HttpDraft) => call<HttpReply>("send_request", { draft: { ...draft,
      ...(files ? { files: files.map(file => [file.field, file.id ?? ""]) } : {}) } }),
    /** Sign-ins for private images. The desktop never returns a password. */
    registryAccounts: (action: import("../domain/imageTools").RegistryAction) =>
      call<import("../domain/imageTools").RegistryAccount[]>("registry_accounts", { engine, action }),
    imageSearch: (query: import("../domain/imageTools").HubQuery) => call<import("../domain/imageTools").HubResult[]>("image_search", { query }),
    /** Read progress and cancel this, a build and a file copy with `volumeControl`. */
    pushImage: (server: string, id: string, reference: string, job: string, receive: (lines: string[]) => void) =>
      call<void>("push_image", { engine, server, id: id.replace(/^sha256:/, ""), reference, job, output: new Channel<string[]>(receive) }),
    pickBuildFolder: () => call<import("../domain/imageTools").BuildFolder>("pick_build_folder"),
    buildImage: (server: string, request: import("../domain/imageTools").BuildRequest, job: string, receive: (lines: string[]) => void) =>
      call<string>("build_image", { engine, server, request, job, output: new Channel<string[]>(receive) }),
    /** The desktop asks where the files are on this computer. */
    containerFiles: (server: string, id: string, action: import("../domain/imageTools").FileAction, job: string) =>
      call<string>("container_files", { engine, server, id, action, job }),
    /** Saves an image to a file the user picks, or loads a file when `image` is null. Uses `volumeControl` too. */
    imageFile: (server: string, image: { id: string; tag: string | null } | null, job: string) =>
      call<string>("image_file", { engine, server, image: image && [image.id.replace(/^sha256:/, ""), image.tag], job }),
    volumeFiles: (server: string, name: string, operation: "list" | "preview", path: string) =>
      call<FolderView>("volume_files", { engine, server, name, operation, path }),
    mockServer: (action: import("../domain/mocks").MockAction) => call<import("../domain/mocks").MockStatus>("mock_server", { action }),
    pickFiles: () => call<{ id: string; name: string; size: number }[]>("pick_files"),
    /** Whether closing the window keeps StackLab in the system tray. Returns whether there is a tray. */
    keepInTray: (enabled: boolean) => call<boolean>("keep_in_tray", { enabled }),
    containerProblems: (since: number) => call<[number, import("../domain/alerts").Problem[]]>("container_problems", { engine, since }),
    /** Shows a desktop notification, unless the user is looking at StackLab. Returns whether it did. */
    showAlert: (title: string, detail: string) => {
      const plain = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 70);
      return call<boolean>("show_alert", { title: plain(title), detail: plain(detail) });
    },
    cancelRequest: (id: string) => call<boolean>("cancel_request", { id }),
    inventoryEvents: (since:number) => call<[number,boolean]>("inventory_events",{engine,since}),
    inventory: () => call<Snapshot>("list_containers", { engine }),
    diskUsage: () => call<import("../domain/cleanup").DiskUsage>("disk_usage", { engine }),
    resourceInventory: () => call<Resources>("resource_inventory", { engine }),
    checkImage:(server:string,generation:string,id:string,ref:{host:string;repository:string;tag:string})=>
      call<import("../domain/imageReview").ImageCheck>("image_review",{engine,server,generation,request:{kind:"check",id,...ref}}),
    scanImage:(server:string,generation:string,id:string)=>
      call<import("../domain/imageReview").ScanReport>("image_review",{engine,server,generation,request:{kind:"scan",id}}),
    deleteResources: (server: string, actions: DeleteResource[]) =>
      call<void>("delete_resources", { engine, server, actions }),
    resourceAction: (server: string, action: ResourceAction) =>
      call<void>("resource_action", { engine, server, action }),
    configure: (edit: import("../domain/containers").Edit) => call<import("../domain/containers").Settings | import("../domain/containers").HistoryEntry[] | null>("configure_container", { engine, edit }),
    /** Changes a container that exists. Returns its new ID, and the name of the old one if it was kept. */
    edit: (edit: import("../domain/containers").Edit, draft: Draft) =>
      call<{ id: string; kept: string | null }>("edit_container", { engine, edit, draft }),
    create: (draft: Draft) => call<string>("create_container", { engine, draft }),
    change: ({ id, name }: Pick<Container, "id" | "name">, action: Action) =>
      call<string>("change_container", { engine, id, name, action }),
    /** Asks once for all of them. Returns why each one failed, or null when it was changed. */
    changeMany: (items: Pick<Container, "id" | "name">[], action: import("../domain/containers").BatchAction) =>
      call<(string | null)[]>("change_containers", { engine, items: items.map(({ id, name }) => [id, name]), action }),
    sshImport: () => call<string>("ssh_import"),
    sshKeys: () => call<KeyInventory>("ssh_keys"),
    sshIdentities: (workspace:string,action:{kind:"list"}|{kind:"add";identity:SshIdentity}|{kind:"remove";id:string}) =>
      call<SshIdentity[]>("ssh_identities",{workspace,action}),
    terminalOpen: (id: string, spec: TerminalSpec | (TerminalSize & {task:KeyTask}) | (TerminalSize & {ssh:SshTarget}) | (TerminalSize & {local:true}), receive: (data: number[] | null) => void) =>
      "task" in spec
        ? call<string>("ssh_key_open", {task:spec.task,cols:spec.cols,rows:spec.rows,output:new Channel<number[] | null>(receive)})
        : "ssh" in spec
        ? call<string>("ssh_terminal_open", {target:spec.ssh, cols:spec.cols, rows:spec.rows, output:new Channel<number[] | null>(receive)})
        : "local" in spec
        ? call<string>("local_terminal_open", {cols:spec.cols, rows:spec.rows, output:new Channel<number[] | null>(receive)})
        : call<string>("terminal_open", {engine, id, spec, output:new Channel<number[] | null>(receive)}),
    terminalControl: (session: string, action: TerminalControl) =>
      call<void>("terminal_control", {session,action}),
    containerTool: (id: string, server: string, operation: "terminal" | "list" | "preview", path = "/") =>
      call<FolderView>("container_tool", { engine, id, server, operation, path }),
    followLogs: (id:string,server:string,generation:string) => call<string>("follow_logs",{engine,id,server,generation}),
    readLogs: (token:string,close=false) => call<{lines:string[];dropped:number;ended:boolean}>("read_logs",{token,close}),
    recentLogs: (id: string) => call<string[]>("recent_logs", { engine, id }),
    health: (id: string, url: string) => call<HealthResponse>("health", { engine, id, url }),
    containerUsage: () => call<FleetUsage>("container_usage", { engine }),
    containerStats: (id: string) => call<Sample>("container_stats", { engine, id }),
    workspace: (action: WorkspaceAction) => call<Workspaces>("workspace", { action }),
    async installRuntime() {
      if (!bridge) throw Error("Engine installation requires the desktop app.");
      await call<void>("install_runtime");
    },
    async inspectEngine(target: Engine) {
      if (!bridge) throw Error("Engine checks require the desktop app.");
      return call<EngineReport>("engine_report", { engine: target });
    },
    engineResources: () => call<EngineResources | null>("engine_resources"),
    setEngineResources: (limits: EngineLimits) => call<void>("set_engine_resources", { limits }),
    async manageStacklab(start: boolean, target: Engine = engine) {
      if (!bridge || (target !== "native" && target !== "stacklab")) throw Error("Select StackLab Engine on desktop.");
      await call<void>("manage_stacklab", { engine: target, start });
    },
    /** Stops StackLab Engine if nothing ran for this long. Returns whether it stopped. */
    restEngine: (minutes: number) => call<boolean>("rest_engine", { minutes }),
  };
}

export type SystemDetails = {
  device?: string; os?: string; processor?: string; cores?: number; kernel?: string;
  graphics?: string; desktop?: string; memory?: number; shell?: string;
  disk?: [number,number]; uptime?: number;
};
