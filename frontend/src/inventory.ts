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
type Snapshot = { rows: Container[]; images: string[]; server: string };
declare global {
  interface Window {
    __TAURI__?: {
      core: {
        invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
      };
    };
  }
}
const ipc = window.__TAURI__?.core;
export const demo = !ipc;
const binding = (host: number, target: number) => ({
  host: String(host),
  target: target + "/tcp",
  ip: "127.0.0.1",
});
let rows: Container[] = [
  ["stacklab-qa-api", "stacklab-fixture:local", "8f2c9a14d7b1"],
  ["orders-db", "postgres:16", "b6d9420a7c13"],
  ["redis-cache", "redis:7-alpine", "3c78ad260b59"],
  ["orders-worker", "orders-worker:dev", "197fa058ab24"],
  ["gateway", "nginx:alpine", "1916af5be07c"],
  ["mail-preview", "mail-preview:dev", "a038fc01db77"],
].map(([name, image, id], i) => ({
  name,
  image,
  id: id.padEnd(64, "0"),
  state: i === 3 || i === 5 ? "exited" : "running",
  created: "2026-12-16T10:40:00Z",
  health: "No health check",
  networks: ["stacklab-qa"],
  mounts: [],
  ports: i === 0 ? [binding(18080, 8000)] : i === 4 ? [binding(18081, 80)] : [],
}));
const images = rows.map((r) => r.image);
export async function inventory(): Promise<Snapshot> {
  return ipc
    ? ipc.invoke<Snapshot>("list_containers")
    : { rows, images, server: "Local Docker" };
}
export async function create(draft: Draft) {
  if (ipc) return ipc.invoke<string>("create_container", { draft });
  const { name, image, host, target } = draft;
  if (rows.some((r) => r.name === name))
    throw Error("That name is already in use.");
  if (rows.some((r) => r.ports.some((p) => p.host === String(host))))
    throw Error("Host port unavailable.");
  const id = crypto.randomUUID().replaceAll("-", "").padEnd(64, "0");
  rows = [
    ...rows,
    {
      name,
      image,
      id,
      state: "created",
      health: "No health check",
      networks: ["bridge"],
      mounts: [],
      ports: host && target ? [binding(host, target)] : [],
      created: new Date().toISOString(),
    },
  ];
  return id;
}
export async function change(row: Container, action: Action) {
  const { id, name } = row;
  if (ipc) return ipc.invoke<string>("change_container", { id, name, action });
  if (action === "remove" && !["created", "exited", "dead"].includes(row.state))
    throw Error("Stop the container first.");
  rows =
    action === "remove"
      ? rows.filter((r) => r.id !== id)
      : rows.map((r) =>
          r.id === id
            ? { ...r, state: action === "stop" ? "exited" : "running" }
            : r,
        );
  return id;
}
export const label = (s: string) =>
  s === "exited" ? "Stopped" : s[0]?.toUpperCase() + s.slice(1);
export function matches(
  row: Container,
  q: string,
  status: string,
  engine: string,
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
      "Local Docker",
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
