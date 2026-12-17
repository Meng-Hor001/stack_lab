import { Overview } from "../screens/Overview";
import { EngineCenter } from "./EngineCenter";
import { ResourceView } from "./ResourceView";
import type { Page } from "../resources";
import { confirmed, demo, desktop, engine, resetDemo } from "../inventory";
import { Monitor } from "./Monitor";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  inventory,
  create,
  change,
  label,
  matches,
  type Connection,
  type Container,
  type Action,
} from "../inventory";
import { Dock } from "./Dock";
import { ContainerDetails } from "./ContainerDetails";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";
import { Splitter } from "./Splitter";
import { ContainerTable } from "./ContainerTable";
import { ContainerDialog } from "./ContainerDialog";

export function App() {
  const [page, navigate] = useState<Page>(desktop && engine === "native" && window.sessionStorage.getItem("stacklab.setup") === "native" ? "Engine Center" : "Containers");
  const [rows, setRows] = useState<Container[]>([]),
    [images, setImages] = useState<string[]>([]),
    [server, setServer] = useState("");
  const [snapshotServer, setSnapshotServer] = useState("");
  const [connection, setConnection] = useState<Connection>();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [id, select] = useState(""),
    [q, search] = useState(""),
    [status, filter] = useState("");
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState(""),
    [time, stamp] = useState("");
  const [generation, reset] = useState(0);
  const stale = Boolean(time && !server);
  const [monitor, setMonitor] = useState(false);
  const [menu, toggle] = useState(false),
    [modal, show] = useState<Action | "create" | "reset" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [height, resize] = useState(410),
    [width, adjust] = useState(376);
  const row = rows.find((r) => r.id === id),
    visible = rows.filter((r) => matches(r, q, status, server));
  const running = rows.filter((r) => r.state === "running").length;
  const [open, setOpen] = useState({ host: "", logs: false });
  function focus(next: typeof open) {
    setMonitor(false);
    setOpen(next);
  }
  async function refresh(prefer = id) {
    lock(true);
    fail("");
    try {
      const data = await inventory();
      setRows(data.rows);
      setImages(data.images);
      setServer(data.server);
      setSnapshotServer(data.server);
      setConnection(data.connection);
      select(
        data.rows.some((r) => r.id === prefer)
          ? prefer
          : (data.rows[0]?.id ?? ""),
      );
      stamp(new Date().toTimeString().slice(0, 8));
      return data.rows;
    } catch (e) {
      fail(String(e));
      setMonitor(false);
      setServer("");
      setConnection(undefined);
      toggle(false);
      setImages([]);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    window.sessionStorage.removeItem("stacklab.setup");
    if (page === "Containers") void refresh();
  }, []);
  useEffect(() => {
    if (page === "Overview") {
      if (!busy) void refresh();
    }
  }, [page]);
  useEffect(() => {
    if (!desktop || !autoRefresh || !server || busy || modal || menu ||
        monitor || page !== "Containers" || error) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !document.querySelector("dialog[open]")) void refresh(id);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, server, busy, modal, menu, monitor, page, error, id]);
  useEffect(() => {
    toggle(false);
    setOpen({ host: "", logs: false });
  }, [id]);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  function close() {
    show(null);
    fail("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || busy || !server) return;
    if (modal === "reset") {
      resetDemo();
      reset(v => v + 1);
      search("");
      filter("");
      setMonitor(false);
      setOpen({ host: "", logs: false });
      toggle(false);
      close();
      await refresh("");
      tell("Demo data restored.");
      return;
    }
    const fields = new FormData(event.currentTarget);
    const get = (k: string) => String(fields.get(k) || "").trim();
    lock(true);
    fail("");
    tell("");
    try {
      let next = id;
      if (modal === "create") {
        if (!!get("host") !== !!get("target"))
          throw Error("Enter both ports or leave both empty.");
        next = await create({
          name: get("name"),
          image: get("image"),
          host: Number(get("host")) || null,
          target: Number(get("target")) || null,
        });
      } else if (row) await change(row, modal);
      close();
      const latest = await refresh(next);
      if (!latest) return;
      if (!confirmed(latest, next, modal)) {
        fail(
          "Docker returned, but the expected state was not observed. Check the inventory before retrying.",
        );
        return;
      }
      tell(
        {
          create: "Container created. Start it when ready.",
          start: "Container started.",
          stop: "Container stopped.",
          restart: "Container restarted.",
          remove: "Container removed.",
        }[modal],
      );
    } catch (e) {
      const message = String(e);
      if (message.includes("uncertain")) {
        show(null);
        await refresh();
        fail(message);
      } else if (message === "Cancelled.") close();
      else fail(message);
    } finally {
      lock(false);
    }
  }
  const removable = ["created", "exited", "dead"].includes(row?.state || "");
  return (
    <>
      {page === "Engine Center" ? (
        <EngineCenter navigate={next => {
          navigate(next);
          if (next === "Containers" && desktop) void refresh();
        }} />
      ) : page === "Overview" ? (
        <Overview snapshotServer={snapshotServer} rows={rows} time={time} error={error} navigate={navigate}
          header={{ server, connection, busy, openCenter: () => navigate("Engine Center"), onRefresh: () => void refresh() }}
          inspect={next => {
            search(""); filter(""); select(next); setMonitor(false); navigate("Containers");
          }} />
      ) : page !== "Containers" && <ResourceView page={page} navigate={navigate} />}
      <div className={page === "Containers" ? "contents" : "hidden"}>
      <Header openCenter={() => navigate("Engine Center")} server={server} connection={connection} busy={busy} onRefresh={() => {
        tell("");
        void refresh();
      }} />
      <Sidebar page="Containers" navigate={navigate} />
      <main className="grid min-w-0 min-h-0" style={{ gridTemplateRows: "min(" + height + "px, 62vh) 1fr" }}>
        <div
          className="grid min-w-0 min-h-0 relative"
          style={{
            gridTemplateColumns: "minmax(0,1fr) min(" + width + "px, 48%)",
          }}
        >
          <section className="flex min-w-0 min-h-0 flex-col">
            <div className="panel-bar bg-transparent! overflow-auto whitespace-nowrap">
              <h1>Containers</h1>
              {time && <code>{rows.length} total</code>}
              <code className="ml-auto max-[961px]:hidden">Snapshot　{time || "—"}</code>
              {desktop && <button className="plain shrink-0 text-soft aria-pressed:text-mint"
                aria-pressed={autoRefresh} aria-label="Automatic refresh every 15 seconds"
                onClick={() => setAutoRefresh(v => !v)}>
                {autoRefresh ? "Auto · 15s" : "Manual"}
              </button>}
              {demo && <button className="ml-auto min-[962px]:ml-0" disabled={busy} onClick={() => show("reset")}>Reset demo</button>}
            </div>
            <div className="flex items-center gap-2 px-5 flex-none h-12 overflow-auto max-[1191px]:px-2 max-[961px]:min-h-[76px] max-[961px]:flex-wrap">
              <input className="w-[min(312px,43%)] bg-[url(/icons/search.svg)] bg-position-[10px_center] bg-no-repeat pl-[30px] max-[961px]:w-[130px]"
                type="search"
                placeholder="Search name, ID, image or port"
                aria-label="Search containers"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              <select
                aria-label="Status"
                value={status}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">All statuses</option>
                {[...new Set([...rows.map((r) => r.state), status])]
                  .filter(Boolean)
                  .map((s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ))}
              </select>
              <button
                disabled={busy || !server}
                className="ml-auto max-[961px]:ml-0"
                onClick={() => show("create")}
              >
                <img alt="" src="/icons/plus.svg" />
                Create container
              </button>
            </div>
            <div className="flex-1 overflow-auto">
              <ContainerTable visible={visible} row={row} busy={busy} select={select} />
              {!visible.length && (
                <p>
                  {busy
                    ? "Loading…"
                    : !server
                      ? !desktop ? "Docker access requires the desktop app. Run pnpm dev, or choose Demo to explore sample data."
                        : engine === "native" ? "Open Engine Center to check the setup and start StackLab Engine."
                        : engine === "stacklab" ? "Private Docker is unavailable. Start the engine or refresh to reconnect."
                        : "Engine unavailable. Check the selected Docker socket and refresh."
                      : rows.length
                        ? "No matches"
                        : "No containers on this engine."}
                </p>
              )}
            </div>
            <footer className="min-h-[42px] max-h-[74px] overflow-auto" role="status">
              {stale ? (
                <span role="alert" className="text-danger" title={error}>Stale snapshot · {time} · Container actions disabled
                  <button className="plain h-5" disabled={busy} onClick={() => void refresh()}>Reinspect</button>
                </span>
              ) : error && !modal ? (
                <span className="text-danger">{error}</span>
              ) : row && !visible.includes(row) ? (
                <span>Selection hidden by filters
                  <button className="plain h-5 text-mint" onClick={() => { search(""); filter(""); }}>Clear filters</button>
                </span>
              ) : (
                notice ||
                (demo ? "Demo data · Changes are isolated from Live" : visible.length +
                  " containers · " +
                  running +
                  " running · " +
                  rows.filter((r) => r.state === "exited").length +
                  " stopped")
              )}
            </footer>
          </section>
          <aside className="relative min-h-0 overflow-auto border-l border-edge bg-raised [&_button[aria-pressed=true]]:text-mint">
            <Splitter side size={width} onResize={adjust} />
            <div className="panel-bar border-b border-edge bg-transparent!">
              <h2>Container details</h2>
              <button
                className="plain ml-auto"
                aria-pressed={monitor}
                disabled={!row || stale || busy}
                onClick={() => setMonitor(!monitor)}
              >
                Metrics
              </button>
              <button
                aria-label="More actions"
                className="plain"
                disabled={!row || stale || busy}
                onClick={() => toggle(!menu)}
              >
                <img alt="" src="/icons/more.svg" />
              </button>
            </div>
            {menu && (
              <div className="rounded-[10px] border border-edge bg-raised shadow-[0_12px_32px_#0007] [&_p]:mx-0 [&_p]:wrap-anywhere absolute right-3.5 top-11 z-4 p-5">
                <button className="plain ml-auto" onClick={() => toggle(false)}>Close menu</button>
                <button
                  disabled={!removable || busy}
                  className="text-danger"
                  onClick={() => {
                    toggle(false);
                    show("remove");
                  }}
                >
                  Remove
                </button>
                {!removable && <p>Stop before removing.</p>}
                <p>Created {row?.created}</p>
              </div>
            )}
            {row && (
              <ContainerDetails
                row={row}
                busy={busy || stale}
                focus={focus}
                show={show}
                tell={tell}
                fail={fail}
              />
            )}
          </aside>
          <Splitter side={false} size={height} onResize={resize} />
        </div>
        {page === "Containers" && monitor && row ? (
          <Monitor
            key={id + row.state}
            row={row}
            close={() => setMonitor(false)}
          />
        ) : null}
        <div className="min-h-0 min-w-0 [&:not([hidden])]:grid" hidden={!!(monitor && row)}>
          <Dock key={id + generation} row={row} offline={stale} open={open} visible={page === "Containers" && !monitor && !stale} />
        </div>
      </main>
      <ContainerDialog dialog={dialog} modal={modal} busy={busy} close={close}
        submit={submit} rows={rows} images={images} row={row} server={server} error={error} />
      </div>
    </>
  );
}
