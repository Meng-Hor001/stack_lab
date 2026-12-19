import { useWorkspaces } from "../state/Workspaces";
import { useRef } from "react";
import { WorkspacePicker } from "./WorkspacePicker";
import { switchDemo, installed, demo, desktop, type Connection } from "../inventory";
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

export function Header({ server, busy, openCenter, sources = [], failures = [] }: Props) {
  const {beforeLeave} = useWorkspaces();
  const settings = useRef<HTMLDialogElement>(null);
  const details = useRef<HTMLDialogElement>(null);
  return (
      <dialog id="stacklab-settings" ref={settings} aria-label="StackLab menu"
        className="m-auto w-[390px] rounded-2xl border border-edge bg-raised p-5 text-ink shadow-xl backdrop:bg-black/60">
        <div className="mb-4 flex items-center justify-between">
          <h2>Workspace and runtimes</h2>
          <button className="plain" aria-label="Close menu" onClick={() => settings.current?.close()}>×</button>
        </div>
        <p className="mx-0 mb-1 text-sm">Active workspace</p>
      <WorkspacePicker />
      <p className="mx-0 mb-1 border-t border-line pt-4 text-sm">Runtime</p>
      {installed && <button className="plain text-mint" onClick={async () => {
        settings.current?.close();
        if (!beforeLeave.current || await beforeLeave.current()) switchDemo(!demo);
      }}>{demo ? "Exit simulated workspace" : "Try simulated workspace"}</button>}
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
          <form method="dialog" className="flex items-center justify-between">
            <button type="button" className="plain text-mint" onClick={() => { details.current?.close(); settings.current?.close(); openCenter(); }}>Engine Center</button>
            <button className="primary">Close</button>
          </form>
        </dialog>
      </> : !installed && <a className="text-mint underline" href={demo ? "?" : "?demo=1"}>
        {demo ? "Exit demo" : "Open demo"}
      </a>}
      </dialog>
  );
}
