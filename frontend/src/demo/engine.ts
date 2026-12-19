import type { EngineReport } from "../domain/containers";

/** Sample engine services for the demo. Nothing here starts or stops a process. */
export function demoEngine() {
  let running = true;
  const checks = ["podman", "Rootless networking", "Docker CLI", "User systemd"]
    .map(name => ({ name, ok: true, problem: null }));
  return {
    async inspectEngine(target: string): Promise<EngineReport> {
      const report = { packages: [], resolved: null, server: null, version: null, active: null, error: null, checks: [] };
      if (target === "native") return { ...report, checks, active: running, server: running ? "Demo engine" : null,
        version: running ? "5.6.2" : null, socket: "$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock" };
      if (target === "local") return { ...report, server: "Local Docker", version: "28.5.1", socket: "unix:///var/run/docker.sock" };
      return { ...report, active: false, error: "This sample engine is not running.",
        socket: "$XDG_RUNTIME_DIR/" + (target === "podman" ? "podman/podman.sock" : target === "rootless" ? "docker.sock" : "stacklab/docker.sock") };
    },
    async manageStacklab(start: boolean, target = "native") {
      if (target !== "native") throw Error("The demo only includes StackLab Engine.");
      running = start;
    },
  };
}
