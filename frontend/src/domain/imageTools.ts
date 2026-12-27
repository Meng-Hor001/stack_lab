export type RegistryAccount = { host: string; user: string };
export type RegistryAction = { kind: "list" } | { kind: "save"; host: string; user: string; password: string } | { kind: "remove"; host: string };
export type HubQuery = { kind: "search"; text: string } | { kind: "tags"; name: string };
export type HubResult = { name: string; detail: string; stars: number; pulls: number; official: boolean; size: number; updated: string };
export type BuildFolder = { id: string; name: string; files: string[] };
export type BuildRequest = { folder: string; file: string; tag: string; target: string; args: [string, string][]; fresh: boolean };
export type FileAction = { kind: "save" | "add"; path: string; folder: boolean };

/** Lines such as NAME=value. A line without a name is an error the user has to fix. */
export function buildArguments(text: string): [string, string][] {
  return text.split("\n").filter(line => line.trim()).map(line => {
    const at = line.indexOf("=");
    const name = line.slice(0, at).trim();
    if (at < 1 || !/^[A-Za-z0-9_]+$/.test(name)) throw Error("Write each build argument as NAME=value.");
    return [name, line.slice(at + 1).trim()];
  });
}

/** A valid name with a tag for a folder such as "My App". */
export function suggestTag(folder: string) {
  const name = (folder.split(/[\\/]/).filter(Boolean).pop() ?? "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return (name || "app") + ":latest";
}
/** Adds the tag that Docker would assume. */
export function withTag(reference: string) {
  const text = reference.trim();
  return !text || text.slice(text.lastIndexOf("/") + 1).includes(":") ? text : text + ":latest";
}
/** The full address of a Docker Hub image. Engines can refuse a short name. */
export const hubReference = (name: string, tag: string) => "docker.io/" + (name.includes("/") ? name : "library/" + name) + ":" + tag;

export function shortCount(value: number) {
  for (const [size, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) if (value >= size) return Math.round(value / size * 10) / 10 + unit;
  return String(value);
}
/** Official images first, then the order of Docker Hub. */
export const rankResults = (rows: HubResult[]) => [...rows].sort((a, b) => Number(b.official) - Number(a.official));
