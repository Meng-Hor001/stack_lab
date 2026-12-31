import { createContext, useContext, useState } from "react";
import { showAbout, version } from "./About";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { showWhatsNew } from "./WhatsNew";
import type { HostMetrics } from "../domain/overview";
import { inSettings, type Page } from "../domain/resources";
import type { EngineControl } from "../state/useEngineControl";
import type { Updates } from "../state/useUpdates";
import { demo, engine as profile, multiRuntime } from "../inventory";

// Host metrics always describe this computer, never the remote Docker host.
const remote = !demo && profile === "remote";

type Navigation = {
  counts: Partial<Record<Page, number>>;
  collapsed: boolean;
  toggleSidebar: () => void;
  connected: boolean;
  running: number;
  stale: boolean;
  busy: boolean;
  metrics?: HostMetrics;
  engine?: EngineControl;
  updates?: Updates;
};
export const NavigationContext = createContext<Navigation | null>(null);

const glyph = {
  Containers:"cube", Images:"stacks", Volumes:"volume", Networks:"network",
  TestLab:"api", Settings:"settings",
} as const;


function Meter({ value, max, name }: { value: number; max: number; name: string }) {
  return <div className="host-meter" role="meter" aria-label={name} aria-valuemin={0}
    aria-valuemax={max} aria-valuenow={Math.max(0,Math.min(max,value))}>
    <div style={{width: Math.max(0,Math.min(100,100*value/max))+"%"}}/>
  </div>;
}

export function EngineActionDialog({ open, start, engine, close }: { open: boolean; start: boolean; engine: EngineControl; close: () => void }) {
  return <ConfirmDialog open={open} danger={!start} title={start ? "Start StackLab Engine" : "Stop StackLab Engine"}
    description={start ? "Start the StackLab API service for your Linux user? It can keep running after this window closes."
      : "Containers may continue running. Stop them individually first if needed."}
    confirm={start ? "Start engine" : "Stop engine"} pending={engine.pending ? (start ? "Starting…" : "Stopping…") : undefined} error={engine.error}
    onClose={close} onConfirm={async () => { if (await engine.manage(start)) close(); }}/>;
}

function EngineSwitch({ engine }: { engine: EngineControl }) {
  const [asking, ask] = useState<"start" | "stop" | null>(null);
  const { status, running, pending } = engine;
  return <div className="engine-switch">
    <div>
      <strong>StackLab Engine</strong>
      <span className="dot" data-tone={running ? "mint" : pending ? "amber" : "muted"} role="status">{status}{pending && "…"}</span>
    </div>
    {running ? <button disabled={!!pending} onClick={() => ask("stop")}><Icon name="stop" size={12}/>Stop</button> :
      <button className="start" disabled={!!pending || status !== "Stopped"} onClick={() => ask("start")}>
        <Icon name="start" size={12}/>Start</button>}
    <EngineActionDialog open={asking !== null} start={asking === "start"} engine={engine} close={() => ask(null)}/>
  </div>;
}

/** One block for each container. Running ones are lit. Many containers share one bar. */
export function ContainerBlocks({ running, total }: { running: number; total: number }) {
  if (total > 24) return <Meter name="Running containers" value={running} max={total}/>;
  return <div className="container-blocks" aria-hidden="true">
    {Array.from({ length: total }, (_, n) => <i key={n} data-on={n < running}/>)}</div>;
}

function RuntimeSummary({ info }: { info: Navigation }) {
  const { metrics } = info;
  const ram = metrics?.memory;
  const cpu = metrics?.cpu;
  const gib = (bytes: number) => (bytes / 2 ** 30).toFixed(1);
  const total = info.connected || info.stale ? info.counts.Containers : undefined;
  const state = info.connected ? "Online" : info.stale ? "Stale" : info.busy ? "Checking" : "Offline";
  return <div className="runtime-summary">
    <div className="runtime-head">
      <strong>{multiRuntime ? "Engines" : remote ? "Remote engine" : "Local engines"}</strong>
      <span className="dot" data-tone={info.connected ? "mint" : "amber"}>{state}</span>
    </div>
    <div className="runtime-stat"><span>Running</span><b>{total != null ? info.running + " / " + total : "—"}</b></div>
    {!!total && <ContainerBlocks running={info.running} total={total}/>}
    {cpu != null && <div className="runtime-stat host-stat" title="CPU used on this computer"><span>{remote ? "Local CPU" : "CPU"}</span>
      <Meter name="Host CPU usage" value={cpu} max={100}/><b>{Math.round(cpu)}%</b></div>}
    {ram && ram[1] > 0 && <div className="runtime-stat host-stat" title={gib(ram[0]) + " of " + gib(ram[1]) + " GiB used on this computer"}><span>{remote ? "Local memory" : "Memory"}</span>
      <Meter name="Host memory usage" value={ram[0]} max={ram[1]}/><b>{gib(ram[0])} GiB</b></div>}
    {info.engine?.supported && <EngineSwitch engine={info.engine}/>}
  </div>;
}

/** Stays visible until the update is installed or put off for this session. */
export function UpdateCard({ updates }: { updates: Updates }) {
  const { latest, progress, postponed, busy } = updates;
  if (!latest || (postponed && !progress)) return null;
  const total = progress?.[1];
  const name = "StackLab v" + latest.version;
  return <>
    <button className="side-link update-icon" onClick={() => showAbout()} aria-label={name + " is available"} title={name + " is available"}><i className="side-tile"><Icon name="download" size={16}/></i></button>
    <section className="update-card" aria-label="StackLab update">
      <strong role="status">{progress ? "Updating to v" + latest.version : "New version available"}</strong>
      <span>{!progress ? "v" + version + " → v" + latest.version : total === 0 ? "Ready to install" : total ? Math.round(100 * progress[0] / total) + "% downloaded" : "Downloading…"}</span>
      {!progress && <button className="link" onClick={() => showWhatsNew()}>See what’s new</button>}
      {progress ? total !== 0 && <progress aria-label="Update download" max={total ?? 1} value={total ? progress[0] : undefined}/> :
        <div><button className="btn small primary" disabled={busy} onClick={() => showAbout(true)}>{latest.installable ? "Update now" : "View update"}</button>
          <button className="btn small" onClick={updates.postpone}>Later</button></div>}
    </section>
  </>;
}

export function Sidebar({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  const info = useContext(NavigationContext);
  function item(n: keyof typeof glyph) {
    const open = page === n || n === "Settings" && inSettings(page);
    const count = info?.counts[n];
    return <button key={n} className="side-link"
      aria-label={n} title={n}
      aria-current={open ? "page" : undefined} onClick={() => navigate(n)}>
      <i className="side-tile" data-glyph={glyph[n]}><Icon name={glyph[n]} size={16}/></i>
      <span className="side-label">{n}</span>
      {count != null && <small>{count}</small>}
    </button>;
  }
  const toggle = info?.collapsed ? "Expand sidebar" : "Collapse sidebar";
  return <div className="nav-frame">
    <nav className="stack-nav" data-collapsed={!!info?.collapsed} aria-label="Main navigation">
      <div className="side-group"><h2>Docker</h2>
        {(["Containers","Images","Volumes","Networks"] as const).map(item)}
      </div>
      <div className="side-group"><h2>Tools</h2>{item("TestLab")}</div>
      <div className="side-spacer"/>
      {info?.updates && <UpdateCard updates={info.updates}/>}
      {info && <RuntimeSummary info={info}/>}
      <div className="side-foot">
        {item("Settings")}
      </div>
    </nav>
    {info && <button className="side-toggle" aria-label={toggle} title={toggle}
      aria-expanded={!info.collapsed} onClick={info.toggleSidebar}>
      <Icon name={info.collapsed ? "chevron" : "chevronLeft"} size={14}/>
    </button>}
  </div>;
}
