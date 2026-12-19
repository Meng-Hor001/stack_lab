import { createContext, useContext } from "react";
import { showAbout, version } from "./About";
import { Icon } from "./Icon";
import { WorkspaceContext } from "../state/Workspaces";
import { demo, desktop } from "../inventory";
import { useOverview } from "../state/useOverview";
import type { Page } from "../domain/resources";

type Destination = Exclude<Page, "Overview"> | "Compose";
type Navigation = {
  counts: Partial<Record<Destination, number>>;
  compose: boolean;
  collapsed: boolean;
  toggleSidebar: () => void;
  projects: () => void;
  search: () => void;
  connected: boolean;
  running: number;
  stale: boolean;
  busy: boolean;
};
export const NavigationContext = createContext<Navigation | null>(null);
const docker: Destination[] = ["Containers", "Compose", "Images", "Volumes", "Networks"];
const tools: Destination[] = ["API client"];

const glyph = {
  Containers:"cube", Compose:"compose", Images:"stacks", Volumes:"volume", Networks:"network",
  "API client":"api", "Engine Center":"server",
} as const;

function Meter({ value, max, name }: { value: number; max: number; name: string }) {
  return <div className="host-meter" role="meter" aria-label={name} aria-valuemin={0}
    aria-valuemax={max} aria-valuenow={Math.max(0,Math.min(max,value))}>
    <div style={{width: Math.max(0,Math.min(100,100*value/max))+"%"}}/>
  </div>;
}

function RuntimeSummary({ info }: { info: Navigation }) {
  const { metrics } = useOverview();
  const ram = metrics?.memory;
  const cpu = metrics?.cpu;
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
      <dt>Running</dt><dd>{info.connected && info.counts.Containers != null ? info.running + " / " + info.counts.Containers : "—"}</dd>
      {cpu != null && <><dt>Host CPU</dt><dd>{Math.round(cpu)}%</dd>
        <dd className="host-usage"><Meter name="Host CPU usage" value={cpu} max={100}/></dd></>}
      {ram && ram[1] > 0 && <><dt>Memory</dt><dd>{gib(ram[0])} / {gib(ram[1])} GiB</dd>
        <dd className="host-usage"><Meter name="Host memory usage" value={ram[0]} max={ram[1]}/></dd></>}
    </dl>
  </div>;
}

export function Sidebar({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  const info = useContext(NavigationContext);
  const workspace = useContext(WorkspaceContext)?.current?.name ?? (demo ? "Demo" : "Local");
  const active = page === "Containers" && info?.compose ? "Compose" : page;

  function item(n: Destination) {
    const count = info?.counts[n];
    const preview = n !== "Containers" && n !== "Compose";
    return <button key={n} className="plain side-link"
      aria-label={n} aria-current={active === n ? "page" : undefined}
      onClick={() => n === "Compose" ? info?.projects() : navigate(n)}
      title={preview ? n + " · Preview" : n}>
      <Icon name={glyph[n]} size={19}/>
      <span className="side-label">{n}</span>
      {count != null ? <small className="side-count">{count}</small> :
        preview && <small className="side-preview">Preview</small>}
    </button>;
  }
  const toggle = info?.collapsed ? "Expand sidebar" : "Collapse sidebar";
  return <nav className="stack-nav" data-collapsed={!!info?.collapsed} aria-label="Main navigation">
    <div className="side-top">
      <button className="plain workspace-link" aria-label="Workspace and runtimes" title={workspace + " · Workspace and runtimes"}
        onClick={() => document.querySelector<HTMLDialogElement>("#stacklab-settings")?.showModal()}>
        <span className="workspace-mark"><Icon name="stacks" size={21}/></span>
        <span className="side-label"><small>Workspace</small><strong className="block truncate">{workspace}</strong></span>
      </button>
      {info && <button className="plain side-toggle" aria-label={toggle} title={toggle}
        aria-expanded={!info.collapsed} onClick={info.toggleSidebar}>
        <Icon name={info.collapsed ? "expandSide" : "collapseSide"} size={18}/>
      </button>}
    </div>
    {info && <button className="side-search" onClick={info.search} title="Search containers (Ctrl+K)" aria-label="Search containers">
      <Icon name="search" size={16}/><span className="side-label">Find containers</span><kbd>Ctrl K</kbd>
    </button>}
    <h2>Docker</h2>
    {docker.map(item)}
    <h2>Tools</h2>
    {tools.map(item)}
    <div className="mt-auto shrink-0 pt-5">
      {info && <RuntimeSummary info={info}/>}
      {desktop && <button className="plain side-link w-full" aria-label="Engine Center" title="Engine Center"
        aria-current={page === "Engine Center" ? "page" : undefined} onClick={() => navigate("Engine Center")}>
        <Icon name="server"/><span className="side-label">Engine Center</span>
      </button>}
      <button className="plain side-link w-full" onClick={showAbout} aria-label="About StackLab" title="About StackLab">
        <Icon name="info"/><span className="side-label">About</span><small className="side-preview">v{version}</small>
      </button>
    </div>
  </nav>;
}
