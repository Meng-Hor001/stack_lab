import type { Link } from "./serviceLink.ts";
export const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = typeof methods[number];
export type Pair = [string, string];
export type Auth = { kind: "basic" | "bearer" | "key"; name: string; secret: string; origin: string };
export type Draft = {
  link?: Link;
  id: string; method: Method; url: string; params: Pair[]; headers: Pair[];
  format: "none" | "raw" | "json"; body: string; auth: Auth | null;
};
export type Reply = {
  start?:number; end?:number;
  url: string; status: number; ms: number; headers: Pair[]; body: string;
  truncated: boolean; binary: boolean; bytes: number;
};
export type Entry = { time: string; method: Method; origin: string; status: number };

export function originOf(address: string) {
  try {
    const url = new URL(address);
    if (url.username || url.password || url.hash || !["http:", "https:"].includes(url.protocol)) return "";
    return url.origin;
  } catch { return ""; }
}

export function prepare(draft: Draft): Draft {
  const origin = originOf(draft.url);
  if (!origin || /[\\#\s]/.test(draft.url)) throw Error("Enter an HTTP or HTTPS URL without credentials, fragments or spaces.");
  if (draft.auth && (!draft.auth.secret || draft.auth.origin !== origin))
    throw Error("Review authentication for this origin.");
  if (draft.format === "json") {
    try { JSON.parse(draft.body); } catch { throw Error("Invalid JSON. Check the request body."); }
  }
  function pairs(rows: Pair[]): Pair[] {
    return rows.filter(([k, v]) => k || v).map(([k, v]) => {
      if (!k.trim()) throw Error("Each parameter and header needs a name.");
      return [k.trim(), v];
    });
  }
  return { ...draft, params: pairs(draft.params), headers: pairs(draft.headers),
    body: draft.format === "none" ? "" : draft.body };
}

export function historyEntry(method: Method, result: Reply): Entry {
  return { method, origin: originOf(result.url), status: result.status, time: new Date().toTimeString().slice(0, 8) };
}

// Literal search, capped to keep large responses responsive.
export function findOffsets(text: string, query: string) {
  const offsets: number[] = [];
  if (!query) return offsets;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  for (const match of text.matchAll(pattern)) {
    offsets.push(match.index);
    if (offsets.length === 1001) break;
  }
  return offsets;
}

export type HistoryEntry = Omit<Entry,"time"> & {start:number;ms:number;container?:string|null};
export type HistoryAction = {kind:"list"|"clear"} | {kind:"enable";enabled:boolean} | {kind:"append";entry:HistoryEntry};

export type Credential = {id:string; origin:string; binding:Omit<Link,"generation">|null};
export type CredentialAction = {kind:"list"} | {kind:"remove";id:string} | {kind:"save";auth:Auth;link?:Link};

// Match an explicit log field only. An ID elsewhere in a message is insufficient.
export function matchesRequestId(line:string,id?:string) {
  if (!id) return false;
  return Array.from(line.matchAll(/(?:^|[\s,{])"?(?:x-request-id)"?\s*[:=]\s*"?([a-f0-9-]+)"?(?=$|[\s,}])/gi))
    .some(match=>match[1]===id);
}
