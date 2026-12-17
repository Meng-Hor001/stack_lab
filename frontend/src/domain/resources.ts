export type ResourcePage = "Images" | "Networks" | "Volumes";
export type Page = "SSH" | "API client" | "Overview" | "Containers" | "Engine Center" | ResourcePage;
type Endpoint = { network_id: string; aliases: string[] | null; ipv4: string; ipv6: string };
type Mount = { kind: string; name: string | null; destination: string; writable: boolean };
export type Resources = {
  server: string;
  images: { id: string; tags: string[] | null; size: number; os: string; architecture: string }[];
  networks: {
    id: string; name: string; driver: string; scope: string; internal: boolean; builtin: boolean;
    pools: { subnet: string | null; gateway: string | null; range: string | null }[] | null;
  }[];
  volumes: { name: string; driver: string; scope: string; anonymous: boolean | null; usage_bytes: number | null }[];
  references: {
    id: string; name: string; state: string; image_id: string;
    networks: Record<string, Endpoint>; mounts: Mount[];
  }[] | null;
};

type Entry = {
  key: string;
  title: string;
  cells: string[];
  details: [string, string][];
  services: { id: string; name: string; state: string; info?: string }[];
};
function size(bytes: number | null) {
  if (bytes == null) return "Unavailable";
  if (bytes < 1000) return bytes + " B";
  const unit = Math.min(3, Math.floor(Math.log10(bytes) / 3));
  return Number((bytes / 1000 ** unit).toFixed(2)) + [" B", " KB", " MB", " GB"][unit];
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
        key: image.id + "/" + tag,
        title: tag || "Untagged image",
        cells: [tagged ? tag.slice(0, split) : tag || "<none>", tagged ? tag.slice(split + 1) : "—",
          image.id.replace(/^sha256:/, "").slice(0, 12), size(image.size)],
        details: [["ID", image.id], ["Size", size(image.size)], ["Architecture", image.os + "/" + image.architecture]],
        services: refs.filter(r => r.image_id === image.id),
      };
    });
  });
  if (page === "Networks") return data.networks.map(n => {
    const services = refs.flatMap(r => Object.values(r.networks)
      .filter(e => e.network_id === n.id)
      .map(e => ({ ...r, info: [e.ipv4, e.ipv6, ...(e.aliases ?? [])].filter(Boolean).join(" · ") })));
    const details: Entry["details"] = [["ID", n.id], ["Type", n.builtin ? "Built-in" : "User-defined"],
      ["Internal", n.internal ? "Yes" : "No"]];
    for (const p of n.pools ?? []) {
      if (p.subnet) details.push(["Subnet", p.subnet]);
      if (p.gateway) details.push(["Gateway", p.gateway]);
      if (p.range) details.push(["IP range", p.range]);
    }
    return { key: n.id, title: n.name, cells: [n.name, n.driver, n.scope, count(services.length)], details, services };
  });
  const attachment = (m: Mount) => m.destination + (m.writable ? " · Read / write" : " · Read-only");
  const volumes = data.volumes.map((v): Entry => {
    const services = refs.flatMap(r => {
      const paths = r.mounts.filter(m => m.kind === "volume" && m.name === v.name).map(attachment);
      return paths.length ? [{ ...r, info: paths.join(" · ") }] : [];
    });
    return { key: "volume/" + v.name, title: v.name,
      cells: [v.name, "Volume / " + v.driver, size(v.usage_bytes), count(services.length)],
      details: [["Scope", v.scope], ["Anonymous", v.anonymous == null ? "Unknown" : v.anonymous ? "Yes" : "No"]],
      services };
  });
  for (const r of refs) for (const m of r.mounts) {
    if (m.kind === "bind") volumes.push({
      key: "bind/" + r.id + m.destination, title: m.destination,
      cells: [m.destination, "Bind mount", "Unavailable", count(1)],
      details: [["Host path", "Hidden"]], services: [{ ...r, info: attachment(m) }],
    });
  }
  return volumes;
}
