import { About } from "./components/About";
import { useState } from "react";
import { desktop, engine } from "./inventory";
import type { Page } from "./domain/resources";
import { useInventory } from "./state/useInventory";
import { Containers } from "./screens/Containers";
import { EngineCenter } from "./screens/EngineCenter";

export function App() {
  const [page, setPage] = useState<"Containers" | "Engine Center">(() =>
    desktop && engine === "native" && window.sessionStorage.getItem("stacklab.setup") === "native"
      ? "Engine Center" : "Containers"
  );
  const state = useInventory(page);
  function navigate(next: Page) {
    if (next !== "Containers" && next !== "Engine Center") return;
    if (desktop && next === "Containers" && page !== next) void state.refresh();
    setPage(next);
  }

  return (
    <>
      {page === "Engine Center" && <EngineCenter navigate={navigate} />}
      <Containers page={page} navigate={navigate} state={state} />
      <About />
    </>
  );
}
