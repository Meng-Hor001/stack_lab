import type { Container, Snapshot } from "./containers.ts";

export type Profile = "native" | "kiri" | "local" | "stacklab" | "rootless";
export type Runtime = Pick<Snapshot, "server" | "connection" | "images"> & {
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

// Prefer Kiri's own profile when the system socket points at Kiri.
export async function collect(
  profiles: Profile[],
  labels: Record<Profile, string>,
  read: (engine: Profile) => Promise<Snapshot>,
): Promise<Fleet> {
  const results = await Promise.allSettled(profiles.map(read));
  const fleet: Fleet = { sources: [], rows: [], failures: [] };
  const sockets = new Set<string>();
  results.forEach((result, i) => {
    const engine = profiles[i];
    if (result.status === "rejected") {
      fleet.failures.push(labels[engine]);
      return;
    }
    const { server, connection, images, rows } = result.value;
    const socket = connection?.socket;
    if (socket && sockets.has(socket)) return;
    if (socket) sockets.add(socket);
    const runtime = { engine, server, connection, images,
      label: socket === "/run/kiri/docker.sock" ? "Kiri" : labels[engine] };
    fleet.sources.push(runtime);
    fleet.rows.push(...rows.map(row => ({ ...row, runtime })));
  });
  if (!fleet.sources.length) throw Error("No local runtime responded. Open Engine Center to check connections.");
  return fleet;
}
