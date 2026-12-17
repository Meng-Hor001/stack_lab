import { commandError } from "../ipc/errors";
import { WorkspacePicker } from "./WorkspacePicker";
import { useRef, useState } from "react";
import { demo, desktop, dockerDesktop, engine, engines, manageStacklab, selectEngine, type Connection, type Engine } from "../inventory";

type Props = {
  openCenter: () => void;
  connection?: Connection;
  server: string;
  busy: boolean;
  onRefresh: () => void;
};

export function Header({ server, busy, onRefresh, connection, openCenter }: Props) {
  const details = useRef<HTMLDialogElement>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function manage() {
    setWorking(true);
    setError("");
    try {
      await manageStacklab(!server);
      window.location.reload();
    } catch (e) {
      const failure = commandError(e);
      if (failure.code !== "cancelled") setError(failure.message);
      setWorking(false);
    }
  }
  return (
    <header className="col-span-full flex items-center gap-3 overflow-x-auto whitespace-nowrap border-b border-line bg-panel px-4">
      <img src="/icons/mark.svg" alt="" />
      <strong className="mr-[88px] text-lg max-[1191px]:mr-0">StackLab</strong>
      <WorkspacePicker />
      <img src="/icons/server.svg" alt="" />
      {desktop ? (
        <select aria-label="Container engine" disabled={busy || working} value={engine}
          onChange={e => selectEngine(e.target.value as Engine)}>
          {Object.entries(engines).filter(([key]) => !dockerDesktop || key === "local").map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      ) : <a className="text-mint underline" href={demo ? "?" : "?demo=1"}>
        {demo ? "Exit demo" : "Open demo"}
      </a>}
      {connection && server ? (
        <button className="plain text-mint" onClick={() => details.current?.showModal()}
          aria-label="Connected · Show engine details" title={connection.socket}>
          <img src="/icons/connected.svg" alt="" />
          {connection.socket === "/run/kiri/docker.sock" ? "Kiri" : "Connected"} · Live
          <img src="/icons/chevron.svg" alt="" />
        </button>
      ) : (
        <span className={server ? "text-mint" : "text-danger"}>
          {demo ? "Demo · Sample data" : working ? (server ? "Stopping…" : "Starting…") :
            server ? "Connected · Live" : busy ? "Connecting…" : "Disconnected"}
        </span>
      )}
      <dialog ref={details} aria-label="Engine details"
        className="m-auto w-[520px] rounded-lg border border-edge bg-raised p-6 text-ink whitespace-normal backdrop:bg-black/60">
        <h1>Engine details</h1>
        <dl className="my-5 grid grid-cols-[130px_minmax(0,1fr)] gap-y-4 wrap-anywhere [&_dt]:text-soft">
          <dt>Selection</dt><dd>{engines[engine]}</dd>
          <dt>Version</dt><dd>{connection?.version || "Unavailable"}</dd>
          <dt>Unix socket</dt><dd>{connection?.socket}</dd>
          <dt>Engine ID</dt><dd>{server}</dd>
        </dl>
        <form method="dialog"><button className="ml-auto primary">Close</button></form>
      </dialog>
      <button className="plain text-mint" disabled={working} onClick={openCenter}>Engine Center</button>
      {desktop && (engine === "stacklab" || engine === "native") && (
        <button disabled={busy || working} onClick={manage}>{server ? (engine === "native" ? "Stop API" : "Stop engine") : "Start engine"}</button>
      )}
      {error && <div role="alert" className="fixed top-14 right-4 z-10 max-w-[480px] rounded-lg border border-edge bg-raised p-4 text-danger whitespace-normal shadow-lg">
        {error}<button className="mt-3 ml-auto" onClick={() => setError("")}>Dismiss</button>
      </div>}
      <button className="ml-auto shrink-0" disabled={busy || working}
        onClick={() => { setError(""); onRefresh(); }}>
        <img src="/icons/refresh.svg" alt="" />
        {busy ? "Working…" : "Refresh"}
      </button>
    </header>
  );
}
