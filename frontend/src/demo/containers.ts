import type { Action, Container, Draft, Snapshot } from "../domain/containers";
import type { ResourceAction, Resources } from "../domain/resources";
import type { DiskUsage } from "../domain/cleanup";
import { demoLogs } from "./requests.ts";

export function demoInventory() {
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
    started: "2026-12-16T10:41:00Z",
    created: "2026-12-16T10:40:00Z",
    health: "No health check",
    ...(i === 3 ? { diagnosis: { short: "Mounted folder is empty", title: "A mounted folder is empty",
      detail: "The app expects files in its mounted folder. Add them, then start the container again." } } : {}),
    networks: ["stacklab-qa"],
    mounts: [],
    ...(i > 0 && i < 5 ? { compose_project: "orders", compose_service: ["", "db", "cache", "worker", "gateway"][i] } : {}),
    ports: i === 0 ? [binding(18080, 8000)] : i === 4 ? [binding(18081, 80)] : [],
  }));
  const configs=new Map<string,Draft>();
  const history=new Map<string,{time:number;action:string}[]>();
  function record(id:string,action:string){
    history.set(id,[{time:Date.now()/1000,action},...(history.get(id)??[])].slice(0,100));
  }
  const images = rows.map((r) => r.image);
  async function inventory(): Promise<Snapshot> {
    return { rows, images, server: "Local Docker" };
  }
  async function create(draft: Draft, replaces?: string) {
    const { name, image, host, target } = draft;
    if (!images.includes(image)) throw Error("Choose a tagged local image.");
    if (rows.some((r) => r.id !== replaces && r.name === name))
      throw Error("That name is already in use.");
    const ports = draft.ports?.map(p=>({...binding(p.host,p.target),target:p.target+"/"+p.protocol})) ?? (host && target ? [binding(host,target)] : []);
    if (rows.some(r=>r.id !== replaces && r.ports.some(p=>ports.some(q=>q.host===p.host && q.target.split("/")[1]===p.target.split("/")[1]))))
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
        mounts: draft.volumes?.map(v => v.name + " → " + v.destination + (v.readonly ? " (read-only)" : "")) ?? [],
        ports, limits:{restart:"no",...draft.limits},
        created: new Date().toISOString(),
      },
    ];
    configs.set(id,draft);record(id,"create");
    return id;
  }
  async function change({ id }: Pick<Container, "id" | "name">, action: Action) {
    const row = rows.find(r => r.id === id);
    if (!row) throw Error("Container no longer exists.");
    if (action === "remove" && !["created", "exited", "dead"].includes(row.state))
      throw Error("Stop the container first.");
    if (action === "remove") {
      configs.delete(id);
      history.delete(id);
    } else record(id,action);
    rows =
      action === "remove"
        ? rows.filter((r) => r.id !== id)
        : rows.map((r) =>
            r.id === id
              ? {
                  ...r, diagnosis: null, state: action === "stop" ? "exited" : "running",
                  started: action === "stop" ? r.started :
                    new Date(Math.max(Date.now(), (Date.parse(r.started ?? "") || 0) + 1)).toISOString(),
                }
              : r,
          );
    return id;
  }
  const firstImages: Resources["images"] = images.map((tag, i) => ({
    id: "sha256:" + ["a09172d5e113","96d47f17c4b8","61a8e9032d19","4c86dbf0dc25","87be3d847781","7c06a1326752"][i].padEnd(64, "0"),
    tags: [tag], size: [142,453,117,198,192,78][i] * 1e6, os: "linux", architecture: "amd64",
  }));
  // Nothing uses these, so Disk cleanup has something to find.
  for (const [i, [tag, bytes]] of ([["python:3.11", 1000], [null, 412], ["orders-worker:old", 198]] as [string | null, number][]).entries()) {
    firstImages.push({ id: "sha256:" + ["5be1c09ad377","d20f6a91be48","e93b7714ac05"][i].padEnd(64, "0"), tags: tag ? [tag] : null, size: bytes * 1e6, os: "linux", architecture: "amd64" });
    if (tag) images.push(tag);
  }
  const firstNetworks = ["stacklab-qa", "bridge", "host", "none", "old-orders"].map((name, i) => ({
    id: name, name, driver: ["bridge","bridge","host","null","bridge"][i], scope: "local",
    internal: false, builtin: i > 0 && i < 4,
    pools: i ? [] : [{ subnet: "172.22.0.0/16", gateway: "172.22.0.1", range: null as string | null }],
  }));
  const firstVolumes = ["orders-db-data", "worker-cache", "old-orders-data"].map((name, i) => ({
    name, driver: "local", scope: "local", anonymous: false, usage_bytes: [381, 18, 188][i] * 1e6, created: "2026-12-16T10:40:00Z",
  }));
  let demoImages = structuredClone(firstImages), networks = structuredClone(firstNetworks), volumes = structuredClone(firstVolumes);
  const imageNames = [...images];

  let cache = 740e6;
  async function resourceInventory(): Promise<Resources> {
    return {
      server: "Local Docker", images: demoImages, networks, volumes,
      references: rows.map(r => {
        const i = demoIds.indexOf(r.id);
        const destination = ["", "/var/lib/postgresql/data", "", "/var/cache/orders", "/etc/nginx/nginx.conf", ""][i];
        return {
          id: r.id, name: r.name, state: r.state, image_id: demoImages.find(image => image.tags?.includes(r.image))?.id ?? "",
          networks: Object.fromEntries(r.networks.map((name, n) => [name, {
            network_id: name, aliases: i < 0 ? [] : [r.name],
            ipv4: name === "stacklab-qa" && r.state === "running" ? "172.22.0." + (rows.indexOf(r) + n + 2) : "", ipv6: "",
          }])),
          mounts: destination ? [{
            kind: i === 4 ? "bind" : "volume", destination, writable: i !== 4,
            name: i === 1 ? "orders-db-data" : i === 3 ? "worker-cache" : null,
          }] : [],
        };
      }),
    };
  }
  /** Simulated pull, create, tag, connect and delete. Nothing leaves this page. */
  async function resourceAction(_server: string, action: ResourceAction) {
    const id = crypto.randomUUID().replaceAll("-", "").padEnd(64, "0");
    const setNetworks = (container: string, change: (names: string[]) => string[]) => {
      rows = rows.map(r => r.id === container ? { ...r, networks: change(r.networks) } : r);
    };
    if (action.kind === "pull_image") {
      const tag = /:[^/]+$/.test(action.reference) ? action.reference : action.reference + ":latest";
      if (!images.includes(tag)) { images.push(tag); demoImages = [...demoImages, { id: "sha256:" + id, tags: [tag], size: 64e6, os: "linux", architecture: "amd64" }]; }
    } else if (action.kind === "tag_image") {
      images.push(action.reference);
      demoImages = demoImages.map(image => image.id === action.id ? { ...image, tags: [...image.tags ?? [], action.reference] } : image);
    } else if (action.kind === "untag_image") {
      images.splice(images.indexOf(action.reference), 1);
      demoImages = demoImages.map(image => image.id === action.id ? { ...image, tags: (image.tags ?? []).filter(tag => tag !== action.reference) } : image);
    } else if (action.kind === "clear_build_cache") { cache = 0;
    } else if (action.kind === "run_image") {
      const image = demoImages.find(item => item.id === action.id)?.tags?.[0] ?? "";
      const created = await create({ name: action.name, image, host: 0, target: 0 } as Draft);
      rows = rows.map(r => r.id === created ? { ...r, state: "running", started: new Date().toISOString() } : r);
    } else if (action.kind === "create_network") {
      if (networks.some(n => n.name === action.name)) throw Error("That name is already in use.");
      networks = [...networks, { id: action.name, name: action.name, driver: "bridge", scope: "local", internal: !!action.internal, builtin: false,
        pools: [{ subnet: "172." + (20 + networks.length) + ".0.0/16", gateway: "172." + (20 + networks.length) + ".0.1", range: null }] }];
    } else if (action.kind === "create_volume") {
      if (volumes.some(v => v.name === action.name)) throw Error("That name is already in use.");
      volumes = [...volumes, { name: action.name, driver: "local", scope: "local", anonymous: false, usage_bytes: 0, created: new Date().toISOString() }];
    } else if (action.kind === "connect_network") setNetworks(action.container, names => [...names, action.name]);
    else if (action.kind === "disconnect_network") setNetworks(action.container, names => names.filter(n => n !== action.name));
    else if (action.kind === "delete_image") {
      const tags = demoImages.find(image => image.id === action.id)?.tags ?? [];
      demoImages = demoImages.filter(image => image.id !== action.id);
      for (const tag of tags) if (images.includes(tag)) images.splice(images.indexOf(tag), 1);
    } else if (action.kind === "delete_network") networks = networks.filter(n => n.id !== action.id);
    else if (action.kind === "delete_volume") volumes = volumes.filter(v => v.name !== action.name);
  }
  async function recentLogs(id: string) { return demoLogs(id); }
  async function diskUsage(): Promise<DiskUsage> {
    const sizes = [24, 6, 1, 71, 2, 13];
    return { server: "Local Docker", layers: demoImages.reduce((all, image) => all + image.size, 0),
      images: Object.fromEntries(demoImages.map(image => [image.id, image.size])),
      containers: Object.fromEntries(rows.map(row => [row.id, (sizes[demoIds.indexOf(row.id)] ?? 0) * 1e6])),
      volumes: Object.fromEntries(volumes.map(volume => [volume.name, volume.usage_bytes])),
      cache: { total: cache, reclaimable: cache } };
  }
  const demoIds = rows.map(r => r.id);

  const initialRows = structuredClone(rows);
  function resetDemo() {
    configs.clear();history.clear();rows = structuredClone(initialRows);
    images.splice(0, images.length, ...imageNames);
    demoImages = structuredClone(firstImages); networks = structuredClone(firstNetworks); volumes = structuredClone(firstVolumes);
  }

  const mappings=(row:Container)=>row.ports.map(p=>({host:Number(p.host),target:Number(p.target.split("/")[0]),protocol:p.target.split("/")[1]}));
  /** The same outcome as on an engine: new settings, same volumes and networks, and a new ID. */
  async function edit(target:import("../domain/containers").Edit,draft:Draft){
    await configure({...target,operation:"settings"});
    const old=rows.find(r=>r.id===target.source.id)!;
    const id=await create(draft,old.id);
    const volumes=[...(configs.get(old.id)?.volumes??[]).filter(v=>!draft.volumes?.some(w=>w.destination===v.destination)),...draft.volumes??[]];
    const made=rows.find(r=>r.id===id)!;
    const running=old.state==="running";
    configs.set(id,{...draft,volumes});configs.delete(old.id);history.delete(old.id);
    rows=rows.filter(r=>r.id!==id).map(r=>r.id===old.id ? {...old,...made,networks:old.networks,mounts:[...new Set([...old.mounts,...made.mounts])],
      state:running?"running":"created",started:running?new Date().toISOString():undefined} : r);
    return {id,kept:null as string|null};
  }

  async function configure(edit:import("../domain/containers").Edit) {
    const id=edit.source.id;
    const row=rows.find(r=>r.id===id);
    if(!row) throw Error("Container no longer exists.");
    const op=edit.operation;
    if ((edit.state !== undefined && edit.state !== row.state) ||
        (edit.name !== undefined && edit.name !== row.name) ||
        (edit.started !== undefined && edit.started !== (row.started ?? "")) ||
        (op === "pause" && row.state !== "running") ||
        (op === "resume" && row.state !== "paused"))
      throw Error("Container changed. Refresh and reopen settings.");
    if(op==="events")return history.get(id)??[];
    if(op==="settings"){
      const {environment,labels,probe,entrypoint,command,workdir,volumes}=configs.get(id)??{} as Partial<Draft>;
      return {environment,labels,probe,entrypoint,command,workdir,ports:mappings(row),
        kept:{mounts:volumes?.map(v=>v.name+" → "+v.destination)??row.mounts,networks:row.networks,hidden:[],command:false,probe:false}};
    }
    if(op==="rename" && rows.some(r=>r.name===edit.new_name)) throw Error("That name is already in use.");
    const state=op==="pause"?"paused":op==="resume"?"running":row.state;
    rows=rows.map(r=>r.id===id ? {...r,state,name:edit.new_name??r.name,limits:{restart:"no",...r.limits,...edit.changes}} : r);
    record(id,op??"update");
    return null;
  }
  return { diskUsage, inventory, resourceInventory, resourceAction, recentLogs, create, edit, change, configure, resetDemo };
}
