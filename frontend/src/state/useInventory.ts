import { useEffect, useRef, useState } from "react";
import { allContainers, type Action } from "../inventory";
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
  }, []);
  useEffect(() => {
    if (page === "Containers") void refresh();
  }, [page]);
  return {
    rows, sources, server, failures, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
    snapshotServer,
  };
}
