import { deletionBlock, resourceRows, type DeleteResource, type ResourceGroup, type ResourcePage } from "./resources.ts";
import type { Container } from "./containers.ts";
import type { Runtime } from "./runtimes.ts";

/** Bytes by identity, as measured by the engine. A missing entry is unknown, never zero. */
export type DiskUsage = {
  server: string;
  layers: number | null;
  images: Record<string, number>;
  containers: Record<string, number>;
  volumes: Record<string, number>;
  cache: { total: number; reclaimable: number } | null;
};

export type CleanupKind = "images" | "containers" | "volumes" | "networks";
export type CleanupItem = {
  key: string; kind: CleanupKind; title: string; note: string; source: Runtime;
  /** Null when the engine did not report a size. Networks use no space. */
  bytes: number | null;
  target?: DeleteResource;
  container?: Container;
};
export type CleanupSection = { kind: CleanupKind; total: number | null; count: number; items: CleanupItem[] };

const pages: [Exclude<CleanupKind, "containers">, ResourcePage][] = [["images", "Images"], ["volumes", "Volumes"], ["networks", "Networks"]];
const stopped = ["created", "exited", "dead"];

/** Adds known sizes. An unknown part makes the sum unknown only when nothing is known. */
export function sum(sizes: (number | null | undefined)[]) {
  const known = sizes.filter(size => size != null);
  return known.length || !sizes.length ? known.reduce((all, size) => all + size, 0) : null;
}

/** Fills in volume sizes, which the inventory itself does not measure. */
export function withVolumeSizes(groups: ResourceGroup[], usage: DiskUsage[]): ResourceGroup[] {
  return groups.map(group => {
    const found = usage.find(entry => entry.server === group.data.server);
    return !found ? group : { ...group, data: { ...group.data,
      volumes: group.data.volumes.map(volume => ({ ...volume, usage_bytes: found.volumes[volume.name] ?? volume.usage_bytes })) } };
  });
}

/** Everything that no container uses, plus stopped containers. Items follow the same rules as each list's own delete button. */
export function cleanupSections(groups: ResourceGroup[], rows: Container[], sources: Runtime[], usage: DiskUsage[]): CleanupSection[] {
  const sized = withVolumeSizes(groups, usage);
  const measured = (server: string) => usage.find(entry => entry.server === server);
  const several = sources.length > 1;
  const place = (note: string, source: Runtime) => several ? [source.label, note].filter(Boolean).join(" · ") : note;
  const [images, volumes, networks] = pages.map(([kind, page]): CleanupSection => {
    const all = resourceRows(sized, page);
    const items = all.flatMap((row): CleanupItem[] => {
      const source = sources.find(entry => entry.label === row.runtime && entry.server === row.server);
      if (!source || !row.target || deletionBlock(row)) return [];
      const own = row.target.kind === "delete_image" ? measured(row.server)?.images[row.target.id] : undefined;
      const note = kind === "images" ? row.target.kind === "delete_image" && row.target.tag ? "No container uses it" : "Left over from a rebuild" :
        kind === "volumes" ? "Its data cannot be recovered" : "No container is connected";
      return [{ key: row.key, kind, title: row.title, note: place(note, source), source, target: row.target,
        bytes: kind === "networks" ? 0 : own ?? row.bytes ?? null }];
    });
    const total = kind === "networks" ? 0 : kind === "volumes" ? sum(sized.flatMap(group => group.data.volumes.map(volume => volume.usage_bytes))) :
      sum(sized.map(group => measured(group.data.server)?.layers ?? sum(group.data.images.map(image => image.size))));
    return { kind, items, total, count: kind === "volumes" ? sized.reduce((n, group) => n + group.data.volumes.length, 0) : all.length };
  });
  const owner = (row: Container) => row.runtime ? sources.find(entry => entry.engine === row.runtime?.engine && entry.server === row.runtime.server) : sources[0];
  const size = (row: Container) => measured(owner(row)?.server ?? "")?.containers[row.id] ?? null;
  const containers: CleanupSection = { kind: "containers", count: rows.length, total: sum(rows.map(size)),
    items: rows.filter(row => stopped.includes(row.state)).flatMap((row): CleanupItem[] => {
      const source = owner(row);
      return source ? [{ key: JSON.stringify([source.engine, source.server, row.id]), kind: "containers", title: row.name,
        note: place(row.image, source), source, container: row, bytes: size(row) }] : [];
    }) };
  return [images, containers, volumes, networks];
}

/** Images can be downloaded or built again. Everything else waits for the user to choose it. */
export const suggested = (sections: CleanupSection[]) =>
  new Set(sections.filter(section => section.kind === "images").flatMap(section => section.items.map(item => item.key)));

/** One batch per runtime. Containers go first because they can hold on to a volume or network. */
export function cleanupPlan(items: CleanupItem[]) {
  const plan = new Map<Runtime, { containers: Container[]; targets: DeleteResource[] }>();
  for (const item of items) {
    const batch = plan.get(item.source) ?? { containers: [], targets: [] };
    if (item.container) batch.containers.push(item.container);
    else if (item.target) batch.targets.push(item.target);
    plan.set(item.source, batch);
  }
  return [...plan];
}
