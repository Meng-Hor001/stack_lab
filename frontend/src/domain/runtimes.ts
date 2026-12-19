import type { Container, Snapshot } from "./containers.ts";

export type Profile = "native" | "local" | "stacklab" | "rootless" | "podman";
export type Runtime = Pick<Snapshot, "server" | "connection" | "images" | "images_unavailable" | "network_names"> & {
  engine: Profile;
  label: string;
};
export type Fleet = {
  sources: Runtime[];
  rows: Container[];
  failures: string[];
};

export function rowKey(row: Pick<Container, "id" | "runtime">) {
  return row.runtime ? JSON.stringify([row.runtime.engine, row.runtime.server, row.id]) : row.id;
}

export async function collect(
  profiles: Profile[],
  labels: Record<Profile, string>,
  read: (engine: Profile) => Promise<Snapshot>,
): Promise<Fleet> {
  const results = await Promise.allSettled(profiles.map(read));
  const fleet: Fleet = { sources: [], rows: [], failures: [] };
  const problems: string[] = [];
  const sockets = new Set<string>();
  results.forEach((result, i) => {
    const engine = profiles[i];
    if (result.status === "rejected") {
      fleet.failures.push(labels[engine]);
      const reason = result.reason instanceof Error ? result.reason.message : "Connection failed";
      problems.push(labels[engine] + " · " + reason);
      return;
    }
    const { server, connection, images, rows } = result.value;
    const socket = connection?.socket;
    if (socket && sockets.has(socket)) return;
    if (socket) sockets.add(socket);
    const runtime = { engine, server, connection, images, network_names: result.value.network_names, images_unavailable: result.value.images_unavailable,
      label: labels[engine] };
    fleet.sources.push(runtime);
    fleet.rows.push(...rows.map(row => ({ ...row, runtime })));
  });
  if (!fleet.sources.length) throw Error(problems.join("\n"));
  return fleet;
}
