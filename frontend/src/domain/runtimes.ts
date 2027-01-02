import type { Container, Snapshot } from "./containers.ts";

export type Profile = "native" | "local" | "desktop" | "stacklab" | "rootless" | "podman" | "remote";
export type Runtime = Pick<Snapshot, "server" | "connection" | "images" | "images_unavailable" | "network_names"> & {
  engine: Profile;
  label: string;
};
export type Fleet = {
  sources: Runtime[];
  rows: Container[];
  failures: string[];
  /** Why each engine that nobody chose could not be read. */
  hidden?: { engine: Profile; reason: string }[];
};

/** Published ports, host paths and local archives only work with an engine on this computer. */
export function isRemote(runtime?: { engine: Profile }) {
  return runtime?.engine === "remote";
}

export function rowKey(row: Pick<Container, "id" | "runtime">) {
  return row.runtime ? JSON.stringify([row.runtime.engine, row.runtime.server, row.id]) : row.id;
}

/** Reads every profile. A failure of a `quiet` profile is dropped instead of reported. */
export async function collect(
  profiles: Profile[],
  labels: Record<Profile, string>,
  quiet: Profile[],
  read: (engine: Profile) => Promise<Snapshot>,
): Promise<Fleet> {
  const results = await Promise.allSettled(profiles.map(read));
  const hidden: NonNullable<Fleet["hidden"]> = [];
  const fleet: Fleet = { sources: [], rows: [], failures: [], hidden };
  const problems: string[] = [];
  const sockets = new Set<string>();
  results.forEach((result, i) => {
    const engine = profiles[i];
    if (result.status === "rejected") {
      const reason = result.reason instanceof Error ? result.reason.message : "Connection failed";
      if (quiet.includes(engine)) { hidden.push({ engine, reason }); return; }
      fleet.failures.push(labels[engine]);
      problems.push(labels[engine] + " · " + reason);
      return;
    }
    const { server, connection, images, rows } = result.value;
    const socket = connection?.socket;
    if (socket && sockets.has(socket)) return;
    if (socket) sockets.add(socket);
    const runtime = { engine, server, connection, images, network_names: result.value.network_names, images_unavailable: result.value.images_unavailable,
      label: connection?.host ? labels[engine] + " · " + connection.host : labels[engine] };
    fleet.sources.push(runtime);
    fleet.rows.push(...rows.map(row => ({ ...row, runtime })));
  });
  if (!fleet.sources.length) throw Error(problems.join("\n") || "No engine is available.");
  return fleet;
}

/** Where new containers, images and volumes go. `collect` lists StackLab Engine first and a remote host last. */
export function mainRuntime<T extends Pick<Runtime, "engine">>(sources: T[], chosen: Profile): T | undefined {
  return sources.find(source => source.engine === chosen) ?? sources[0];
}

export function runtimeKey(source: Pick<Runtime,"engine"|"server">) {
  return source.engine + "/" + source.server;
}

// Acknowledge an event only when the refreshed inventory includes its runtime.
// Undefined means the read was interrupted. Null means no read was needed.
export function acknowledgeEvents(cursors: Map<string,number>,
  changes: PromiseSettledResult<{key:string;cursor:number}>[], snapshot: Fleet | null | undefined) {
  if (snapshot === undefined) return;
  const refreshed = snapshot && new Set(snapshot.sources.map(runtimeKey));
  for (const result of changes) {
    if (result.status === "fulfilled" && (!refreshed || refreshed.has(result.value.key))) {
      cursors.set(result.value.key,result.value.cursor);
    }
  }
}
