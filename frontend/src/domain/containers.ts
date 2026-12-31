import type { Runtime } from "./runtimes";
export interface Port {
  host: string;
  target: string;
  ip: string;
}
export interface Container {
  limits?: Limits;
  runtime?: Runtime;
  id: string;
  name: string;
  image: string;
  state: string;
  created: string;
  startup_issue?: string | null;
  /** Why a stopped container failed, when the engine's facts point to a cause. */
  diagnosis?: { short: string; title: string; detail: string } | null;
  compose_project?: string | null;
  compose_service?: string | null;
  started?: string;
  restarts?: number;
  health: string;
  networks: string[];
  mounts: string[];
  ports: Port[];
}
export type Probe={command:string; interval:number; timeout:number; retries:number; grace:number};
export type Settings={environment?:string[];labels?:string[];probe?:Probe;entrypoint?:string;workdir?:string;command?:string[]};
export type HistoryEntry={time:number;action:string};
export type Draft = Settings & {
  recreate?:boolean; binds?:{name:string;destination:string;readonly:boolean}[];
  ports?: Mapping[]; limits?: Limits; command?: string[]; entrypoint?: string; workdir?: string;
  copy_from?: {id:string;server:string;generation:string};
  name: string;
  image: string;
  host: number | null;
  target: number | null;
  environment?: string[];
  volumes?: { name: string; destination: string; readonly: boolean }[];
};
export type Action = "start" | "stop" | "restart" | "remove";
export type Connection = { affinity_unavailable?: boolean; generation?: string; version: string; socket: string; host?: string };
export type Snapshot = { network_names?: string[] | null; images_unavailable?: boolean; rows: Container[]; images: string[]; server: string; connection?: Connection };
export type EngineReport = {
  packages: string[];
  socket: string;
  resolved: string | null;
  server: string | null;
  version: string | null;
  active: boolean | null;
  error: string | null;
  checks: { name: string; ok: boolean; problem: string | null }[];
  /** Whether a plain `docker` command in a terminal uses this engine. */
  terminal?: boolean;
};

/** Memory in MB. `shared` limits also apply to every other WSL environment. */
export type EngineResources = {
  memory: number; cpus: number; host_memory: number; host_cpus: number; running: boolean; shared: boolean;
  /** New limits apply at once, without a restart (Linux). */
  live?: boolean;
};
/** Memory in GB. */
export type EngineLimits = { memory: number; cpus: number };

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
    (!status || (status === "unhealthy" ? row.health === status : status === "exited" ? removable(row) : status === row.state)) &&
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

export function checkConflicts(snapshot: Container[], name: string, port: string, destination?: Runtime, protocol = "tcp", recreate?: Container) {
  const sameRuntime = (r: Container) => !destination ||
    (r.runtime?.engine === destination.engine && r.runtime.server === destination.server);
  if (snapshot.some(r => sameRuntime(r) && r.name === name.trim())) return "That name is already in use.";
  // A stopped source can release a port for its replacement, never its name.
  const reusable = (r: Container) => recreate && recreate.id === r.id &&
    recreate.runtime?.engine === r.runtime?.engine && recreate.runtime?.server === r.runtime?.server &&
    ["created","exited"].includes(r.state);
  // A remote host has its own ports. Local runtimes share this computer's.
  const samePorts = (r: Container) => !destination ||
    (r.runtime?.engine === "remote") === (destination.engine === "remote");
  if (port && snapshot.some(r => samePorts(r) && !reusable(r) && r.ports.some(p =>
    p.target.endsWith("/" + protocol) && Number(p.host) === Number(port) &&
    ["", "0.0.0.0", "127.0.0.1"].includes(p.ip)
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

export type BatchAction = "start" | "stop" | "remove";

export function removable(row: Container) {
  return ["created", "exited", "dead"].includes(row.state);
}

export function advancedOptions(env: string, mounts: string) {
  const environment = env.split(/\r?\n/).filter(line => line.trim());
  const keys = new Set<string>();
  if (environment.length > 64 || new TextEncoder().encode(environment.join("\n")+"\n").length > 4096)
    throw Error("Use up to 64 variables and 4 KiB of environment data.");
  for (const line of environment) {
    const key = line.split("=")[0];
    if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(line) || keys.has(key)) throw Error("Use unique NAME=value entries, one per line.");
    keys.add(key);
  }
  const paths = new Set<string>();
  const volumes = mounts.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(line => {
    const [name,destination,mode = "rw", ...extra] = line.split(":");
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{1,127}$/.test(name) || !destination?.startsWith("/") ||
      destination.length > 512 || destination.slice(1).split("/").some(s => !/^[A-Za-z0-9_.-]+$/.test(s) || s==="." || s==="..") ||
      paths.has(destination) || !["ro","rw"].includes(mode) || extra.length)
      throw Error("Use volume-name:/container/path with an optional :ro suffix. Each path must be unique.");
    paths.add(destination);
    return {name, destination, readonly: mode === "ro"};
  });
  if (volumes.length > 16) throw Error("Use up to 16 named volumes.");
  return {environment, volumes};
}

export function batchTargets(rows: Container[], action: BatchAction) {
  return rows.filter(row => action === "stop" ? row.state === "running" : action === "start" ? ["created", "exited"].includes(row.state) : removable(row));
}

export const plural = (count: number) => count + (count === 1 ? " container" : " containers");

/** One list for each engine, at most as long as the desktop accepts at once. */
export function engineBatches(rows: Container[], limit = 50) {
  const engines = new Map<string, Container[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.runtime?.engine, row.runtime?.server]);
    engines.set(key, [...engines.get(key) ?? [], row]);
  }
  return [...engines.values()].flatMap(items => Array.from({ length: Math.ceil(items.length / limit) }, (_, i) => items.slice(i * limit, (i + 1) * limit)));
}

export function duplicateName(name:string,rows:Container[]) {
  const taken=new Set(rows.map(r=>r.name));
  const base=name.slice(0,112)+"-copy";
  let next=base;
  for (let i=2;taken.has(next);i++) next=base+"-"+i;
  return next;
}

export type Mapping = {host:number;target:number;protocol:string};
export type Limits = {affinity?:string|null; pids?:number|null; swap?:number|null;cpu?:number|null; memory?:number|null; restart?:string|null};
export type Control = "rename"|"pause"|"resume"|"events"|"settings";
export type Edit = {
  operation?:Control; new_name?:string;
  source: {id:string;server:string;generation:string};
  name:string; started:string; state:string; previous:Limits; changes:Limits;
};

export function readPorts(form:FormData) {
  const targets=form.getAll("target"), protocols=form.getAll("protocol");
  const seen=new Set<string>();
  const ports:Mapping[]=[];
  form.getAll("host").forEach((value,i)=>{
    if (!value && !targets[i]) return;
    const host=Number(value), target=Number(targets[i]), protocol=String(protocols[i]);
    if (![host,target].every(n=>Number.isInteger(n)&&n>0&&n<=65535)||!["tcp","udp"].includes(protocol))
      throw Error("Enter both ports from 1 to 65535 and choose TCP or UDP.");
    const key=host+"/"+protocol;
    if (seen.has(key)) throw Error("Duplicate host binding " + key);
    seen.add(key);
    ports.push({host,target,protocol});
  });
  if (ports.length>32) throw Error("Use at most 32 port mappings.");
  return ports;
}

export function readLimits(form:FormData, previous?:Limits) {
  const changes:Limits={};
  const cpu=Math.round(Number(form.get("cpu"))*1000);
  const memory=Number(form.get("memory"));
  const policy=String(form.get("restart")||"");
  const retries=form.get("retries");
  const restart=policy==="on-failure" && retries ? policy+":"+retries : policy;
  if (form.get("cpu") && cpu!==previous?.cpu) changes.cpu=cpu;
  if (form.get("memory") && memory!==previous?.memory) changes.memory=memory;
  if (restart && restart!==previous?.restart) changes.restart=restart;
  const affinity=String(form.get("affinity")||"").trim();
  if(affinity && affinity!==previous?.affinity) changes.affinity=affinity;
  for(const key of ["swap","pids"] as const){
    const n=Number(form.get(key));
    if(n && n!==previous?.[key]) changes[key]=n;
  }
  const total=changes.swap??previous?.swap;
  if((changes.memory || changes.swap) && total && total<(changes.memory??previous?.memory??Infinity)) throw Error("Set memory at or below memory + swap.");
  if(previous && !Object.keys(changes).length) throw Error("Choose at least one change.");
  return changes;
}

export function readExtras(form:FormData){
  const get=(k:string)=>String(form.get(k)??"").trim();
  const lines=(k:string)=>get(k).split(/\r?\n/).filter(Boolean);
  const binds=lines("binds").map(line=>{
    const drive = /^[A-Za-z]:[\\/]/.test(line);
    const separator = line.indexOf(":", drive ? 2 : 0);
    const name = line.slice(0, separator);
    const [destination, mode="ro", ...extra] = line.slice(separator + 1).split(":");
    if (separator < 1 || (!drive && !name.startsWith("/")) ||
        (drive && (name.length <= 3 || name.slice(3).split(/[\\/]/).some(part => !part || part==="." || part===".."))) ||
        !destination.startsWith("/") || !["ro","rw"].includes(mode) || extra.length)
      throw Error("Use an absolute host directory followed by :/container/path and optional :ro or :rw.");
    return {name,destination,readonly:mode==="ro"};
  });
  const probe=get("probe")?{command:get("probe"),interval:+get("interval"),timeout:+get("timeout"),retries:+get("healthRetries"),grace:+get("grace")}:undefined;
  return {probe,binds,labels:lines("labels")};
}
