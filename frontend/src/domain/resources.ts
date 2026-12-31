export type ResourcePage = "Images" | "Networks" | "Volumes";
export type Page = "Disk cleanup" | "Backup Center" | "TestLab" | "Containers" | "Engine Center" | "Settings" | ResourcePage;
/** Pages that open inside Settings. */
export const inSettings = (page: Page) => page === "Settings" || page === "Engine Center" || page === "Backup Center" || page === "Disk cleanup";
type Endpoint = { network_id: string; aliases: string[] | null; ipv4: string; ipv6: string };
type Mount = { kind: string; name: string | null; destination: string; writable: boolean };
export type Resources = {
  server: string;
  images: { id: string; tags: string[] | null; size: number; os: string; architecture: string }[];
  networks: {
    id: string; name: string; driver: string; scope: string; internal: boolean; builtin: boolean;
    pools: { subnet: string | null; gateway: string | null; range: string | null }[] | null;
  }[];
  volumes: { name: string; driver: string; scope: string; anonymous: boolean | null; driver_options?: boolean; usage_bytes: number | null; created?: string | null }[];
  references: {
    id: string; name: string; state: string; image_id: string;
    networks: Record<string, Endpoint>; mounts: Mount[];
  }[] | null;
};

export type DeleteResource =
  | { kind: "delete_image"; id: string; tag: string | null }
  | { kind: "delete_volume"; name: string; created: string }
  | { kind: "delete_network"; id: string; name: string };
export type ResourceAction = DeleteResource
  | { kind:"tag_image"|"untag_image"; id:string; reference:string }
  | { kind:"clear_build_cache" }
  | { kind:"connect_network"|"disconnect_network"; id:string; name:string; container:string }
  | { kind: "pull_image"; reference: string }
  | { kind: "run_image"; id: string; name: string }
  | { kind: "create_network"; name: string; internal?: boolean }
  | { kind: "create_volume"; name: string };

type Entry = {
  candidates?: {id:string;name:string}[];
  /** The image has other tags, so this one can go without deleting the image. */
  extraTag?: boolean;
  /** Containers on this network find each other by name. */
  named?: boolean;
  internal?: boolean;
  target?: DeleteResource;
  protection?: string;
  driverOptions?:boolean;
  key: string;
  title: string;
  bytes?: number | null;
  subnet?: string;
  cells: string[];
  details: [string, string][];
  services: { id: string; name: string; state: string; info?: string; names?: string[] }[];
};
export function size(bytes: number | null) {
  if (bytes == null) return "Unavailable";
  if (bytes < 1000) return bytes + " B";
  const unit = Math.min(3, Math.floor(Math.log10(bytes) / 3));
  return Number((bytes / 1000 ** unit).toFixed(2)) + [" B", " KB", " MB", " GB"][unit];
}

/** The names other containers use. Engines also add the short container ID, which nobody types. */
function reachable(container: { id: string; name: string }, aliases: string[] | null) {
  return [...new Set([container.name, ...aliases ?? []])].filter(name => name && !container.id.startsWith(name));
}

export function entries(data: Resources, page: ResourcePage): Entry[] {
  const refs = data.references ?? [];
  const count = (n: number) => data.references === null ? "Unknown" : n + (n === 1 ? " container" : " containers");
  if (page === "Images") return data.images.flatMap(image => {
    const tags = image.tags?.filter(t => t !== "<none>:<none>");
    return (tags?.length ? tags : [""]).map((tag): Entry => {
      const split = tag.lastIndexOf(":");
      const tagged = split > tag.lastIndexOf("/");
      return {
        target: { kind: "delete_image", id: image.id, tag: tag || null },
        protection: tags && tags.length > 1 ? "This image has other tags. Use Remove tag to remove this one." : undefined,
        extraTag: !!tag && !!tags && tags.length > 1,
        key: image.id + "/" + tag,
        title: tag || "Untagged image", bytes: image.size,
        cells: [tagged ? tag.slice(0, split) : tag || "<none>", tagged ? tag.slice(split + 1) : "—",
          image.id.replace(/^sha256:/, "").slice(0, 12), size(image.size)],
        details: [["ID", image.id], ["Size", size(image.size)], ["Architecture", image.os + "/" + image.architecture]],
        services: refs.filter(r => r.image_id.replace(/^sha256:/, "") === image.id.replace(/^sha256:/, "")),
      };
    });
  });
  if (page === "Networks") return data.networks.map(n => {
    const services = refs.flatMap(r => Object.entries(r.networks)
      .filter(([name,e]) => e.network_id === n.id || name === n.name)
      .map(([,e]) => ({ ...r, names: reachable(r, e.aliases), info: [e.ipv4, e.ipv6, ...(e.aliases ?? [])].filter(Boolean).join(" · ") })));
    const details: Entry["details"] = [["ID", n.id], ["Type", n.builtin ? "Built-in" : "User-defined"],
      ["Internet", n.internal ? "Blocked" : n.driver === "null" ? "None" : "Allowed"]];
    for (const p of n.pools ?? []) {
      if (p.subnet) details.push(["Subnet", p.subnet]);
      if (p.gateway) details.push(["Gateway", p.gateway]);
      if (p.range) details.push(["IP range", p.range]);
    }
    const candidates = !n.builtin && n.scope==="local" && n.driver==="bridge" && data.references ?
      refs.filter(r=>r.state==="running" && !services.some(s=>s.id===r.id)).map(({id,name})=>({id,name})) : undefined;
    return { candidates, named: !n.builtin && n.driver === "bridge", internal: n.internal, target: {kind: "delete_network", id: n.id, name: n.name},
      protection: n.builtin || n.scope !== "local" ? "Built-in and non-local networks are protected." : undefined,
      key: n.id, title: n.name, subnet: n.pools?.find(p => p.subnet)?.subnet ?? undefined,
      cells: [n.name, n.driver, n.scope, count(services.length)], details, services };
  });
  const attachment = (m: Mount) => m.destination + (m.writable ? " · Read / write" : " · Read-only");
  const volumes = data.volumes.map((v): Entry => {
    const services = refs.flatMap(r => {
      const paths = r.mounts.filter(m => m.kind === "volume" && m.name === v.name).map(attachment);
      return paths.length ? [{ ...r, info: paths.join(" · ") }] : [];
    });
    return {
      target: v.created ? {kind:"delete_volume", name:v.name, created:v.created} : undefined,
      protection: v.scope !== "local" || v.driver !== "local" ? "Only local volumes can be deleted." :
        !v.created ? "Volume creation time unavailable. Deletion is disabled." : undefined,
      driverOptions:v.driver_options,
      key: "volume/" + v.name, title: v.name, bytes: v.usage_bytes,
      cells: [v.name, "Volume / " + v.driver, size(v.usage_bytes), count(services.length)],
      details: [["Scope", v.scope], ["Anonymous", v.anonymous == null ? "Unknown" : v.anonymous ? "Yes" : "No"]],
      services };
  });
  for (const r of refs) for (const m of r.mounts) {
    if (m.kind === "bind") volumes.push({
      protection: "Bind mounts belong to the host and cannot be deleted here.",
      key: "bind/" + r.id + m.destination, title: m.destination,
      cells: [m.destination, "Bind mount", "Unavailable", count(1)],
      details: [["Host path", "Hidden"]], services: [{ ...r, info: attachment(m) }],
    });
  }
  return volumes;
}

export type ResourceGroup = { runtime: string; data: Resources };
export type ResourceRow = Entry & {
  runtime: string;
  server: string;
  usage: "linked" | "free" | "unknown";
};
export function resourceRows(groups: ResourceGroup[], page: ResourcePage): ResourceRow[] {
  return groups.flatMap(({ runtime, data }) => entries(data, page).map((entry): ResourceRow => ({
    ...entry,
    runtime, server: data.server,
    key: JSON.stringify([runtime, data.server, entry.key]),
    usage: data.references === null ? "unknown" : entry.services.length ? "linked" : "free",
  })));
}

export function matchesResource(row: ResourceRow, query: string) {
  if (!query) return true;
  return [row.runtime, row.title, ...row.cells, ...row.details.map(([, value]) => value),
    ...row.services.flatMap(s => [s.name, s.id, s.info])]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase());
}

export type ResourceSort = "name" | "type" | "bytes" | "subnet" | "links";
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function compareResources(a: ResourceRow, b: ResourceRow, field: ResourceSort, direction: number) {
  function value(row: ResourceRow) {
    if (field === "name") return row.title;
    if (field === "type") return row.cells[1];
    if (field === "links") return row.usage === "unknown" ? null : row.services.length;
    return row[field];
  }
  const left = value(a), right = value(b);
  // Keep unavailable metrics last in both directions.
  if (left == null || right == null) return Number(left == null) - Number(right == null);
  return direction * (typeof left === "number" && typeof right === "number"
    ? left - right : names.compare(String(left), String(right)));
}

export function deletionBlock(row: ResourceRow) {
  if (row.protection) return row.protection;
  if (row.usage === "unknown") return "Refresh to verify container references before deleting.";
  if (row.usage === "linked") return "Still in use. Stopped containers also retain references.";
  return row.target ? "" : "This resource cannot be deleted.";
}

/** The small image that reads and writes volumes. */
export const helperImage = "docker.io/library/alpine:3.21";
/** False when the engine could not list its images, because the image may be there. */
export function needsHelper(runtime?: { images: string[]; images_unavailable?: boolean }) {
  return !!runtime && !runtime.images_unavailable && !runtime.images.some(tag => /^(docker\.io\/library\/)?alpine:3\.21$/.test(tag));
}
/** `stopping` allows running containers, because the backup stops them first. */
export function volumeBackupBlock(row:ResourceRow, stopping = false) {
  if (row.target?.kind !== "delete_volume" || row.driverOptions || row.protection ||
      row.details.some(([key,value])=>key==="Anonymous" && value==="Yes") ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(row.title) || /^[a-f0-9]{64}$/i.test(row.title))
    return "Select an ordinary local named volume with a known creation time.";
  if(row.usage==="unknown") return "Refresh to verify all attachments.";
  if(row.services.some(s=>!["created","exited"].includes(s.state) && !(stopping && s.state==="running")))
    return "Stop every container that uses it before backup.";
}
