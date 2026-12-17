export interface Port {
  host: string;
  target: string;
  ip: string;
}
export interface Container {
  id: string;
  name: string;
  image: string;
  state: string;
  created: string;
  health: string;
  networks: string[];
  mounts: string[];
  ports: Port[];
}
export type Draft = {
  name: string;
  image: string;
  host: number | null;
  target: number | null;
};
export type Action = "start" | "stop" | "restart" | "remove";
export type Connection = { version: string; socket: string };
export type Snapshot = { rows: Container[]; images: string[]; server: string; connection?: Connection };
export type EngineReport = {
  packages: string[];
  socket: string;
  resolved: string | null;
  server: string | null;
  version: string | null;
  active: boolean | null;
  error: string | null;
  checks: { name: string; ok: boolean; problem: string | null }[];
};

export type HealthResponse = { status: string; ms: number; bytes: number; body: string };
export const label = (s: string) =>
  s === "exited" ? "Stopped" : s[0]?.toUpperCase() + s.slice(1);
export function matches(
  row: Container,
  q: string,
  status: string,
  engine: string,
  engineLabel: string,
) {
  return (
    (!status || status === row.state) &&
    [
      row.id,
      row.name,
      row.image,
      ...row.networks,
      ...row.ports.flatMap((p) => [p.host, p.target, p.ip]),
      engine,
      engineLabel,
    ].some((v) => v.toLowerCase().includes(q.trim().toLowerCase()))
  );
}

export function confirmed(
  rows: Container[],
  id: string,
  action: Action | "create",
) {
  const found = rows.find((r) => r.id === id);
  if (action === "remove") return !found;
  if (!found) return false;
  if (action === "create") return found.state === "created";
  if (action === "stop") return found.state === "exited";
  return found.state === "running";
}

export function checkConflicts(snapshot: Container[], name: string, port: string) {
  if (snapshot.some(r => r.name === name.trim())) return "That name is already in use.";
  if (port && snapshot.some(r => r.ports.some(p =>
    p.target.endsWith("/tcp") && Number(p.host) === Number(port)
  ))) return "Port " + port + " is already in use.";
  return "";
}
