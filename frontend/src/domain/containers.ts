import type { Runtime } from "./runtimes";
export interface Port {
  host: string;
  target: string;
  ip: string;
}
export interface Container {
  runtime?: Runtime;
  id: string;
  name: string;
  image: string;
  state: string;
  created: string;
  compose_project?: string | null;
  compose_service?: string | null;
  started?: string;
  restarts?: number;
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
export type Snapshot = { images_unavailable?: boolean; rows: Container[]; images: string[]; server: string; connection?: Connection };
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
    (!status || (status === "unhealthy" ? row.health === status : status === row.state)) &&
    [
      row.id,
      row.name,
      row.compose_project ?? "",
      row.compose_service ?? "",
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
  previousStart?: string,
) {
  const found = rows.find((r) => r.id === id);
  if (action === "remove") return !found;
  if (!found) return false;
  if (action === "create") return found.state === "created";
  if (action === "stop") return found.state === "exited";
  if (action === "restart") {
    return found.state === "running" && !!previousStart && !!found.started && found.started !== previousStart;
  }
  return found.state === "running";
}

export function checkConflicts(snapshot: Container[], name: string, port: string) {
  if (snapshot.some(r => r.name === name.trim())) return "That name is already in use.";
  if (port && snapshot.some(r => r.ports.some(p =>
    p.target.endsWith("/tcp") && Number(p.host) === Number(port)
  ))) return "Port " + port + " is already in use.";
  return "";
}

function validPort(value: string) {
  return /^[1-9][0-9]{0,4}$/.test(value) && Number(value) <= 65535;
}

export function healthPort(port: Port) {
  return (port.ip === "127.0.0.1" || port.ip === "0.0.0.0")
    && validPort(port.host) && port.target.endsWith("/tcp")
    && validPort(port.target.slice(0, -4));
}

export function healthUrl(row: Container | undefined, selected: string) {
  if (row?.state !== "running") return "";
  const port = row.ports.find(p => healthPort(p) && (!selected || p.host === selected));
  return port ? "http://127.0.0.1:" + port.host + "/health" : "";
}
