import type { Action, Container, Draft, Snapshot } from "../domain/containers";
import type { Resources } from "../domain/resources";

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
    networks: ["stacklab-qa"],
    mounts: [],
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
  async function create(draft: Draft) {
    const { name, image, host, target } = draft;
    if (draft.recreate && !rows.some(r => r.id === draft.copy_from?.id))
      throw Error("Original container no longer exists.");
    if (!images.includes(image)) throw Error("Choose a tagged local image.");
    if (rows.some((r) => r.name === name))
      throw Error("That name is already in use.");
    const ports = draft.ports?.map(p=>({...binding(p.host,p.target),target:p.target+"/"+p.protocol})) ?? (host && target ? [binding(host,target)] : []);
    if (rows.some(r=>!(draft.recreate && r.id===draft.copy_from?.id && ["created","exited"].includes(r.state)) && r.ports.some(p=>ports.some(q=>q.host===p.host && q.target.split("/")[1]===p.target.split("/")[1]))))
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
  async function change(row: Container, action: Action) {
    const { id } = row;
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
                  ...r, state: action === "stop" ? "exited" : "running",
                  started: action === "stop" ? r.started :
                    new Date(Math.max(Date.now(), (Date.parse(r.started ?? "") || 0) + 1)).toISOString(),
                }
              : r,
          );
    return id;
  }
  const demoImages = images.map((tag, i) => ({
    id: "sha256:" + ["a09172d5e113","96d47f17c4b8","61a8e9032d19","4c86dbf0dc25","87be3d847781","7c06a1326752"][i].padEnd(64, "0"),
    tags: [tag], size: [142,453,117,198,192,78][i] * 1e6, os: "linux", architecture: "amd64",
  }));

  async function resourceInventory(): Promise<Resources> {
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
  function resetDemo() {
    configs.clear();history.clear();rows = structuredClone(initialRows);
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
    if(op==="settings")return configs.get(id)??{};
    if(op==="rename" && rows.some(r=>r.name===edit.new_name)) throw Error("That name is already in use.");
    const state=op==="pause"?"paused":op==="resume"?"running":row.state;
    rows=rows.map(r=>r.id===id ? {...r,state,name:edit.new_name??r.name,limits:{restart:"no",...r.limits,...edit.changes}} : r);
    record(id,op??"update");
    return null;
  }
  return { inventory, resourceInventory, create, change, configure, resetDemo };
}
