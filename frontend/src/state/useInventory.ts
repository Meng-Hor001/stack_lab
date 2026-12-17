import { useEffect, useRef, useState } from "react";
import { desktop, allContainers, type Action } from "../inventory";
import { rowKey, type Fleet } from "../domain/runtimes";
import { commandError } from "../ipc/errors";
import type { Page } from "../domain/resources";

export function useInventory(page: Page) {
  const [snapshot, setSnapshot] = useState<Fleet>();
  const [connected, setConnected] = useState(false);
  const rows = snapshot?.rows ?? [];
  const sources = connected ? snapshot?.sources ?? [] : [];
  const snapshotServer = snapshot?.sources[0]?.server ?? "";
  const server = connected ? snapshotServer : "";
  const failures = snapshot?.failures ?? [];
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
      const data = await allContainers();
      if (request !== revision.current) return;
      setSnapshot(data);
      setConnected(true);
      select(current => {
        const key = current === id ? prefer : current;
        return data.rows.some(r => rowKey(r) === key) ? key : "";
      });
      stamp(new Date().toTimeString().slice(0, 8));
      if (!data.rows.some(r => rowKey(r) === prefer)) {
        setMonitor(false);
        toggle(false);
      }
      return data;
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
    if (page !== "Engine Center") void refresh();
  }, []);
  useEffect(() => {
    if (!desktop || !autoRefresh || busy || modal || menu ||
        monitor || (page !== "Overview" && page !== "Containers") || (server && error)) return;
    const sync = () => {
      if (!document.hidden && !document.querySelector("dialog[open]")) void refresh(id);
    };
    const timer = window.setInterval(sync, 5000);
    window.addEventListener("focus", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [autoRefresh, server, busy, modal, menu, monitor, page, error, id]);
  return {
    rows, sources, server, failures, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, autoRefresh, setAutoRefresh, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
    snapshotServer,
  };
}
