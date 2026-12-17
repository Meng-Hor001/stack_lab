import { commandError } from "../ipc/errors";
import { WorkspacePicker } from "../components/WorkspacePicker";
import { useEffect, useState } from "react";
import {
  desktop, dockerDesktop, engine, engines, engineState, inspectEngine, installRuntime, manageStacklab,
  type Engine, type EngineReport,
} from "../inventory";
import type { Page } from "../domain/resources";
import { Sidebar } from "../components/Sidebar";

const descriptions: Record<Engine, string> = {
  native: "Docker CLI · Rootless Podman",
  local: dockerDesktop ? "Docker Desktop" : "System Docker",
  rootless: "User Docker socket",
  stacklab: "Rootless Docker service",
};

function CommandLine({ command }: { command: string }) {
  const [label, setLabel] = useState("Copy");
  return <div className="my-3 flex items-center gap-3 rounded-md border border-edge bg-field p-3">
    <code className="flex-1 wrap-anywhere text-ink">{command}</code>
    <button className="shrink-0" onClick={async () => {
      try {
        await navigator.clipboard.writeText(command);
        setLabel("Copied");
      } catch { setLabel("Select text to copy"); }
      setTimeout(() => setLabel("Copy"), 1800);
    }}>{label}</button>
  </div>;
}

export function EngineCenter({ navigate }: { navigate: (page: Page) => void }) {
  const [target, choose] = useState<Engine>(dockerDesktop ? "local" : "native");
  const [iteration, retry] = useState(0);
  const [report, setReport] = useState<EngineReport>();
  const [error, fail] = useState("");
  const [action, setAction] = useState("");
  const [checked, stamp] = useState("");
  const busy = Boolean(action) || (desktop && !report && !error);

  function refresh() {
    fail("");
    setReport(undefined);
    retry(v => v + 1);
  }

  useEffect(() => {
    if (!desktop) return;
    let current = true;
    inspectEngine(target).then(result => {
      if (!current) return;
      setReport(result);
      stamp(new Date().toLocaleTimeString());
    }, e => { if (current) fail(commandError(e).message); });
    return () => { current = false; };
  }, [target, iteration]);

  async function perform(label: string, operation: () => Promise<void>) {
    setAction(label);
    fail("");
    try {
      await operation();
      refresh();
    } catch (e) {
      const failure = commandError(e);
      if (failure.code !== "cancelled") fail(failure.message);
    } finally { setAction(""); }
  }

  const install = () => perform("Installing…", installRuntime);
  const manage = (start: boolean) =>
    perform(start ? "Starting…" : "Stopping…", () => manageStacklab(start, target));

  return <>
    <header className="col-span-full flex items-center gap-3 border-b border-line bg-panel px-4">
      <img src="/icons/mark.svg" alt="" />
      <strong className="text-lg">StackLab</strong>
      <WorkspacePicker />
      <span className="ml-auto text-soft">{desktop ? "Desktop session" : "Browser preview"}</span>
      <button onClick={() => navigate("Containers")} disabled={!!action}>Back to containers</button>
    </header>
    <Sidebar page="Engine Center" navigate={navigate} />
    <main className="min-h-0 min-w-0 overflow-auto">
      <div className="flex items-center gap-3 border-b border-line px-6 py-5">
        <h1>Engine Center</h1>
        {report && <span className="ml-auto text-soft">Checked {checked}</span>}
        {desktop && <button className={report ? "" : "ml-auto"} disabled={busy} onClick={refresh}>
          <img src="/icons/refresh.svg" alt="" />{busy ? action || "Checking…" : "Check again"}
        </button>}
      </div>
      <div className="mx-auto grid max-w-[1220px] grid-cols-[260px_minmax(0,1fr)] gap-6 p-6 max-[960px]:grid-cols-1">
        <section aria-label="Available engines" className="min-w-0">
          <h2 className="mb-3 text-soft">Local engines</h2>
          <div className="flex flex-col gap-2 max-[960px]:flex-row max-[960px]:overflow-auto">
            {(Object.keys(engines) as Engine[]).filter(key => !dockerDesktop || key === "local").map(key =>
              <button key={key} disabled={!!action} aria-pressed={target === key}
                className="h-auto shrink-0 flex-col items-start gap-1 border-line bg-panel p-3 aria-pressed:border-mint aria-pressed:bg-[#183b3c]"
                onClick={() => { if (target !== key) { choose(key); refresh(); } }}>
                <span className="w-full flex-wrap font-semibold">{engines[key]}
                  {desktop && engine === key && <span className="ml-auto text-mint">Setup default</span>}
                </span>
                <span className="text-soft">{descriptions[key]}</span>
              </button>)}
          </div>
          <p className="mx-0 leading-6">Check each runtime here. Containers combines all reachable runtimes and lists shared sockets only once.</p>
        </section>
        <section aria-label={engines[target]} className="min-w-0">
          <div className="rounded-lg border border-edge bg-panel">
            <div className="flex flex-wrap items-center gap-3 p-5">
              <img src="/icons/server.svg" width="22" alt="" />
              <h2 className="text-lg">{engines[target]}</h2>
              {report && <span role="status" className={report.server ? "ml-auto text-mint" : "ml-auto text-danger"}>
                {engineState(report).status}
              </span>}
            </div>
            {error && <p role="alert" className="wrap-anywhere text-danger">{error}</p>}
            {!desktop ? <div className="border-t border-line px-5 py-4">
              <h2>Open the desktop app to access local engines</h2>
              <p className="mx-0">This browser preview cannot check sockets or manage Linux services. Run this from your StackLab project folder.</p>
              <CommandLine command="pnpm dev" />
            </div> : report ?
              <EngineDetails report={report} target={target} busy={busy} manage={manage} install={install}
                connect={() => navigate("Containers")} />
              : !error && <p role="status">Checking the local socket and service…</p>}
          </div>
        </section>
      </div>
    </main>
  </>;
}

export function EngineDetails({ report, target, busy, manage, install, connect }: {
  report: EngineReport; target: Engine; busy: boolean;
  manage: (start: boolean) => void; install: () => void; connect: () => void;
}) {
  const { missing, reachable } = engineState(report);
  const managed = target === "native" || target === "stacklab";
  const unit = target === "native" ? "stacklab-runtime.service" : "stacklab-engine.service";
  return <>
    <dl className="grid grid-cols-[145px_minmax(0,1fr)] gap-y-3 border-y border-line bg-field p-5 wrap-anywhere [&_dt]:text-soft">
      <dt>Socket</dt><dd>{report.socket}</dd>
      {report.resolved && report.resolved !== report.socket &&
        <><dt>Resolves to</dt><dd>{report.resolved}</dd></>}
      {managed && <><dt>User service</dt><dd>{report.active === null ? "Unknown" : report.active ? "Active" : "Inactive"}</dd></>}
      {report.version && <><dt>Version</dt><dd>{report.version}</dd></>}
      {report.server && <><dt>Engine ID</dt><dd>{report.server}</dd></>}
    </dl>
    {report.error && <p className="wrap-anywhere leading-6">{report.error}</p>}
    <div className="flex flex-wrap items-center gap-3 px-5 py-4">
      {managed && report.active === true &&
        <button className="text-danger" disabled={busy} onClick={() => manage(false)}>
          {target === "native" ? "Stop API" : "Stop engine"}
        </button>}
      {managed && report.active !== true && !reachable &&
        <button className="primary" disabled={busy || missing.length > 0 || report.active === null}
          onClick={() => manage(true)}>Start engine</button>}
      {reachable && <button className="primary" disabled={busy} onClick={connect}>
        Open all containers
      </button>}
      {!managed && <span className="text-soft">Managed outside StackLab</span>}
    </div>
    {target === "native" && <section className="border-t border-line p-5">
      <h2>Docker CLI and Compose</h2>
      <p className="mx-0">Start StackLab Engine first. Create the context once if it is missing.</p>
      <CommandLine command='docker context create stacklab --docker "host=unix://$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock"' />
      <p className="mx-0">Select it for your account, then run commands without sudo. Podman supports a subset of the Docker API.</p>
      <CommandLine command="docker context use stacklab" />
      <CommandLine command="docker ps -a" />
      <p className="mx-0">From a project with a Compose file, run</p>
      <CommandLine command="docker compose up -d" />
    </section>}
    {managed && <section className="border-t border-line p-5">
      <h2 className="flex justify-between">Setup checks
        <span className="font-normal text-soft">{report.checks.length - missing.length} of {report.checks.length} passed</span>
      </h2>
      <ul className="mt-3 divide-y divide-line">
        {[...missing, ...report.checks.filter(c => c.ok)].map(c =>
          <li key={c.name} className="flex items-center justify-between gap-5 py-2">
            <span>{c.name}</span><span className={c.ok ? "text-mint" : "text-right text-danger"}>{c.problem ?? "Ready"}</span>
          </li>)}
      </ul>
      {target === "native" && report.packages?.length > 0 &&
        <div className="my-4 rounded-lg border border-edge bg-raised p-4">
          <h2>Install missing tools</h2>
          <p className="mx-0">Arch Linux will install {report.packages.join(", ")} and their dependencies system-wide. Administrator approval is required.</p>
          <button className="primary" disabled={busy} onClick={install}>Install missing tools</button>
        </div>}
      {target === "native" && !report.packages?.length && missing.some(c => ["podman","Rootless networking","Docker CLI"].includes(c.name)) &&
        <p className="mx-0">Use your distribution’s package manager to install the missing tools, then check again. Rootless networking requires pasta or slirp4netns.</p>}
      {missing.some(c => c.name === "User systemd") &&
        <><p className="mx-0">Open StackLab from your regular Linux desktop session. Check whether your user service manager is reachable there.</p>
          <CommandLine command="systemctl --user show --property=Version" /></>}
      <details className="mt-3">
        <summary className="cursor-pointer text-soft">Service logs and troubleshooting</summary>
        <CommandLine command={"journalctl --user -u " + unit + " -n 50 --no-pager"} />
        {target === "native" && <p className="mx-0">Stopping the API can leave containers running. Stop individual containers first if needed.</p>}
      </details>
    </section>}
  </>;
}
