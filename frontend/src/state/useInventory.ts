import { useEffect, useRef, useState } from "react";
import { desktop, runtimeClient, allContainers, type Action } from "../inventory";
import { acknowledgeEvents, runtimeKey, rowKey, type Fleet } from "../domain/runtimes";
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
  const hidden = snapshot?.hidden ?? [];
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
    [modal, show] = useState<Action | "create" | "rename" | "pause" | "resume" | "events" | "configure" | null>(null);

  // A late read must never replace a newer selection or connection result.
  const revision = useRef(0);
  function suspended() {
    return document.hidden || live.current.busy || live.current.modal || live.current.menu ||
      !!document.querySelector('dialog[open], .resources[aria-busy="true"]');
  }
  async function refresh(prefer = id, background=false) {
    const request = ++revision.current;
    if (!background) {lock(true);fail("");}
    try {
      const data = await allContainers(!background);
      if (request !== revision.current || (background && suspended())) return;
      if (!connected) fail("");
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
      if (request !== revision.current || (background && suspended())) return;
      fail(commandError(e).message);
      setMonitor(false);
      setConnected(false);
      toggle(false);
    } finally {
      if (!background && request === revision.current) lock(false);
    }
  }
  useEffect(() => {
    window.sessionStorage.removeItem("stacklab.setup");
  }, []);
  useEffect(() => {
    if (["Containers", "Disk cleanup"].includes(page) || !time && page !== "Engine Center") void refresh();
  }, [page]);
  const live=useRef({busy,modal,menu,sources,connected,refresh,id});
  live.current={busy,modal,menu,sources,connected,refresh,id};
  useEffect(()=>{
    if (!desktop || page==="Engine Center") return;
    let active=true, pending=false, nextScan=Date.now()+30000;
    const cursors=new Map<string,number>();
    const blocked=()=>!active || suspended();
    async function check(){
      if (pending || blocked()) return;
      pending=true;
      const version=revision.current;
      const {sources,connected}=live.current;
      try {
        const changes=await Promise.allSettled(sources.map(async source=>{
          const key=runtimeKey(source);
          const [cursor,changed]=await runtimeClient(source.engine).inventoryEvents(
            cursors.get(key) ?? Math.floor(Date.now()/1000)-6);
          return {key,cursor,changed};
        }));
        if (blocked() || version!==revision.current) return;
        let update=!connected || Date.now()>=nextScan;
        for (const result of changes) {
          if (result.status==="fulfilled") {
            update ||= result.value.changed;
          } else if (commandError(result.reason).code!=="busy") {
            nextScan=Math.min(nextScan,Date.now()+8000);
          }
        }
        // Retry an interrupted read on the next tick, even if the event window has expired.
        if (update) nextScan=0;
        const snapshot = update ? await live.current.refresh(live.current.id,true) : null;
        if (!active) return;
        if (snapshot) nextScan=Date.now() + (snapshot.failures.length ? 8000 : 30000);
        acknowledgeEvents(cursors,changes,snapshot);
      } finally {pending=false;}
    }
    function wake(){nextScan=0; void check();}
    const timer=window.setInterval(check,4000);
    document.addEventListener("visibilitychange",wake);
    return ()=>{active=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",wake);};
  },[page]);
  return {
    rows, sources, server, failures, hidden, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
    snapshotServer,
  };
}
