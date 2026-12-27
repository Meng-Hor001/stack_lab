import type { EngineReport } from "../domain/containers";

export const engines = {
  native: "StackLab Engine",
  local: "Local Docker",
  desktop: "Docker Desktop",
  podman: "Rootless Podman",
  rootless: "Rootless Docker",
  stacklab: "Private Docker",
  remote: "Remote Docker",
};
export type Engine = keyof typeof engines;
export function engineSession(win: Window, ipc: boolean) {
  const dockerDesktop = ipc && /Windows|Macintosh/.test(win.navigator?.userAgent ?? "");
  const platform: "windows" | "macos" | "linux" = !dockerDesktop ? "linux" : /Windows/.test(win.navigator?.userAgent ?? "") ? "windows" : "macos";
  // Windows OpenSSH cannot forward the Docker socket to a private local endpoint.
  // On the Linux desktop StackLab Engine is the only profile. It also reads every other
  // runtime on this computer and a configured remote host, so there is nothing to choose.
  const unified = ipc && !dockerDesktop;
  const profiles: Engine[] = unified ? ["native"] : !dockerDesktop ? Object.keys(engines) as Engine[] :
    platform === "windows" ? ["native", "local"] : ["native", "local", "remote"];
  const key = "stacklab.engine";
  const saved = win.localStorage?.getItem(key) ?? win.sessionStorage?.getItem(key);
  const simulated = ipc && win.sessionStorage?.getItem("stacklab.simulated") === "yes";
  // A profile saved before unification still means setup is done.
  const known = !!saved && Object.hasOwn(engines, saved) && (unified || profiles.includes(saved as Engine));
  const firstLaunch = ipc && !simulated && !known;
  const engine: Engine = unified ? "native" : known
    ? saved as Engine
    : dockerDesktop ? "local" : "native";
  const desktop = ipc && !simulated;
  const demo = simulated || !ipc && new URLSearchParams(win.location?.search).get("demo") === "1";
  const engineLabel = demo ? "Local Docker" : engines[engine];

  function selectEngine(next: Engine, setup = false) {
    if (setup && next === "native") win.sessionStorage?.setItem("stacklab.setup", "native");
    (win.localStorage ?? win.sessionStorage).setItem(key, next);
    // Discard all selections, drafts, log polling and samples from the old engine.
    win.location.reload();
  }

  function disconnect() {
    win.localStorage?.removeItem(key);
    win.sessionStorage?.removeItem(key);
    win.location.reload();
  }

  return { engine, firstLaunch, desktop, dockerDesktop, platform, profiles, demo, engineLabel, unified, selectEngine, disconnect };
}

export function engineState(report: EngineReport) {
  const missing = report.checks.filter(check => !check.ok);
  const reachable = Boolean(report.server && !report.error);
  const status = reachable ? "Connected" : report.active ? "API unavailable" :
    missing.length ? "Setup required" : report.active === false ? "Stopped" : "Unavailable";
  return { missing, reachable, status };
}

