import type { EngineLimits, EngineReport, EngineResources } from "../domain/containers";

/** Sample engine services for the demo. Nothing here starts or stops a process. */
export function demoEngine() {
  let running = true;
  let limits: EngineLimits = { memory: 4, cpus: 2 };
  const checks = ["podman", "Rootless networking", "Docker CLI", "User systemd"]
    .map(name => ({ name, ok: true, problem: null }));
  return {
    async inspectEngine(target: string): Promise<EngineReport> {
      const report = { packages: [], resolved: null, server: null, version: null, active: null, error: null, checks: [] };
      if (target === "native") return { ...report, checks, active: running, server: running ? "Demo engine" : null,
        version: running ? "5.6.2" : null, socket: "$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock" };
      if (target === "local") return { ...report, server: "Local Docker", version: "28.5.1", socket: "unix:///var/run/docker.sock" };
      if (target === "desktop") return { ...report, error: "This sample engine is not running.", socket: "unix://$HOME/.docker/desktop/docker.sock" };
      return { ...report, active: false, error: "This sample engine is not running.",
        socket: "$XDG_RUNTIME_DIR/" + (target === "podman" ? "podman/podman.sock" : target === "rootless" ? "docker.sock" : "stacklab/docker.sock") };
    },
    async engineResources(): Promise<EngineResources | null> {
      return { memory: limits.memory * 1024, cpus: limits.cpus, host_memory: 15258, host_cpus: 8, running, shared: false };
    },
    async setEngineResources(next: EngineLimits) { limits = next; },
    async manageStacklab(start: boolean, target = "native") {
      if (target !== "native") throw Error("The demo only includes StackLab Engine.");
      running = start;
    },
  };
}
