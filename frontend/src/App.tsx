import type { Activity } from "./domain/overview";
import { ApiClient } from "./screens/ApiClient";
import { useState } from "react";
import { desktop, engine } from "./inventory";
import type { Page } from "./domain/resources";
import { useInventory } from "./state/useInventory";
import { Containers } from "./screens/Containers";
import { EngineCenter } from "./screens/EngineCenter";
import { ResourceView } from "./screens/ResourceView";
import { Overview } from "./screens/Overview";

export function App() {
  const [page, setPage] = useState<Page>(() =>
    desktop && engine === "native" && window.sessionStorage.getItem("stacklab.setup") === "native"
      ? "Engine Center" : "Containers"
  );
  const [latest, setLatest] = useState<Activity | null>();
  const [apiOpened, openApi] = useState(false);
  function navigate(next: Page) {
    if (next === "API client") openApi(true);
    // Mark inventory busy before Overview mounts and requests resource details.
    if (next === "Overview" && page !== next && !busy) void refresh();
    setPage(next);
  }
  const state = useInventory(page);
  const { server, connection, busy, refresh, rows, time, error, snapshotServer } = state;

  return (
    <>
      {page === "Engine Center" ? (
        <EngineCenter navigate={next => {
          navigate(next);
          if (next === "Containers" && desktop) void refresh();
        }} />
      ) : page === "Overview" ? (
        <Overview latest={latest} containers={status => {
            state.search("");
            state.filter(status);
            state.setMonitor(false);
            state.select(rows.find(row => !status || row.state === status)?.id ?? "");
            navigate("Containers");
          }} snapshotServer={snapshotServer} rows={rows} time={time} error={error} navigate={navigate}
          header={{ server, connection, busy, openCenter: () => navigate("Engine Center"), onRefresh: () => void refresh() }}
          inspect={next => {
            state.search("");
            state.filter("");
            state.select(next);
            state.setMonitor(false);
            navigate("Containers");
          }} />
      ) : page !== "Containers" && page !== "API client" && <ResourceView page={page} navigate={navigate} />}
      {apiOpened && <ApiClient onResult={setLatest} active={page === "API client"} rows={server ? rows : []}
        selected={state.id} navigate={navigate}
        header={{ server, connection, busy, openCenter: () => navigate("Engine Center"), onRefresh: () => void refresh() }} />}
      {/* Keep request drafts and inspector dimensions across navigation. */}
      <Containers page={page} navigate={navigate} state={state} />
    </>
  );
}
