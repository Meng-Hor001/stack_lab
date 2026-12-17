import { useRef } from "react";
import { WorkspacePicker } from "./WorkspacePicker";
import { demo, desktop, type Connection } from "../inventory";
import type { Runtime } from "../domain/runtimes";

type Props = {
  openCenter: () => void;
  connection?: Connection;
  server: string;
  busy: boolean;
  onRefresh: () => void;
  sources?: Runtime[];
  failures?: string[];
};

export function Header({ server, busy, onRefresh, openCenter, sources = [], failures = [] }: Props) {
  const details = useRef<HTMLDialogElement>(null);
  return (
    <header className="col-span-full flex items-center gap-3 overflow-x-auto whitespace-nowrap border-b border-line bg-panel px-4">
      <img src="/icons/mark.svg" alt="" />
      <strong className="mr-[88px] text-lg max-[1191px]:mr-0">StackLab</strong>
      <WorkspacePicker />
      {desktop ? <>
        <button className="plain text-mint" onClick={() => details.current?.showModal()}>
          <img src="/icons/server.svg" alt="" />
          {server ? sources.length + (sources.length === 1 ? " runtime connected" : " runtimes connected")
            : busy ? "Checking runtimes…" : "Disconnected"}
          <img src="/icons/chevron.svg" alt="" />
        </button>
        <dialog ref={details} aria-label="Local runtimes"
          className="m-auto w-[520px] rounded-lg border border-edge bg-raised p-6 text-ink whitespace-normal backdrop:bg-black/60">
          <h1>Local runtimes</h1>
          {sources.map(source => <section key={source.engine} className="my-4 break-all border-b border-edge pb-3">
            <h2>{source.label} · {source.connection?.version}</h2>
            <code>{source.connection?.socket}</code>
            <p className="mx-0">Engine ID · {source.server}</p>
          </section>)}
          {!!failures.length && <p>Unavailable · {failures.join(", ")}</p>}
          <form method="dialog"><button className="ml-auto primary">Close</button></form>
        </dialog>
      </> : <a className="text-mint underline" href={demo ? "?" : "?demo=1"}>
        {demo ? "Exit demo" : "Open demo"}
      </a>}
      <button className="plain text-mint" onClick={openCenter}>Engine Center</button>
      <button className="ml-auto shrink-0" disabled={busy} onClick={onRefresh}>
        <img src="/icons/refresh.svg" alt="" />
        {busy ? "Working…" : "Refresh"}
      </button>
    </header>
  );
}
