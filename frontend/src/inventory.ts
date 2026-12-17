import type { Resources } from "./resources";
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
type Snapshot = { rows: Container[]; images: string[]; server: string; connection?: Connection };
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
export const engines = {
  native: "StackLab Engine",
  local: "Local Docker",
  kiri: "Kiri",
  rootless: "Rootless Docker",
  stacklab: "Private Docker",
};
export type Engine = keyof typeof engines;
export const dockerDesktop = Boolean(ipc) && /Windows|Macintosh/.test(window.navigator?.userAgent ?? "");
const key = "stacklab.engine";
const saved = window.localStorage?.getItem(key) ?? window.sessionStorage?.getItem(key);
export const firstLaunch = Boolean(ipc) && !dockerDesktop && !(saved && Object.hasOwn(engines, saved));
export const engine: Engine = !dockerDesktop && saved && Object.hasOwn(engines, saved)
  ? saved as Engine
  : dockerDesktop ? "local" : "native";
export const desktop = Boolean(ipc);
export const demo = !desktop && new URLSearchParams(window.location?.search).get("demo") === "1";
export const engineLabel = demo ? "Demo workspace" : engines[engine];

export function selectEngine(next: Engine, setup = false) {
  if (setup && next === "native") window.sessionStorage?.setItem("stacklab.setup", "native");
  (window.localStorage ?? window.sessionStorage).setItem(key, next);
  // Discard all selections, drafts, log polling and samples from the old engine.
  window.location.reload();
}

export function invokeEngine<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!ipc) return Promise.reject(new Error("Open StackLab desktop with pnpm dev to connect to Docker."));
  return ipc.invoke<T>(cmd, { ...args, engine });
}

export async function installRuntime() {
  if (!ipc || dockerDesktop) throw Error("Runtime installation requires the Linux desktop app.");
  await ipc.invoke("install_runtime");
}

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

export async function inspectEngine(target: Engine) {
  if (!ipc) throw Error("Engine checks require the desktop app.");
  return ipc.invoke<EngineReport>("engine_report", { engine: target });
}

export function engineState(report: EngineReport) {
  const missing = report.checks.filter(check => !check.ok);
  const reachable = Boolean(report.server && !report.error);
  const status = reachable ? "Connected" : report.active ? "API unavailable" :
    missing.length ? "Setup required" : report.active === false ? "Stopped" : "Unavailable";
  return { missing, reachable, status };
}

export async function manageStacklab(start: boolean, target: Engine = engine) {
  if (!ipc || (target !== "native" && target !== "stacklab")) throw Error("Select StackLab Engine on desktop.");
  await ipc.invoke("manage_stacklab", { engine: target, start });
}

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
  return !demo
    ? invokeEngine<Snapshot>("list_containers")
    : { rows, images, server: "Local Docker" };
}
export async function create(draft: Draft) {
  if (!demo) return invokeEngine<string>("create_container", { draft });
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
  if (!demo) return invokeEngine<string>("change_container", { id, name, action });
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

const demoImages = images.map((tag, i) => ({
  id: "sha256:" + ["a09172d5e113","96d47f17c4b8","61a8e9032d19","4c86dbf0dc25","87be3d847781","7c06a1326752"][i].padEnd(64, "0"),
  tags: [tag], size: [142,453,117,198,192,78][i] * 1e6, os: "linux", architecture: "amd64",
}));

export async function resourceInventory(): Promise<Resources> {
  if (!demo) return invokeEngine<Resources>("resource_inventory");
  return {
    server: "Local Docker",
    images: demoImages,
    networks: ["stacklab-qa", "bridge", "host", "none"].map((name, i) => ({
      id: name, name, driver: ["bridge","bridge","host","null"][i], scope: "local",
      internal: false, builtin: i !== 0,
      pools: i ? [] : [{ subnet: "172.22.0.0/16", gateway: "172.22.0.1", range: null }],
    })),
    volumes: ["orders-db-data", "worker-cache"].map((name, i) => ({
      name, driver: "local", scope: "local", anonymous: false, usage_bytes: (i ? 18 : 381) * 1e6,
    })),
    references: rows.map(r => {
      const i = images.indexOf(r.image);
      const destination = ["", "/var/lib/postgresql/data", "", "/var/cache/orders", "/etc/nginx/nginx.conf", ""][i];
      return {
        id: r.id, name: r.name, state: r.state, image_id: demoImages[i].id,
        networks: Object.fromEntries(r.networks.map(name => [name, {
          network_id: name, aliases: [r.name],
          ipv4: name === "stacklab-qa" && r.state === "running" ? "172.22.0." + (i + 2) : "", ipv6: "",
        }])),
        mounts: destination && r.id === demoIds[i] ? [{
          kind: i === 4 ? "bind" : "volume", destination, writable: i !== 4,
          name: i === 1 ? "orders-db-data" : i === 3 ? "worker-cache" : null,
        }] : [],
      };
    }),
  };
}
const demoIds = rows.map(r => r.id);

const initialRows = structuredClone(rows);
export function resetDemo() {
  if (!demo) throw Error("Only the demo workspace can be reset.");
  rows = structuredClone(initialRows);
}

export function checkConflicts(snapshot: Container[], name: string, port: string) {
  if (snapshot.some(r => r.name === name.trim())) return "That name is already in use.";
  if (port && snapshot.some(r => r.ports.some(p =>
    p.target.endsWith("/tcp") && Number(p.host) === Number(port)
  ))) return "Port " + port + " is already in use.";
  return "";
}
