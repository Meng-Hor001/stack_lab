import { commandError } from "../ipc/errors";
import { useEffect, useState } from "react";
import {
  demo, desktop, dockerDesktop, platform, multiRuntime, selectEngine, engine, engines, engineState, profiles, inspectEngine, installRuntime, manageStacklab,
  type Engine, type EngineReport,
} from "../inventory";
import type { Page } from "../domain/resources";
import type { EngineControl } from "../state/useEngineControl";
import { CommandLine } from "../components/CommandLine";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { RemoteDocker } from "../components/RemoteDocker";
import "./EngineCenter.css";

const descriptions: Record<Engine, string> = {
  native: platform === "windows" ? "Docker in a private WSL 2 environment" : platform === "macos" ? "Docker in a private virtual machine" : "Docker CLI, rootless Podman",
  local: dockerDesktop ? "Docker Desktop" : "System Docker",
  podman: "Existing user socket",
  rootless: "User Docker socket",
  stacklab: "Rootless Docker service",
  remote: "Another computer, over SSH",
};

export function EngineCenter({ navigate, control }: { navigate: (page: Page) => void; control?: EngineControl }) {
  const available = desktop || demo;
  const [target, choose] = useState<Engine>(engine);
  const [iteration, retry] = useState(0);
  const [report, setReport] = useState<EngineReport>();
  const [error, fail] = useState("");
  const [action, setAction] = useState("");
  const [checked, stamp] = useState("");
  const [asking, ask] = useState<"start" | "stop" | null>(null);
  const remote = target === "remote";
  const busy = !!action || !!control?.pending || (available && !remote && !report && !error);

  function refresh() {
    fail("");
    setReport(undefined);
    retry(v => v + 1);
  }

  useEffect(() => {
    if (!available || remote) return;
    let current = true;
    inspectEngine(target).then(result => {
      if (!current) return;
      setReport(result);
      stamp(new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    }, e => { if (current) fail(commandError(e).message); });
    return () => { current = false; };
  }, [target, iteration, control?.running]);

  async function perform(label: string, operation: () => Promise<void>) {
    setAction(label);
    fail("");
    try {
      await operation();
      refresh();
      void control?.check();
      return true;
    } catch (e) {
      const failure = commandError(e);
      if (failure.code !== "cancelled") fail(failure.message);
      return failure.code === "cancelled";
    } finally { setAction(""); }
  }
  const manage = (start: boolean) => ask(start ? "start" : "stop");

  return <main className="screen">
    <div className="page-head">
      <h1>Engine Center</h1><div className="spacer"/>
      {report && checked && <span className="note">Checked {checked}</span>}
      {available && !remote && <button className="btn" disabled={busy} onClick={refresh}>{busy ? action || "Checking…" : "Check again"}</button>}
    </div>
    <div className="engine-center">
      <section aria-label="Available engines">
        <h2>Engines</h2>
        {profiles.map(key =>
          <button key={key} className="engine-card" disabled={!!action || asking !== null} aria-pressed={target === key}
            onClick={() => { if (target !== key) { choose(key); refresh(); } }}>
            <span><b>{engines[key]}</b>{available && engine === key && <small>Setup default</small>}</span>
            <em>{descriptions[key]}</em>
          </button>)}
        <p>{multiRuntime ? "Containers from Docker and Podman on this computer also appear when they are running." : "Each profile is read separately."}</p>
      </section>
      {remote ? <RemoteDocker open={() => navigate("Containers")}/> : <section aria-label={engines[target]} className="engine-detail">
        <div className="engine-head">
          <Icon name="server" size={20} className="text-mint"/><h2>{engines[target]}</h2>
          {report && <span role="status" className="dot" data-tone={report.server ? "mint" : report.active === false ? "muted" : "amber"}>
            {engineState(report).status}</span>}
        </div>
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
        {!available ? <div className="engine-section">
          <h3>Open the desktop app to access local engines</h3>
          <p>This browser preview cannot check sockets or manage Linux services. Run this from your StackLab project folder.</p>
          <CommandLine command="pnpm dev"/>
        </div> : report ? <EngineDetails report={report} target={target} busy={busy} manage={manage}
          install={() => void perform("Installing…", installRuntime)} connect={() => desktop && !multiRuntime && target !== engine ? selectEngine(target) : navigate("Containers")}/> :
          !error && <p className="engine-wait" role="status">Checking the local socket and service…</p>}
      </section>}
    </div>
    <ConfirmDialog open={asking !== null} danger={asking === "stop"}
      title={(asking === "start" ? "Start " : "Stop ") + engines[target]}
      description={asking === "start" ? platform === "linux" ? "Start this engine for your Linux user? It can keep running after this window closes." : "It keeps running after this window closes. The first start can take several minutes."
        : target === "native" && platform === "linux" ? "Containers may continue running. Stop them individually first if needed."
        : "This interrupts its running containers. Stored data is retained."}
      confirm={asking === "start" ? "Start engine" : "Stop engine"} pending={action || undefined} onClose={() => ask(null)}
      onConfirm={async () => { if (asking) await perform(asking === "start" ? "Starting…" : "Stopping…", () => manageStacklab(asking === "start", target)); ask(null); }}/>
  </main>;
}

export function EngineDetails({ report, target, busy, manage, install, connect }: {
  report: EngineReport; target: Engine; busy: boolean;
  manage: (start: boolean) => void; install: () => void; connect: () => void;
}) {
  const { missing, reachable } = engineState(report);
  const managed = target === "native" || target === "stacklab";
  // Only the Linux engine is a systemd service that leaves containers running.
  const service = platform === "linux";
  const unit = target === "native" ? "stacklab-runtime.service" : "stacklab-engine.service";
  return <>
    <dl className="engine-facts">
      <div><dt>Socket</dt><dd>{report.socket}</dd></div>
      {report.resolved && report.resolved !== report.socket && <div><dt>Resolves to</dt><dd>{report.resolved}</dd></div>}
      {managed && <div><dt>{service ? "User service" : "Engine"}</dt><dd>{report.active === null ? "Unknown" : report.active ? "Active" : "Stopped"}</dd></div>}
      {report.version && <div><dt>Version</dt><dd>{report.version}</dd></div>}
    </dl>
    {report.error && <p className="engine-wait">{report.error}</p>}
    <div className="engine-actions">
      {managed && report.active !== true && !reachable &&
        <button className="btn primary" disabled={busy || missing.length > 0 || report.active === null}
          onClick={() => manage(true)}>Start engine</button>}
      {(reachable || managed) && <button className={reachable ? "btn primary" : "btn"} disabled={busy} onClick={connect}>{desktop && !multiRuntime && target !== engine ? "Switch engine and reload" : "Open all containers"}</button>}
      {managed && report.active === true && <button className="btn danger" disabled={busy} onClick={() => manage(false)}>
        {target === "native" && service ? "Stop API" : "Stop engine"}</button>}
      {!managed && <span className="note">Managed outside StackLab</span>}
    </div>
    {target === "podman" && !reachable && <div className="engine-section">
      <h3>Connect rootless Podman</h3>
      <p>Start your user socket on a systemd host, then choose Check again. This gives local clients control over your user containers.</p>
      <CommandLine command="systemctl --user start podman.socket"/>
    </div>}
    {managed && report.checks.length > 0 && <div className="engine-section checks">
      <h3>Setup checks<span>{report.checks.length - missing.length} of {report.checks.length} passed</span></h3>
      <ul>{[...missing, ...report.checks.filter(c => c.ok)].map(c => <li key={c.name}>{c.name}
        <span className="dot" data-tone={c.ok ? "mint" : "danger"}>{c.problem ?? "Ready"}</span></li>)}</ul>
      {target === "native" && report.packages?.length > 0 && <div className="banner">
        <div><strong>{service ? "Install missing tools" : "Set up StackLab Engine"}</strong>{service ?
          "Arch Linux will install " + report.packages.join(", ") + " and their dependencies system-wide. Administrator approval is required." :
          "StackLab will install " + report.packages.join(" and ") + ". You can review what it downloads first."}
          <button className="btn primary" disabled={busy} onClick={install}>{service ? "Install missing tools" : "Set up"}</button></div></div>}
      {target === "native" && !report.packages?.length && missing.some(c => ["podman","Rootless networking","Docker CLI"].includes(c.name)) &&
        <p>Use your distribution’s package manager to install the missing tools, then check again. Rootless networking requires pasta or slirp4netns.</p>}
      {missing.some(c => c.name === "User systemd") && <>
        <p>Open StackLab from your regular Linux desktop session. Check whether your user service manager is reachable there.</p>
        <CommandLine command="systemctl --user show --property=Version"/></>}
    </div>}
    {target === "native" && service && <div className="engine-section">
      <h3>Docker CLI and Compose</h3>
      <p>Select the context for your account, then run commands without sudo</p>
      <CommandLine command="docker context use stacklab"/>
      <CommandLine command="docker ps -a"/>
      <CommandLine command="docker compose up -d"/>
      <details><summary>Create the context if it is missing</summary>
        <CommandLine command={'docker context create stacklab --docker "host=unix://$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock"'}/>
        <p>Start StackLab Engine first. Podman supports a subset of the Docker API.</p></details>
    </div>}
    {managed && service && <div className="engine-section"><details><summary>Service logs and troubleshooting</summary>
      <CommandLine command={"journalctl --user -u " + unit + " -n 50 --no-pager"}/>
      {target === "native" && <p>Stopping the API can leave containers running. Stop individual containers first if needed.</p>}
    </details></div>}
  </>;
}
