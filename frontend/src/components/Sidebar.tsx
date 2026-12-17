import { createContext, useContext } from "react";
import { showAbout, version } from "./About";
import { demo } from "../inventory";
import { useOverview } from "../state/useOverview";
import type { Page } from "../domain/resources";

type Destination = Page | "Compose";
type Navigation = {
  counts: Partial<Record<Destination, number>>;
  compose: boolean;
  projects: () => void;
  search: () => void;
  connected: boolean;
  running: number;
  stale: boolean;
  busy: boolean;
};
export const NavigationContext = createContext<Navigation | null>(null);
const docker: Destination[] = ["Containers", "Compose", "Images", "Volumes", "Networks"];
const tools: Destination[] = ["API client", "SSH"];

function RuntimeSummary({ info }: { info: Navigation }) {
  const { metrics } = useOverview();
  const ram = metrics?.memory;
  const gib = (bytes: number) => (bytes / 2 ** 30).toFixed(1);
  return <div className="runtime-summary">
    <div className="flex items-center justify-between">
      <strong>{demo ? "Demo" : "Local runtimes"}</strong>
      <span className={info.connected ? "text-mint" : "text-soft"}>
        <i className="size-2 rounded-full bg-current"/>
        {info.connected ? "Online" : info.stale ? "Stale" : info.busy ? "Checking" : "Offline"}
      </span>
    </div>
    <dl>
      <dt>Running</dt><dd>{info.connected ? info.running + " / " + info.counts.Containers : "—"}</dd>
      {metrics?.cpu != null && <><dt>Host CPU</dt><dd>{Math.round(metrics.cpu)}%</dd></>}
      {ram && <><dt>Memory</dt><dd>{gib(ram[0])} / {gib(ram[1])} GiB</dd></>}
    </dl>
    {ram && ram[1] > 0 && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-edge">
      <div className="h-full rounded-full bg-mint" style={{width: Math.min(100,100*ram[0]/ram[1])+"%"}}/>
    </div>}
  </div>;
}

export function Sidebar({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  const info = useContext(NavigationContext);
  const active = page === "Containers" && info?.compose ? "Compose" : page;

  function item(n: Destination) {
    const count = info?.counts[n];
    const preview = n !== "Containers" && n !== "Compose";
    return <button key={n} className="plain side-link"
      aria-current={active === n ? "page" : undefined}
      onClick={() => n === "Compose" ? info?.projects() : navigate(n)}
      title={preview ? n + " · Preview" : n}>
      <img alt="" src={"/icons/" + n.split(" ")[0].toLowerCase() + ".svg"}/>
      <span className="side-label">{n}</span>
      {count != null ? <small className="side-count">{count}</small> :
        preview && <small className="side-preview">Preview</small>}
    </button>;
  }
  return <nav className="stack-nav" aria-label="Main navigation">
    {info && <button className="side-search" onClick={info.search} title="Search containers (Ctrl+K)" aria-label="Search containers">
      <img src="/icons/search.svg" alt=""/><span className="side-label">Find containers</span><kbd>Ctrl K</kbd>
    </button>}
    <h2>Docker</h2>
    {docker.map(item)}
    <h2>Tools</h2>
    {tools.map(item)}
    <div className="mt-auto shrink-0 pt-5">
      {info && <RuntimeSummary info={info}/>}
      <button className="plain side-link w-full" onClick={showAbout} aria-label="About StackLab" title="About StackLab">
        <span aria-hidden="true">ⓘ</span><span className="side-label">About</span><small className="side-preview">v{version}</small>
      </button>
    </div>
  </nav>;
}
