import { Header } from "./components/Header";
import { NavigationContext } from "./components/Sidebar";
import { useWorkspaces } from "./state/Workspaces";
import { ApiClient } from "./screens/ApiClient";
import { ResourceView } from "./screens/ResourceView";
import { About } from "./components/About";
import { useState, useEffect } from "react";
import { desktop, engine } from "./inventory";
import { rowKey } from "./domain/runtimes";
import type { Page } from "./domain/resources";

import { useResourceSummary } from "./state/useOverview";
import { useInventory } from "./state/useInventory";
import { Containers } from "./screens/Containers";
import { EngineCenter } from "./screens/EngineCenter";

export function App() {
  const [page, setPage] = useState<Page>(() =>
    desktop && engine === "native" && window.sessionStorage.getItem("stacklab.setup") === "native"
      ? "Engine Center" : "Containers"
  );
  const { beforeLeave } = useWorkspaces();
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
  const [resourceKey,focusResource]=useState("");
  const [apiPort,setApiPort] = useState("");
  const [compose, setCompose] = useState(false);
  const inventory = useResourceSummary(state.sources);
  const resources = inventory?.data;
  const projects = new Set(state.rows.filter(r => r.compose_project).map(r =>
    JSON.stringify([r.runtime?.engine, r.runtime?.server, r.compose_project])));
  async function navigate(next: Page, onlyProjects = false) {
    if (page === "API client" && next !== page && beforeLeave?.current && !await beforeLeave.current())
      return false;
    if (next === "Containers") {
      if (compose !== onlyProjects) {
        state.filter("");
        state.search("");
        state.select("");
      }
      setCompose(onlyProjects);
    }
    if (desktop && page === "Engine Center" && next !== page && next !== "Containers") void state.refresh();
    if (desktop && page === "Containers" && next === page && !state.busy) void state.refresh();
    state.toggle(false);
    state.setMonitor(false);
    if (next !== "API client") setApiPort("");
    focusResource("");
    setPage(next);
    return true;
  }
  function inspectContainer(server: string, runtime: string, id: string) {
    const source = state.sources.find(s => s.server === server && s.label === runtime);
    if (!source) return;
    navigate("Containers");
    state.filter("");
    state.search("");
    state.select(rowKey({id, runtime: desktop ? source : undefined}));
  }
  async function searchContainers() {
    if (!await navigate("Containers")) return;
    state.filter("");
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>("#container-query");
      input?.focus();
      input?.select();
    });
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest(".xterm")) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      searchContainers();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const header = { sources: state.sources, failures: state.failures, server: state.server, busy: state.busy,
    openCenter: () => navigate("Engine Center"), onRefresh: () => void state.refresh() };
  return (
    <NavigationContext.Provider value={{
      collapsed, toggleSidebar, compose, projects: () => navigate("Containers", true), search: searchContainers,
      busy: state.busy, connected: !!state.server, stale: state.stale,
      running: state.rows.filter(r => r.state === "running").length,
      counts: {
        Containers: state.time ? state.rows.length : undefined,
        Compose: state.time ? projects.size : undefined,
        Images: resources?.reduce((n,r) => n + r.images.length,0),
        Volumes: resources?.reduce((n,r) => n + r.volumes.length,0),
        Networks: resources?.reduce((n,r) => n + r.networks.length,0),
      }
    }}>
      {page === "API client" && <ApiClient refresh={() => state.refresh()} header={header} rows={state.stale ? [] : state.rows}
        selected={state.id} initialPort={apiPort} navigate={navigate} />}
      {(page === "Images" || page === "Networks" || page === "Volumes") &&
        <ResourceView initialKey={resourceKey} inspectContainer={inspectContainer} inventory={inventory} page={page} navigate={navigate} header={header} />}
      {page === "Engine Center" && <EngineCenter navigate={navigate} />}
      <Containers links={{groups:inventory?.groups,inspect:(page,key)=>{
        void navigate(page);
        focusResource(key);
      }}} openPort={port => {
        setApiPort(port);
        void navigate("API client");
      }} compose={compose} page={page} navigate={navigate} state={state} />
      <Header {...header} />
      <About />
    </NavigationContext.Provider>
  );
}
