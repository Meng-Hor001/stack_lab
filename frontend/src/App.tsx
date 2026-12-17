import { ApiClient } from "./screens/ApiClient";
import { ResourceView } from "./screens/ResourceView";
import { About } from "./components/About";
import { useState } from "react";
import { desktop, engine } from "./inventory";
import type { Page } from "./domain/resources";
import { rowKey } from "./domain/runtimes";
import { useInventory } from "./state/useInventory";
import { Containers } from "./screens/Containers";
import { EngineCenter } from "./screens/EngineCenter";
import { Overview } from "./screens/Overview";

export function App() {
  const [page, setPage] = useState<Page>(() =>
    desktop && engine === "native" && window.sessionStorage.getItem("stacklab.setup") === "native"
      ? "Engine Center" : "Overview"
  );
  const state = useInventory(page);
  function navigate(next: Page) {
    if (desktop && page === "Engine Center" && next !== page) void state.refresh();
    state.toggle(false);
    state.setMonitor(false);
    setPage(next);
  }
  function openList(status: string, key?: string) {
    state.filter(status);
    state.search("");
    const first = state.rows.find(r => !status || (status === "unhealthy" ? r.health === status : r.state === status));
    state.select(key ?? (first ? rowKey(first) : ""));
    navigate("Containers");
  }
  const header = { sources: state.sources, failures: state.failures, server: state.server, busy: state.busy,
    openCenter: () => navigate("Engine Center"), onRefresh: () => void state.refresh() };
  return (
    <>
      {page === "API client" && <ApiClient header={header} rows={state.stale ? [] : state.rows}
        selected={state.id} navigate={navigate} />}
      {(page === "Images" || page === "Networks" || page === "Volumes") &&
        <ResourceView page={page} navigate={navigate} header={header} />}
      {page === "Engine Center" && <EngineCenter navigate={navigate} />}
      {page === "Overview" && <Overview
        rows={state.rows} time={state.time} error={state.error} snapshotServer={state.snapshotServer}
        header={header}
        navigate={navigate} containers={openList} inspect={key => openList("", key)} />}
      <Containers page={page} navigate={navigate} state={state} />
      <About />
    </>
  );
}
