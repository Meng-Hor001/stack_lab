import { rowKey } from "../domain/runtimes";
import type { Page } from "../domain/resources";
import type { useInventory } from "../state/useInventory";
import { commandError } from "../ipc/errors";
import { Monitor } from "../components/Monitor";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  demo, desktop, runtimeClient, confirmed, resetDemo,
  create,
  change,
  label,
  matches,
} from "../inventory";
import { Dock } from "../components/Dock";
import { ContainerDetails } from "../components/ContainerDetails";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import { Splitter } from "../components/Splitter";
import { ContainerTable } from "../components/ContainerTable";
import { ContainerDialog } from "../components/ContainerDialog";

type Props = {
  page: Page;
  navigate: (page: Page) => void;
  state: ReturnType<typeof useInventory>;
};

export function Containers({ page, navigate, state }: Props) {
  const {
    rows, sources, server, failures, time, stale, busy, lock, error, fail, notice, tell,
    id, select, q, search, status, filter, autoRefresh, setAutoRefresh, refresh,
    monitor, setMonitor, menu, toggle, modal, show,
  } = state;
  const [generation, reset] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const [height, resize] = useState(410),
    [width, adjust] = useState(376);
  const row = rows.find((r) => rowKey(r) === id),
    visible = rows.filter((r) => matches(r, q, status, server));
  const running = rows.filter((r) => r.state === "running").length;
  const [open, setOpen] = useState({ host: "", logs: false });
  function focus(next: typeof open) {
    setMonitor(false);
    setOpen(previous => next.logs ? { ...next, host: previous.host } : next);
  }
  useEffect(() => {
    setMonitor(false);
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
      const source = modal === "create"
        ? sources.find(source => source.engine === get("runtime"))
        : row?.runtime;
      if (desktop && !source) throw Error("Select an available runtime first.");
      const client = source ? runtimeClient(source.engine) : undefined;
      let next = row?.id ?? "";
      if (modal === "create") {
        if (!!get("host") !== !!get("target"))
          throw Error("Enter both ports or leave both empty.");
        next = await (desktop ? client!.create : create)({
          name: get("name"),
          image: get("image"),
          host: Number(get("host")) || null,
          target: Number(get("target")) || null,
        });
      } else if (row) await (desktop ? client!.change : change)(row, modal);
      close();
      const latest = await refresh(rowKey({ id: next, runtime: desktop ? source : undefined }));
      if (!latest) return;
      const owner = (r: typeof source) => r?.engine === source?.engine && r?.server === source?.server;
      if (desktop && !latest.sources.some(owner)) {
        fail("Could not verify the action on the original runtime. Check Engine Center before retrying.");
        return;
      }
      const updated = desktop ? latest.rows.filter(r => owner(r.runtime)) : latest.rows;
      if (!confirmed(updated, next, modal, row?.started)) {
        fail(
          modal === "restart"
            ? "Restart could not be verified. Check the container before retrying."
            : "Docker returned, but the expected state was not observed. Check the inventory before retrying.",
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
      const { message, code } = commandError(e);
      if (code === "outcome_unknown") {
        show(null);
        await refresh();
        fail(message);
      } else if (code === "cancelled") close();
      else fail(message);
    } finally {
      lock(false);
    }
  }
  const removable = ["created", "exited", "dead"].includes(row?.state || "");
  return (
      <div className={page === "Containers" ? "contents" : "hidden"}>
      <Header openCenter={() => navigate("Engine Center")} server={server} sources={sources} failures={failures} busy={busy} onRefresh={() => {
        tell("");
        void refresh();
      }} />
      <Sidebar page="Containers" navigate={navigate} />
      <main className="grid min-w-0 min-h-0" style={{ gridTemplateRows: row ? "min(" + height + "px, 62vh) 1fr" : "minmax(0,1fr)" }}>
        <div
          className="grid min-w-0 min-h-0 relative"
          style={{
            gridTemplateColumns: row ? "minmax(0,1fr) min(" + width + "px, 48%)" : "minmax(0,1fr)",
          }}
        >
          <section className="flex min-w-0 min-h-0 flex-col">
            <div className="panel-bar bg-transparent! overflow-auto whitespace-nowrap">
              <h1>All containers</h1>
              {time && <code>{rows.length} total</code>}
              <code className="ml-auto max-[961px]:hidden">Snapshot　{time || "—"}</code>
              {desktop && <button className="plain shrink-0 text-soft aria-pressed:text-mint"
                aria-pressed={autoRefresh} aria-label="Automatic refresh every 5 seconds"
                onClick={() => setAutoRefresh(v => !v)}>
                {autoRefresh ? "Auto · 5s" : "Manual"}
              </button>}
              {demo && <button className="ml-auto min-[962px]:ml-0" disabled={busy} onClick={() => show("reset")}>Reset demo</button>}
            </div>
            <div className="flex items-center gap-2 px-5 flex-none h-12 overflow-auto max-[1191px]:px-2 max-[961px]:min-h-[76px] max-[961px]:flex-wrap">
              <input className="w-[min(312px,43%)] bg-[url(/icons/search.svg)] bg-position-[10px_center] bg-no-repeat pl-[30px] max-[961px]:w-[130px]"
                type="search"
                placeholder="Name, project, service, ID or port"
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
                {[...new Set([...rows.map((r) => r.state), "unhealthy", status])]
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
                        : "No reachable runtimes. Check connections in Engine Center."
                      : rows.length
                        ? "No matches"
                        : "No containers on connected runtimes."}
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
          {row && <>
          <aside className="relative min-h-0 overflow-auto border-l border-edge bg-raised [&_button[aria-pressed=true]]:text-mint">
            <Splitter side size={width} onResize={adjust} />
            <div className="panel-bar border-b border-edge bg-transparent!">
              <h2>Container details</h2>
              <button className="plain" aria-label="Close container details and health" disabled={busy} onClick={() => select("")}>×</button>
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
          </>}
        </div>
        {page === "Containers" && monitor && row ? (
          <Monitor
            key={id + row.state}
            row={row}
            close={() => setMonitor(false)}
          />
        ) : null}
        {row && <div className="min-h-0 min-w-0 [&:not([hidden])]:grid" hidden={!!(monitor && row)}>
          <Dock key={JSON.stringify([server, id, generation, row?.state, row?.started, row?.restarts, row?.ports, open.host])} row={row} offline={stale} open={open} visible={page === "Containers" && !monitor && !stale} />
        </div>}
      </main>
      <ContainerDialog dialog={dialog} modal={modal} busy={busy} close={close}
        submit={submit} rows={rows} sources={sources} row={row} server={server} error={error} />
      </div>
  );
}
