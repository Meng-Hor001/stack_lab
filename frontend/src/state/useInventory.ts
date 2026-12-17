import { useEffect, useRef, useState } from "react";
import { desktop, inventory, type Action, type Snapshot } from "../inventory";
import { commandError } from "../ipc/errors";
import type { Page } from "../domain/resources";

export function useInventory(page: Page) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [connected, setConnected] = useState(false);
  const rows = snapshot?.rows ?? [];
  const snapshotServer = snapshot?.server ?? "";
  const server = connected ? snapshotServer : "";
  const images = connected ? snapshot?.images ?? [] : [];
  const connection = connected ? snapshot?.connection : undefined;
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [id, select] = useState(""),
    [q, search] = useState(""),
    [status, filter] = useState("");
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState(""),
    [time, stamp] = useState("");
  const stale = Boolean(time && !server);
  const [monitor, setMonitor] = useState(false);
  const [menu, toggle] = useState(false),
    [modal, show] = useState<Action | "create" | "reset" | null>(null);

  // A late read must never replace a newer selection or connection result.
  const revision = useRef(0);
  async function refresh(prefer = id) {
    const request = ++revision.current;
    lock(true);
    fail("");
    try {
      const data = await inventory();
      if (request !== revision.current) return;
      setSnapshot(data);
      setConnected(true);
      select(
        data.rows.some((r) => r.id === prefer)
          ? prefer
          : (data.rows[0]?.id ?? ""),
      );
      stamp(new Date().toTimeString().slice(0, 8));
      return data.rows;
    } catch (e) {
      if (request !== revision.current) return;
      fail(commandError(e).message);
      setMonitor(false);
      setConnected(false);
      toggle(false);
    } finally {
      if (request === revision.current) lock(false);
    }
  }
  useEffect(() => {
    window.sessionStorage.removeItem("stacklab.setup");
    if (page === "Containers") void refresh();
  }, []);
  useEffect(() => {
    if (page === "Overview" && !busy) void refresh();
  }, [page]);
  useEffect(() => {
    if (!desktop || !autoRefresh || !server || busy || modal || menu ||
        monitor || page !== "Containers" || error) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !document.querySelector("dialog[open]")) void refresh(id);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, server, busy, modal, menu, monitor, page, error, id]);
  return {
    rows, images, server, connection, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, autoRefresh, setAutoRefresh, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
    snapshotServer,
  };
}
