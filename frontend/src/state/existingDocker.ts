import { useEffect, useState } from "react";
import { desktop, dockerDesktop, inspectEngine } from "../inventory";

/** What Rust answers when neither Docker Desktop nor another Docker is on this computer. */
export const NOT_INSTALLED = "Docker is not installed on this computer.";

/** "ready" when a Docker runs here, a reason when it is installed but cannot be reached. */
export type ExistingDocker = { ready: true } | { ready: false; reason: string } | undefined;

/** Looks for Docker on Windows and macOS until it answers, so starting Docker Desktop is enough. */
export function useExistingDocker(watching: boolean): ExistingDocker {
  const [docker, find] = useState<ExistingDocker>();
  const on = desktop && dockerDesktop && watching && !docker?.ready;
  useEffect(() => {
    if (!on) return;
    let active = true, timer = 0;
    async function look() {
      const report = await inspectEngine("local").catch(() => undefined);
      if (!active) return;
      if (report?.server) { find({ ready: true }); return; }
      const reason = report?.error;
      find(reason && reason !== NOT_INSTALLED ? { ready: false, reason } : undefined);
      timer = window.setTimeout(look, 4000);
    }
    void look();
    return () => { active = false; window.clearTimeout(timer); };
  }, [on]);
  return docker;
}
