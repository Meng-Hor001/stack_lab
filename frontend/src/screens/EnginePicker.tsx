import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { demo, installed, switchDemo, dockerDesktop, engine, engines, engineState, inspectEngine, installRuntime, manageStacklab, selectEngine, type EngineReport } from "../inventory";
import { commandError } from "../ipc/errors";
import "./EngineCenter.css";

const profiles = [
  ["native", "Managed rootless engine"],
  ["podman", "Existing user socket"],
  ["rootless", "User Docker socket"],
  ["stacklab", "Private Docker service"],
  ["local", dockerDesktop ? "Docker Desktop" : "Local Unix socket"],
] as const;
const options = dockerDesktop ? profiles.filter(([key]) => key === "local") :
  profiles;
type Choice = typeof profiles[number][0];

/** First launch, or a lost connection when `lost` holds the time of the last good snapshot. */
export function EnginePicker({ lost, reconnect, dismiss }: { lost?: string; reconnect?: () => void; dismiss?: () => void }) {
  const [selected, choose] = useState<Choice>(engine);
  const [reports, update] = useState<Partial<Record<Choice, EngineReport | null>>>({});
  const [canceled, cancel] = useState(false);
  const [setupProgress, setSetupProgress] = useState("");
  const [setupError, setSetupError] = useState("");
  const [attempt, retry] = useState(0);
  const revision = useRef(0);
  useEffect(() => {
    const request = ++revision.current;
    update({});
    cancel(false);
    for (const [key] of options) {
      inspectEngine(key).catch(() => null).then(report => {
        if (request === revision.current) update(previous => ({ ...previous, [key]: report }));
      });
    }
    return () => { revision.current++; };
  }, [attempt]);
  const report = reports[selected];
  const state = report && engineState(report);
  const checking = report === undefined && !canceled;
  const setup = selected === "native" && !state?.reachable;
  const title = lost ? "Reconnect to " + engines[selected] : "Connect an engine";
  async function continueWithEngine() {
    if (lost && selected === engine && reconnect) { reconnect(); return; }
    if (selected !== "native" || !setup) { selectEngine(selected); return; }
    setSetupError("");
    setSetupProgress("Preparing StackLab Engine…");
    try {
      let current = await inspectEngine("native");
      if (current.packages.length) {
        setSetupProgress("Installing required components…");
        await installRuntime();
        current = await inspectEngine("native");
      }
      if (current.checks.some(check => !check.ok)) {
        selectEngine("native", true);
        return;
      }
      if (!current.active || !current.server || current.error) {
        setSetupProgress("Starting StackLab Engine…");
        await manageStacklab(true, "native");
      }
      selectEngine("native");
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") setSetupError(failure.message);
    } finally {
      setSetupProgress("");
    }
  }
  return <main className={lost ? "connect" : "connect alone"}>
    <div className="page-head"><h1>{title}</h1>
      <span className="subtitle">{lost ? "Connection lost" : "Choose a profile to inspect containers and test their APIs"}</span></div>
    <section className="connect-profiles" aria-label="Engine profiles">
      <h2>Profiles</h2>
      {options.map(([key, description]) => <button key={key} className="connect-profile" aria-pressed={selected === key} disabled={!!setupProgress} onClick={() => { setSetupError(""); choose(key); }}>
        <Icon name="server" size={20}/><span><b>{engines[key]}</b><small>{description}</small></span></button>)}
      {!demo && <><h3>No engine running?</h3>
        <p>The demo uses sample containers, isolated from your engines.</p>
        {installed ? <button className="btn" onClick={() => switchDemo(true)}>Explore demo</button> : <a className="btn" href="?demo=1">Explore demo</a>}</>}
      <footer>Saved work stays readable offline</footer>
    </section>
    <div className="connect-body">
      {canceled ? <div className="banner banner-amber" role="status"><Icon name="info" size={18}/>
        <div><strong>Connection canceled</strong>Saved templates and sanitized history remain readable offline</div></div> :
        lost && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/>
          <div><strong>Connection lost</strong>The last snapshot is kept. Reconnect to refresh and use container actions</div></div>}
      <section className="connect-card" aria-label={engines[selected]}>
        <div>
          <span className="connect-title"><span className="state-tile"><img src="/icons/mark.svg" width="32" alt="StackLab"/></span>
            <span className="block!"><h2>{engines[selected]}</h2>
              <small className="detected" role="status" data-tone={lost ? "amber" : state?.reachable ? "mint" : "muted"}>
                {lost ? "Last connected " + lost : canceled ? "Check canceled" : checking ? "Checking…" : state?.reachable ? "Detected profile" : state?.status ?? "Unavailable"}</small></span></span>
          <label>Docker socket<input readOnly value={report?.socket ?? (selected === "local" ? "unix:///var/run/docker.sock" : "")} placeholder="Waiting for the socket check"/></label>
          {setupError ? <p className="banner banner-danger" role="alert">{setupError}</p> :
            <p role={setupProgress ? "status" : undefined}>{setupProgress || report?.error || (dockerDesktop ? "Start Docker Desktop with Linux containers, then check again." : setup && report !== undefined ?
              "Continue to install any supported requirements and start StackLab Engine." : "Your Linux user needs permission to access this socket. Check the profile and try again.")}</p>}
        </div>
        <div>
          <button className="btn primary" disabled={checking || !!setupProgress} onClick={() => void continueWithEngine()}>
            {lost && selected === engine ? "Reconnect" : setup && report !== undefined ? "Set up StackLab Engine" : "Connect"}</button>
          <button className="btn" disabled={!!setupProgress} onClick={() => retry(n => n + 1)}>Retry</button>
          <button className="btn ghost" disabled={!!setupProgress || (!checking && !dismiss)} onClick={() => { revision.current++; if (dismiss) dismiss(); else cancel(true); }}>Cancel</button>
        </div>
      </section>
    </div>
  </main>;
}
