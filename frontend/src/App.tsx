import { NavigationContext, Sidebar } from "./components/Sidebar";
import { PageBanner } from "./components/Banner";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { Toast, type Notice } from "./components/Toast";
import { lazy, Suspense } from "react";
import { useMonitoring } from "./state/useMonitoring";
import { percent } from "./domain/monitoring";
import { Settings } from "./screens/Settings";
import { EnginePicker } from "./screens/EnginePicker";
import { useEngineControl } from "./state/useEngineControl";
import { useWorkspaces } from "./state/Workspaces";
import { firstPage, keepsInTray, startsEngine } from "./state/preferences";
import { announce, useAlerts } from "./state/useAlerts";
import { useEngineRest } from "./state/useEngineRest";
import { ResourceView } from "./screens/ResourceView";
import { useUpdates } from "./state/useUpdates";
import { UpdateDialogs } from "./components/About";
import { useState, useEffect } from "react";
import { NOT_INSTALLED } from "./state/existingDocker";
import { demo, desktop, dockerDesktop, engine, engineState, remote, resetDemo, keepInTray } from "./inventory";
import { rowKey } from "./domain/runtimes";
import { inSettings, type Page } from "./domain/resources";

import { CommandPalette } from "./components/CommandPalette";
import { withVolumeSizes } from "./domain/cleanup";
import { DiskCleanup } from "./screens/DiskCleanup";
import type { SettingsPage } from "./screens/Settings";
import { RestoreBackup } from "./components/RestoreBackup";
import { useDiskUsage } from "./state/useDiskUsage";
import { usePalette } from "./state/usePalette";
import { useOverview, useResourceSummary } from "./state/useOverview";
import { useInventory } from "./state/useInventory";
import { Containers } from "./screens/Containers";
import { EngineCenter } from "./screens/EngineCenter";


const BackupCenter = lazy(async () => ({default:(await import("./screens/BackupCenter")).BackupCenter}));
const ApiClient = lazy(async () => ({default:(await import("./screens/ApiClient")).ApiClient}));

export function App() {
  const [page, setPage] = useState<Page>(() =>
    desktop && engine === "native" && window.sessionStorage.getItem("stacklab.setup") === "native"
      || desktop && engine === "remote" && !remote.available() ? "Engine Center" : firstPage()
  );
  const { current, beforeLeave } = useWorkspaces();
  const [sidebarPreference, setSidebarPreference] = useState<boolean | undefined>(() => {
    try {
      const mode = window.localStorage?.getItem("stacklab.sidebar");
      return mode === "icons" ? true : mode === "full" ? false : undefined;
    } catch { return undefined; }
  });
  const [narrow, setNarrow] = useState(() => window.matchMedia?.("(max-width: 1089px)").matches ?? false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1089px)");
    const update = () => setNarrow(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const collapsed = sidebarPreference ?? narrow;
  function toggleSidebar() {
    setSidebarPreference(!collapsed);
    try { window.localStorage.setItem("stacklab.sidebar", collapsed ? "full" : "icons"); }
    catch { /* Keep this window's preference when storage is unavailable. */ }
  }
  const state = useInventory(page);
  const [muted, mute] = useState(false);
  const [resourceKey,focusResource]=useState("");
  const [requested,request]=useState<{id:string;port:string}>();
  const summary = useResourceSummary(state.sources);
  const disk = useDiskUsage(state.sources, page === "Volumes" || page === "Disk cleanup");
  const inventory = summary && { ...summary, groups: withVolumeSizes(summary.groups, disk.usage) };
  const [palette, openPalette] = useState(false);
  const [wanted, want] = useState<React.ComponentProps<typeof ApiClient>["wanted"]>();
  const [section, showSection] = useState<SettingsPage>();
  const resources = inventory?.data;
  const { metrics } = useOverview();
  const updates = useUpdates(() => !beforeLeave?.current);
  const control = useEngineControl(() => void state.refresh());
  useEffect(() => {
    // Also when the docker command in the terminal uses this engine, so it works after a restart.
    // Once per launch. Reloading the window must not restart an engine the user stopped.
    if (!desktop || !control.report || !(startsEngine() || control.report.terminal) || window.sessionStorage.getItem("stacklab.engineStarted")) return;
    window.sessionStorage.setItem("stacklab.engineStarted", "yes");
    if (!control.report.active && !engineState(control.report).missing.length) void control.manage(true);
  }, [control.report]);
  useEffect(() => { if (desktop) void keepInTray(keepsInTray()).catch(() => {}); }, []);
  useEngineRest(state, control, minutes => notify({ tone: "mint", title: "StackLab Engine stopped to save memory",
    detail: "No container ran for " + minutes + " minutes. Start it from the sidebar" }));
  const [reconnecting, setReconnecting] = useState(true);
  const [resetting, askReset] = useState(false);
  const [toast, notify] = useState<Notice | null>(null);
  useEffect(() => { if (!state.stale) setReconnecting(true); }, [state.stale]);
  const monitoring = useMonitoring(state.sources, page === "Containers" || inSettings(page), alert => announce({ tone: "amber", title: alert.name + " is above its " + (alert.measure === "cpu" ? "CPU" : "memory") + " limit",
    detail: percent(alert.value) + " on " + alert.label + ", limit " + alert.limit + "%" }, notify));
  useAlerts(state.sources, notify);
  async function navigate(next: Page) {
    if (page === "TestLab" && next !== page && beforeLeave?.current && !await beforeLeave.current()) return false;
    if (desktop && page === "Engine Center" && next !== page && next !== "Containers") void state.refresh();
    if (desktop && page === "Containers" && next === page && !state.busy) void state.refresh();
    state.toggle(false);
    state.setMonitor(false);
    focusResource("");
    showSection(undefined);
    if (next !== "TestLab") request(undefined);
    setPage(next);
    return true;
  }
  /** Engine Center, Backup Center and Disk cleanup are sections of Settings, and pages that other screens can open. */
  async function showSettings(next: SettingsPage) {
    if (!await navigate(next === "center" ? "Engine Center" : next === "backups" ? "Backup Center" : next === "cleanup" ? "Disk cleanup" : "Settings")) return false;
    showSection(next);
    return true;
  }
  // Waits for TestLab to close, because an update does not start while it is open.
  const [updating, startUpdate] = useState(false);
  useEffect(() => {
    if (!updating || page === "TestLab") return;
    startUpdate(false);
    void updates.install();
  }, [updating, page]);
  const picking = page === "Engine Center" && state.stale && reconnecting && engine !== "remote";
  function inspectContainer(server: string, runtime: string, id: string) {
    const source = state.sources.find(s => s.server === server && s.label === runtime);
    if (!source) return;
    navigate("Containers");
    state.filter("");
    state.search("");
    state.select(rowKey({id, runtime: desktop ? source : undefined}));
  }
  async function showContainer(key: string, action?: "start" | "stop" | "restart") {
    if (!await navigate("Containers")) return;
    state.filter("");
    state.search("");
    state.select(key);
    if (action) state.show(action);
  }
  async function openRequest(next: typeof wanted) {
    if (page === "TestLab" || await navigate("TestLab")) want(next);
  }
  const commands = usePalette(palette, current?.id, state.rows, inventory?.groups ?? [], !!state.server && !state.stale && !state.busy, {
    navigate: next => void navigate(next),
    act: (key, action) => void showContainer(key, action),
    create: async () => { if (await navigate("Containers")) state.show("create"); },
    resource: async (next, key) => { if (await navigate(next)) focusResource(key); },
    request: saved => void openRequest({ saved }),
    settings: next => void showSettings(next),
  });
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest(".xterm")) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      openPalette(true);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  // A Docker that is installed but not reachable must not look like an empty list.
  const unseen = dockerDesktop && !muted && !state.stale && ["Containers", "Images", "Volumes", "Networks"].includes(page) ?
    state.hidden.find(({ engine, reason }) => engine === "local" && reason !== NOT_INSTALLED) : undefined;
  const header = { sources: state.sources, failures: state.failures, server: state.server, busy: state.busy,
    openCenter: () => navigate("Engine Center"), onRefresh: () => void state.refresh() };
  return (
    <NavigationContext.Provider value={{
      collapsed, toggleSidebar, metrics, engine: control, updates,
      busy: state.busy, connected: !!state.server, stale: state.stale,
      running: state.rows.filter(r => r.state === "running").length,
      counts: {
        Containers: state.time ? state.rows.length : undefined,
        Images: resources?.reduce((n,r) => n + r.images.length,0),
        Volumes: resources?.reduce((n,r) => n + r.volumes.length,0),
        Networks: resources?.reduce((n,r) => n + r.networks.length,0),
      }
    }}>
      <Sidebar page={page} navigate={navigate}/>
      <div className="app-main">
        {demo && <PageBanner tone="mint" title="Demo data. Changes are isolated from Live" action={<button className="btn small" aria-label="Reset demo" disabled={state.busy} onClick={() => askReset(true)}>Reset demo</button>}/>}
        {state.stale && page !== "Engine Center" && <PageBanner title={"Stale snapshot from " + state.time + ". Container actions are disabled"} action={<button className="btn small" disabled={state.busy} onClick={() => void state.refresh()}>
          {state.busy ? "Reconnecting…" : "Reconnect"}</button>}/>}
        {unseen && <PageBanner title="Your Docker is not shown" action={<>
          <button className="btn small" disabled={state.busy} onClick={() => void state.refresh()}>Try again</button>
          <button className="btn small ghost" onClick={() => mute(true)}>Hide</button></>}>{unseen.reason}</PageBanner>}
        {page === "TestLab" && <Suspense fallback={<p role="status">Opening TestLab…</p>}><ApiClient wanted={wanted} taken={() => want(undefined)} header={header} rows={state.stale ? [] : state.rows}
          selected={requested?.id ?? ""} initialPort={requested?.port} refresh={() => state.refresh()} navigate={navigate} notify={notify}/></Suspense>}
        {(page === "Images" || page === "Networks" || page === "Volumes") &&
          <ResourceView key={page + resourceKey} initialKey={resourceKey} inspectContainer={inspectContainer} inventory={inventory} page={page} navigate={navigate} header={header} />}
        {picking && <EnginePicker lost={state.time} reconnect={() => void state.refresh()} dismiss={() => setReconnecting(false)}/>}
        {inSettings(page) && !picking && <Settings section={page === "Engine Center" ? "center" : page === "Backup Center" ? "backups" : page === "Disk cleanup" ? "cleanup" : section} show={next => void showSettings(next)} monitoring={monitoring} updates={updates} engineSupported={control.supported} engineChanged={() => void control.check()} header={header} containers={state.rows.length} rows={state.stale ? [] : state.rows}>
          {page === "Engine Center" ? <EngineCenter navigate={navigate} control={control}/> : page === "Backup Center" ? <Suspense fallback={<p role="status">Opening…</p>}><BackupCenter state={state} inventory={inventory} header={header} navigate={navigate}/></Suspense> :
            page === "Disk cleanup" ? <DiskCleanup state={state} inventory={inventory} disk={disk} navigate={navigate} notify={notify}/> : undefined}</Settings>}
        <Containers links={{groups:inventory?.groups,inspect:(page,key)=>{
          void navigate(page);
          focusResource(key);
        }}} page={page} navigate={navigate} state={state} notify={notify}
          series={monitoring.series} openPort={(row, port) => { request({ id: rowKey(row), port }); void navigate("TestLab"); }} />
      </div>
      <ConfirmDialog open={resetting} title="Reset demo data" confirm="Reset demo"
        description="Restore the sample containers and clear demo history." onClose={() => askReset(false)} onConfirm={async () => {
          askReset(false);
          resetDemo();
          state.search(""); state.filter(""); state.select("");
          await state.refresh("");
          notify({ title: "Demo data restored", detail: "Sample containers are back to their first state" });
        }}/>
      {desktop && <RestoreBackup state={state} groups={inventory?.groups} navigate={next => void navigate(next)}/>}
      {palette && <CommandPalette commands={commands} close={() => openPalette(false)}/>}
      <Toast notice={toast} dismiss={() => notify(null)}/>
      <UpdateDialogs updates={updates} open={async install => { if (await showSettings("about") && install) startUpdate(true); }}/>
    </NavigationContext.Provider>
  );
}
