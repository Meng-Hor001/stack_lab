import { confirmed } from "./inventory";
import { Monitor } from "./Monitor";
import { useState, useEffect, useRef, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  inventory,
  create,
  change,
  demo,
  label,
  matches,
  type Container,
  type Action,
} from "./inventory";
import { Dock } from "./Dock";
import "./style.css";

const nav = [
  "Overview",
  "Containers",
  "Images",
  "Networks",
  "Volumes",
  "API client",
  "Logs",
  "Settings",
];
function Status({ state }: { state: string }) {
  return (
    <span className={state === "running" ? "mint" : "muted"}>
      <img
        alt=""
        src={"/icons/" + (state === "running" ? "running" : "stopped") + ".svg"}
      />
      {label(state)}
    </span>
  );
}
function App() {
  const [rows, setRows] = useState<Container[]>([]),
    [images, setImages] = useState<string[]>([]),
    [server, setServer] = useState("");
  const [id, select] = useState(""),
    [q, search] = useState(""),
    [status, filter] = useState("");
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState(""),
    [time, stamp] = useState("");
  const [monitor, setMonitor] = useState(false);
  const [menu, toggle] = useState(false),
    [modal, show] = useState<Action | "create" | null>(null);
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
      setRows([]);
      setImages([]);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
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
    if (!modal || busy) return;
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
  const active = row?.state === "running";
  const removable = ["created", "exited", "dead"].includes(row?.state || "");
  function splitter(side: boolean) {
    const move = (value: number) =>
      side
        ? adjust(Math.min(570, Math.max(325, value)))
        : resize(Math.min(window.innerHeight - 215, Math.max(225, value)));
    return (
      <div
        role="separator"
        aria-label={side ? "Inspector width" : "Inventory height"}
        aria-orientation={side ? "vertical" : "horizontal"}
        tabIndex={0}
        className={side ? "split vertical" : "split horizontal"}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            move(side ? window.innerWidth - e.clientX : e.clientY - 52);
        }}
        onKeyDown={(e) => {
          const delta = side
            ? { ArrowLeft: 16, ArrowRight: -16 }[e.key]
            : { ArrowUp: -16, ArrowDown: 16 }[e.key];
          if (delta) {
            e.preventDefault();
            move((side ? width : height) + delta);
          }
        }}
      />
    );
  }
  return (
    <>
      <header>
        <img src="/icons/mark.svg" alt="" />
        <strong>StackLab</strong>
        <span className="workspace">
          Development <img src="/icons/chevron.svg" alt="" />
        </span>
        <span title={server}>
          <img src="/icons/server.svg" alt="" />
          Local Docker <img src="/icons/chevron.svg" alt="" />
        </span>
        <span className={server ? "mint" : "danger"}>
          <img src="/icons/connected.svg" alt="" />
          {server ? "Connected" : busy ? "Connecting" : "Disconnected"}
        </span>
        <small>{demo ? "Demo" : "Live"}</small>
        <button
          className="push"
          disabled={busy}
          onClick={() => {
            tell("");
            void refresh();
          }}
        >
          <img src="/icons/refresh.svg" alt="" />
          {busy ? "Working…" : "Refresh"}
        </button>
      </header>
      <nav>
        {nav.map((n, i) => (
          <div
            key={n}
            aria-current={i === 1 ? "page" : undefined}
            title={i === 1 ? n : "Outside Containers scope"}
          >
            <img
              alt=""
              src={"/icons/" + n.split(" ")[0].toLowerCase() + ".svg"}
            />
            {n}
          </div>
        ))}
        <footer>StackLab v0.1 · dev</footer>
      </nav>
      <main style={{ gridTemplateRows: "min(" + height + "px, 62vh) 1fr" }}>
        <div
          className="upper"
          style={{
            gridTemplateColumns: "minmax(0,1fr) min(" + width + "px, 48%)",
          }}
        >
          <section className="inventory">
            <div className="bar">
              <h1>Containers</h1>
              <code>{rows.length} total</code>
              <code className="push">Snapshot　{time || "—"}</code>
            </div>
            <div className="tools">
              <input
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
                className="push"
                onClick={() => show("create")}
              >
                <img alt="" src="/icons/plus.svg" />
                Create container
              </button>
            </div>
            <div className="scroll">
              <div className="table">
                <div className="line cols">
                  {["Name", "Image", "State", "Published port", "ID"].map(
                    (s) => (
                      <b key={s}>{s}</b>
                    ),
                  )}
                </div>
                {visible.map((r) => (
                  <button
                    key={r.id}
                    className="line"
                    aria-pressed={r === row}
                    disabled={busy}
                    onClick={() => select(r.id)}
                  >
                    <span title={r.name}>
                      <img
                        alt=""
                        src={
                          r === row ? "/icons/selected.svg" : "/icons/cube.svg"
                        }
                      />
                      {r.name}
                    </span>
                    <code title={r.image}>{r.image}</code>
                    <Status state={r.state} />
                    <code>
                      {r.ports
                        .map((p) => p.host + " → " + p.target.split("/")[0])
                        .join(", ") ||
                        (demo && ["orders-db", "redis-cache"].includes(r.name)
                          ? "Internal only"
                          : "None")}
                    </code>
                    <code>{r.id.slice(0, 12)}</code>
                  </button>
                ))}
              </div>
              {!visible.length && (
                <p>
                  {busy
                    ? "Loading…"
                    : !server
                      ? "Docker unavailable. Check your local socket and refresh."
                      : rows.length
                        ? "No matches"
                        : "No containers yet."}
                </p>
              )}
            </div>
            <footer role="status">
              {error && !modal ? (
                <span className="danger">{error}</span>
              ) : row && !visible.includes(row) ? (
                "Selection hidden by filters"
              ) : (
                notice ||
                visible.length +
                  " containers · " +
                  running +
                  " running · " +
                  rows.filter((r) => r.state === "exited").length +
                  " stopped"
              )}
            </footer>
          </section>
          <aside>
            {splitter(true)}
            <div className="bar">
              <h2>Container details</h2>
              <button
                className="plain push"
                aria-pressed={monitor}
                disabled={!row}
                onClick={() => setMonitor(!monitor)}
              >
                Metrics
              </button>
              <button
                aria-label="More actions"
                className="plain"
                disabled={!row}
                onClick={() => toggle(!menu)}
              >
                <img alt="" src="/icons/more.svg" />
              </button>
            </div>
            {menu && (
              <div className="menu">
                <button
                  disabled={!removable || busy}
                  className="danger"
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
              <div className="info">
                <h1>{row.name}</h1>
                <div className="health">
                  <Status state={row.state} />
                  {row.health}
                </div>
                <dl>
                  <dt>Image</dt>
                  <dd>{row.image}</dd>
                  <dt>Container ID</dt>
                  <dd title={row.id}>
                    {row.id.slice(0, 12)}{" "}
                    <button
                      className="plain"
                      aria-label="Copy full ID"
                      onClick={() =>
                        navigator.clipboard.writeText(row.id).then(
                          () => tell("ID copied."),
                          () => fail("Clipboard unavailable."),
                        )
                      }
                    >
                      <img alt="" src="/icons/copy.svg" />
                    </button>
                  </dd>
                  <dt>Network</dt>
                  <dd>{row.networks.join(", ") || "None"}</dd>
                  <dt>Mounts</dt>
                  <dd>{row.mounts.join(", ") || "None"}</dd>
                </dl>
                Published port
                {row.ports.map((p, i) => (
                  <div key={i}>
                    <button
                      className="mapping"
                      disabled={!p.target.endsWith("/tcp")}
                      onClick={() => focus({ host: p.host, logs: false })}
                    >
                      Host <u>{p.host}</u>
                      <img alt="" src="/icons/arrow.svg" />
                      Container <code>{p.target}</code>
                      <img alt="" src="/icons/external.svg" />
                    </button>
                    <code>Bound to {p.ip || "all interfaces"}</code>
                  </div>
                ))}
                {!row.ports.length && <p>No published ports</p>}
                <div className="actions">
                  <button
                    disabled={!row.ports.some((p) => p.target.endsWith("/tcp"))}
                    onClick={() =>
                      focus({
                        host: row.ports.find((p) => p.target.endsWith("/tcp"))!
                          .host,
                        logs: false,
                      })
                    }
                  >
                    Open API
                  </button>
                  <button onClick={() => focus({ host: "", logs: true })}>
                    View logs
                  </button>
                  {active && (
                    <button disabled={busy} onClick={() => show("restart")}>
                      Restart
                    </button>
                  )}
                  <button
                    disabled={
                      busy ||
                      (!active && !["created", "exited"].includes(row.state))
                    }
                    className={active ? "danger" : ""}
                    onClick={() => show(active ? "stop" : "start")}
                  >
                    {active ? "Stop" : "Start"}
                  </button>
                </div>
              </div>
            )}
          </aside>
          {splitter(false)}
        </div>
        {monitor && row ? (
          <Monitor
            key={id + row.state}
            row={row}
            close={() => setMonitor(false)}
          />
        ) : null}
        <div className="dockmount" hidden={!!(monitor && row)}>
          <Dock key={id} row={row} open={open} visible={!monitor} />
        </div>
      </main>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
      >
        <form key={modal} onSubmit={submit}>
          <h1>{modal && label(modal)} container</h1>
          {modal === "create" ? (
            <>
              <label>
                Container name
                <input
                  required
                  name="name"
                  pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}"
                  placeholder="orders-api"
                />
              </label>
              <label>
                Local image
                <select required name="image">
                  <option value="">Select a local tag</option>
                  {images.map((i) => (
                    <option key={i}>{i}</option>
                  ))}
                </select>
              </label>
              <p>Optional TCP ports · 127.0.0.1</p>
              {["host", "target"].map((k, i) => (
                <label key={k}>
                  {i ? "Container" : "Host"} port
                  <input type="number" min="1" max="65535" name={k} />
                </label>
              ))}
              <p>Creates a stopped container without pulling an image.</p>
            </>
          ) : (
            <>
              <p>
                {row?.name} · {row?.id.slice(0, 12)}
              </p>
              <p>Local Docker · {server}</p>
              <p>
                {modal === "remove"
                  ? "The writable layer will be lost. Volumes are retained."
                  : modal === "start"
                    ? "Run the configured process."
                    : "Active connections may be interrupted."}
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button disabled={busy} className="primary">
              {busy ? "Working…" : modal && label(modal)}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
